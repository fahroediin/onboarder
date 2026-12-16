import {
  createHash,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import {
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "../../shared/errors.ts";
import type { ActorContext, UserRole } from "../../shared/types.ts";
import type { ApiKeyRecord, AuthRepo, UserRecord } from "./auth.repo.ts";

const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const HEX_PATTERN = /^[0-9a-fA-F]+$/;

export interface PublicUser {
  id: string;
  organizationId: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
}

export interface LoginResult {
  token: string;
  expiresAt: Date;
  user: PublicUser;
}

export interface AuthenticatedSession {
  user: PublicUser;
  organizationId: string;
  actor: ActorContext;
}

export interface PublicApiKey {
  id: string;
  organizationId: string;
  label: string;
  keyPrefix: string;
  createdBy: string | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
}

export interface CreatedApiKey {
  apiKey: PublicApiKey;
  rawKey: string;
}

export interface AuthenticatedApiKey {
  apiKeyId: string;
  organizationId: string;
  label: string;
  actor: ActorContext;
}

/**
 * Hashes a plaintext password using Node scrypt with a 16-byte random hex salt (`saltHex:derivedHex`).
 */
export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function parseStoredPasswordHash(
  storedHash: string,
): { saltHex: string; storedBuf: Buffer } | null {
  const parts = storedHash.split(":");
  if (parts.length !== 2) {
    return null;
  }
  const [saltHex, hashHex] = parts;
  if (!saltHex || !hashHex || hashHex.length % 2 !== 0) {
    return null;
  }
  if (!HEX_PATTERN.test(hashHex)) {
    return null;
  }
  return { saltHex, storedBuf: Buffer.from(hashHex, "hex") };
}

/**
 * Verifies a plaintext password against a stored `saltHex:derivedHex` scrypt hash in constant time.
 */
export function verifyPassword(password: string, storedHash: string): boolean {
  const parsed = parseStoredPasswordHash(storedHash);
  if (!parsed) {
    return false;
  }
  const derivedBuf = scryptSync(password, parsed.saltHex, 64);
  if (derivedBuf.length !== parsed.storedBuf.length) {
    return false;
  }
  return timingSafeEqual(derivedBuf, parsed.storedBuf);
}

function sha256Hex(rawValue: string): string {
  return createHash("sha256").update(rawValue).digest("hex");
}

function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    organizationId: user.organizationId,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    isActive: user.isActive,
  };
}

function toPublicApiKey(record: ApiKeyRecord): PublicApiKey {
  return {
    id: record.id,
    organizationId: record.organizationId,
    label: record.label,
    keyPrefix: record.keyPrefix,
    createdBy: record.createdBy,
    revokedAt: record.revokedAt,
    lastUsedAt: record.lastUsedAt,
    createdAt: record.createdAt,
  };
}

/**
 * Handles password authentication, opaque session lifecycle, and organization HRIS API keys.
 */
export class AuthService {
  private readonly repo: AuthRepo;
  private readonly sessionTtlMs: number;

  constructor(repo: AuthRepo, sessionTtlMs = DEFAULT_SESSION_TTL_MS) {
    this.repo = repo;
    this.sessionTtlMs = sessionTtlMs;
  }

  async login(email: string, password: string): Promise<LoginResult> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.repo.findUserByEmail(normalizedEmail);
    if (
      !user ||
      !user.isActive ||
      !verifyPassword(password, user.passwordHash)
    ) {
      throw new UnauthorizedError("Invalid email or password");
    }

    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + this.sessionTtlMs);
    await this.repo.createSession({
      organizationId: user.organizationId,
      userId: user.id,
      tokenHash: sha256Hex(token),
      expiresAt,
    });

    return {
      token,
      expiresAt,
      user: toPublicUser(user),
    };
  }

  async logout(token: string): Promise<void> {
    const trimmed = token.trim();
    if (trimmed.length === 0) {
      return;
    }
    await this.repo.deleteSessionByTokenHash(sha256Hex(trimmed));
  }

  async authenticateSession(token: string): Promise<AuthenticatedSession> {
    const trimmed = token.trim();
    if (trimmed.length === 0) {
      throw new UnauthorizedError("Authentication required");
    }
    const found = await this.repo.findSessionWithUserByTokenHash(
      sha256Hex(trimmed),
    );
    if (
      !found ||
      !found.user.isActive ||
      found.session.expiresAt <= new Date()
    ) {
      throw new UnauthorizedError("Invalid or expired session");
    }

    return {
      user: toPublicUser(found.user),
      organizationId: found.user.organizationId,
      actor: {
        actorType: "USER",
        actorId: found.user.id,
        actorRole: found.user.role,
      },
    };
  }

  async authenticateApiKey(rawKey: string): Promise<AuthenticatedApiKey> {
    const trimmed = rawKey.trim();
    if (trimmed.length === 0) {
      throw new UnauthorizedError("API key is required");
    }
    const found = await this.repo.findApiKeyByHash(sha256Hex(trimmed));
    if (!found || found.revokedAt !== null) {
      throw new UnauthorizedError("Invalid or revoked API key");
    }

    await this.repo.touchApiKeyLastUsed(found.id, new Date());

    return {
      apiKeyId: found.id,
      organizationId: found.organizationId,
      label: found.label,
      actor: {
        actorType: "API_KEY",
        actorId: found.id,
        actorRole: "SYSTEM",
      },
    };
  }

  async createApiKey(
    orgId: string,
    label: string,
    actorId: string | null,
  ): Promise<CreatedApiKey> {
    const trimmedLabel = label.trim();
    if (trimmedLabel.length === 0) {
      throw new ValidationError("API key label is required");
    }
    const rawKey = `onb_${randomBytes(24).toString("hex")}`;
    const record = await this.repo.createApiKey({
      organizationId: orgId,
      label: trimmedLabel,
      keyPrefix: rawKey.slice(0, 12),
      keyHash: sha256Hex(rawKey),
      createdBy: actorId,
    });
    return {
      apiKey: toPublicApiKey(record),
      rawKey,
    };
  }

  async listApiKeys(orgId: string): Promise<PublicApiKey[]> {
    const records = await this.repo.listApiKeysByOrg(orgId);
    return records.map(toPublicApiKey);
  }

  async revokeApiKey(orgId: string, keyId: string): Promise<PublicApiKey> {
    const revoked = await this.repo.revokeApiKey(orgId, keyId, new Date());
    if (!revoked) {
      throw new NotFoundError("API key not found");
    }
    return toPublicApiKey(revoked);
  }
}
