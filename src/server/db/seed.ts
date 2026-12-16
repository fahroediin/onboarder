import { randomBytes, scryptSync } from "node:crypto";
import path from "node:path";
import { eq } from "drizzle-orm";
import { createDb, type DbClient } from "./client.ts";
import {
  connectorConfigs,
  organizations,
  roleTemplates,
  users,
} from "./schema.ts";
import { SAMPLE_TEMPLATES } from "./seed-templates.ts";
import type { UserRole } from "../shared/types.ts";

const DEFAULT_ORG_SLUG = "default";
const DEFAULT_SEED_PASSWORD = "Onboarder123!";

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

async function ensureOrganization(db: DbClient): Promise<string> {
  await db
    .insert(organizations)
    .values({
      slug: DEFAULT_ORG_SLUG,
      name: "Perusahaan",
      emailDomain: "example.com",
      offboardingSlaHours: 24,
      offboardingDefaultHourWib: 17,
    })
    .onConflictDoNothing({ target: organizations.slug });

  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.slug, DEFAULT_ORG_SLUG))
    .limit(1);

  if (!org) {
    throw new Error("Failed to resolve default organization after seed");
  }
  return org.id;
}

async function seedUsers(
  db: DbClient,
  organizationId: string,
  mode: "dev" | "qa",
): Promise<void> {
  const suffix = mode === "qa" ? "QA" : "Dev";
  const seedAccounts: Array<{
    email: string;
    fullName: string;
    role: UserRole;
  }> = [
    {
      email: "admin@example.com",
      fullName: `Admin (${suffix})`,
      role: "ADMIN",
    },
    { email: "hr@example.com", fullName: `Tim HR (${suffix})`, role: "HR" },
    {
      email: "infra@example.com",
      fullName: `Tim Infra (${suffix})`,
      role: "INFRA",
    },
  ];

  for (const account of seedAccounts) {
    await db
      .insert(users)
      .values({
        organizationId,
        email: account.email,
        fullName: account.fullName,
        role: account.role,
        passwordHash: hashPassword(DEFAULT_SEED_PASSWORD),
        isActive: true,
      })
      .onConflictDoNothing({
        target: [users.organizationId, users.email],
      });
  }
}

async function seedDefaultConnectors(
  db: DbClient,
  organizationId: string,
): Promise<void> {
  await db
    .insert(connectorConfigs)
    .values({
      organizationId,
      provider: "PM_TOOL",
      executionMode: "MANUAL_TASK",
      pmProvider: "HULY",
      isEnabled: true,
      publicConfig: {
        provider: "HULY",
        workspace: "Engineering",
        notes: "Default Fase 1 Huly dalam mode tugas manual terpantau",
      },
    })
    .onConflictDoNothing({
      target: [connectorConfigs.organizationId, connectorConfigs.provider],
    });
}

async function seedRoleTemplates(
  db: DbClient,
  organizationId: string,
): Promise<void> {
  for (const tpl of SAMPLE_TEMPLATES) {
    await db
      .insert(roleTemplates)
      .values({
        organizationId,
        ...tpl,
      })
      .onConflictDoNothing({
        target: [
          roleTemplates.organizationId,
          roleTemplates.division,
          roleTemplates.roleCode,
        ],
      });
  }
}

/**
 * Idempotently seeds the default organization, initial accounts, Huly PM config, and sample templates.
 */
export async function seedDatabase(
  db: DbClient,
  mode: "dev" | "qa",
): Promise<void> {
  const organizationId = await ensureOrganization(db);
  await seedUsers(db, organizationId, mode);
  await seedDefaultConnectors(db, organizationId);
  await seedRoleTemplates(db, organizationId);
}

const isCliEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === import.meta.filename;

if (isCliEntrypoint) {
  const databaseUrl =
    process.env["DATABASE_URL"] ??
    "postgres://postgres:postgres@localhost:5432/onboarder";
  const modeArg = process.argv[2] === "qa" ? "qa" : "dev";
  const db = createDb(databaseUrl);
  seedDatabase(db, modeArg)
    .then(() => {
      console.log(`Seeded database in ${modeArg} mode.`);
    })
    .finally(async () => {
      await db.$client.end();
    });
}
