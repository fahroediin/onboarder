# Onboarder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the Phase 1 internal onboarding and offboarding portal plus event-driven provisioning API for the company, covering account/access creation, role-based SOP delivery, scheduled and batch offboarding, and 100% Access Ledger revocation monitoring.

**Architecture:** Single-deployable TypeScript modular monolith organized by feature (`handler -> service -> repository`), using Hono for REST/webhook endpoints, React + Vite for the internal HR/Infra/Admin portal, PostgreSQL 17 with Drizzle ORM for transactional Access Ledger storage, and `pg-boss` for background job execution, retries, scheduled offboarding, and SLA reminders. External providers (`GITHUB_ORG`, `GOOGLE_DRIVE`, `PM_TOOL`, `SOP_EMAIL`, and `MANUAL_TASK` fallback) sit behind a typed Port and Adapter registry so Phase 1 manual Infra tasks can upgrade to APIs without changing HR workflows.

**Tech Stack:** Node.js 24 LTS, TypeScript (strict), Hono, React 19, Vite, PostgreSQL 17 (Docker for local dev/integration), Drizzle ORM, pg-boss, Zod, Nodemailer, Vitest, Playwright, oxlint, oxfmt.

**Spec:** [2026-12-15-onboarder-design.md](file:///c:/Users/User/Documents/Github_Fahrudin/WEB/onboarder/docs/superpowers/specs/2026-12-15-onboarder-design.md)

## Global Constraints

- Follow `handler -> service -> repository` one-way dependencies grouped by feature; UI code never queries the datastore directly.
- Cap source files at 300 lines (split proactively at 250) and enforce cyclomatic complexity <= 10 via `oxlint`.
- Type safety strict: zero `any`, zero unchecked `as` casts, zero non-null assertions (`!`); derive types from Zod/Drizzle schemas.
- Enforce every status transition through `src/server/shared/state-machine.ts` checking actor and guard conditions.
- No employee master database; store minimal `access_subjects` employment episodes with `organization_id` and `access_ledger_entries`.
- No Redis server; run `pg-boss` on the single PostgreSQL instance.
- Encrypt third-party credentials stored via Admin UI with AES-256-GCM using a validated server env key; mask secrets on read.
- Mount `GET /health` everywhere; mount `POST /admin/reset-state` only when `NODE_ENV !== 'production'`.
- Keep all code, identifiers, and commit messages in English (no AI attribution trailers); keep user-facing UI copy and email templates in Indonesian matching the spec terms.
- Phase 1 scope excludes `MICROSOFT_ADP` and mid-employment (`ACTIVE`) access mutations (both remain Roadmap items).

## Review Focus

- **Duplicate HRIS webhook or re-hire collision:** Re-submitting `POST /api/v1/events/onboard` with the same `Idempotency-Key` returns the existing episode without duplicate ledger rows, while onboarding a previously `OFFBOARDED` `external_subject_key` creates a fresh episode cleanly. (Verified in Task 5)
- **Concurrent Stage 1 email completion race or bad domain:** Completing `MAIL_ROUNDCUBE` concurrently must enqueue Stage 2 `pg-boss` jobs at most once, and invalid/non-configured domains must be rejected before transitioning. (Verified in Task 5 & Task 6)
- **Google Drive non-Google address rejection:** When `GOOGLE_DRIVE` targets a non-Google address or `google_account_email` is absent, the adapter fails with an explicit remediation message (`FAILED`) instead of falsely marking `PROVISIONED`. (Verified in Task 7)
- **Batch offboarding ambiguity and cancellation race:** Batch preview must reject lists containing unknown or ambiguous names before mutating any subject, and cancelling an offboarding after `effective_at` moved it to `OFFBOARDING_IN_PROGRESS` must be blocked by the state guard. (Verified in Task 3 & Task 8)
- **Premature `OFFBOARDED` state and secret leakage:** Transitioning to `OFFBOARDED` while any ledger entry is non-`REVOKED` must throw a guard error, and connector read endpoints must never return plaintext tokens or refresh secrets. (Verified in Task 3 & Task 4)

---

## File Structure

- Root config: `package.json`, `tsconfig.json`, `.oxlintrc.json`, `.oxfmtrc.json`, `vitest.config.ts`, `vite.config.ts`, `playwright.config.ts`, `drizzle.config.ts`, `docker-compose.yml`, `.env.example`, `.gitignore`.
- Server core:
  - `src/server/config/env.ts` (Zod-validated env config)
  - `src/server/config/crypto.ts` (AES-256-GCM encrypt/decrypt)
  - `src/server/shared/errors.ts` (Typed `DomainError` hierarchy + HTTP error envelope)
  - `src/server/shared/types.ts` (Domain enums, provider names, DTO interfaces)
  - `src/server/shared/state-machine.ts` (Legal transition matrices + guards)
- Database:
  - `src/server/db/schema.ts`, `client.ts`, `migrate.ts`, `seed.ts`, `drizzle/`
- Features (`src/server/features/<feature>/`):
  - `system/system.handler.ts` (`/health`, non-prod `/admin/reset-state`)
  - `auth/auth.{repo,service,handler}.ts` (scrypt auth, sessions, RBAC, HRIS API keys)
  - `templates/templates.{repo,service,handler}.ts` (division/role bundles + SOP payloads)
  - `connectors/port.ts`, `registry.ts`, `connectors.{repo,service,handler}.ts`, `adapters/{github,google-drive,pm-tool,sop-email,manual-task}.adapter.ts`
  - `onboarding/onboarding.{repo,service,handler}.ts`
  - `infra-tasks/infra-tasks.{repo,service,handler}.ts`
  - `offboarding/offboarding.{repo,service,handler}.ts`
  - `jobs/boss.ts` (`pg-boss` worker + scheduled offboard + 24h SLA reminder)
- HTTP & entrypoint: `src/server/app.ts`, `src/server/index.ts`.
- Client (`src/client/`): `index.html`, `main.tsx`, `App.tsx`, `lib/api.ts`, `styles/app.css`, `pages/{LoginPage,OnboardingPage,OffboardingPage,InfraQueuePage,TemplatesPage,ConnectorsPage}.tsx`.
- Tests (`tests/`): `helpers/fakes.ts`, `unit/*.test.ts`, `integration/workflow.db.test.ts`, `e2e/smoke.spec.ts`.

---

### Task 1: Project Scaffold, Tooling, Env Config, and Crypto Helpers

**Files:**
- Create: `package.json`, `tsconfig.json`, `.oxlintrc.json`, `.oxfmtrc.json`, `vitest.config.ts`, `docker-compose.yml`, `.env.example`, `.gitignore`
- Create: `src/server/config/env.ts`, `src/server/config/crypto.ts`, `src/server/shared/errors.ts`
- Test: `tests/unit/crypto-env.test.ts`

**Interfaces:**
- Produces:
  - `loadEnv(raw?: Record<string, string | undefined>): AppEnv`
  - `encryptSecret(plaintext: string, keyHex: string): string`
  - `decryptSecret(ciphertext: string, keyHex: string): string`
  - `DomainError`, `ValidationError`, `ConflictError`, `NotFoundError`, `ForbiddenError`, `StateTransitionError`, `toErrorResponse(err: unknown)`

- [ ] **Step 1: Initialize git & install core project dependencies and tooling**

Create `package.json` with scripts (`dev`, `build`, `start`, `typecheck`, `lint`, `format:check`, `test`, `test:e2e`, `check`, `db:migrate`, `db:seed`) and install runtime (`hono`, `@hono/node-server`, `drizzle-orm`, `pg`, `pg-boss`, `zod`, `nodemailer`, `react`, `react-dom`) and dev tools (`typescript`, `vite`, `@vitejs/plugin-react`, `vitest`, `@playwright/test`, `drizzle-kit`, `oxlint`, `oxfmt`, `@types/node`, `@types/pg`, `@types/nodemailer`, `@types/react`, `@types/react-dom`). Also configure `.oxlintrc.json` with `"complexity": ["error", { "max": 10 }]` and no-`any` rules, `tsconfig.json` (`strict: true`, `noUncheckedIndexedAccess: true`), `docker-compose.yml` (`postgres:17-alpine`), and `.env.example`.
Run: `git init; npm install`
Expected: `node_modules` and `package-lock.json` created cleanly.

- [ ] **Step 2: Write the failing test**

```ts
import { describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "../../src/server/config/crypto";
import { loadEnv } from "../../src/server/config/env";
import { StateTransitionError, toErrorResponse } from "../../src/server/shared/errors";

describe("env and crypto", () => {
  it("encrypts and decrypts a third-party secret with AES-256-GCM", () => {
    const key = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const encrypted = encryptSecret("ghp_super_secret_token", key);
    expect(encrypted).not.toContain("ghp_super_secret_token");
    expect(decryptSecret(encrypted, key)).toBe("ghp_super_secret_token");
    expect(() => decryptSecret(encrypted, "f".repeat(64))).toThrow();
  });

  it("rejects missing required env keys and parses valid env", () => {
    expect(() => loadEnv({})).toThrow();
    const env = loadEnv({
      NODE_ENV: "test",
      DATABASE_URL: "postgres://postgres:postgres@localhost:5432/onboarder",
      ENCRYPTION_KEY: "a".repeat(64),
      SESSION_SECRET: "s".repeat(32),
      COMPANY_EMAIL_DOMAIN: "example.com",
    });
    expect(env.COMPANY_EMAIL_DOMAIN).toBe("example.com");
    expect(env.PORT).toBe(3000);
  });

  it("maps DomainError to structured HTTP error envelope", () => {
    const mapped = toErrorResponse(new StateTransitionError("Invalid move"));
    expect(mapped.status).toBe(409);
    expect(mapped.body.error.code).toBe("STATE_TRANSITION_ERROR");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/unit/crypto-env.test.ts`
Expected: FAIL with missing modules `crypto`, `env`, `errors`.

- [ ] **Step 4: Implement `env.ts`, `crypto.ts`, and `errors.ts`**

- `loadEnv` in `src/server/config/env.ts`: Zod schema validating `NODE_ENV` (`development` | `test` | `production`), `PORT` (default `3000`), `DATABASE_URL`, `ENCRYPTION_KEY` (64-char hex), `SESSION_SECRET` (min 32 chars), `COMPANY_EMAIL_DOMAIN` (default `example.com`), `OFFBOARDING_SLA_HOURS` (default `24`), and `OFFBOARDING_DEFAULT_HOUR_WIB` (default `17`).
- `encryptSecret` / `decryptSecret` in `src/server/config/crypto.ts`: Node `crypto` `aes-256-gcm` with random 12-byte IV, returning `iv:tag:ciphertext` hex string.
- `errors.ts`: `DomainError` base class with HTTP status & stable error code (`VALIDATION_ERROR` 400, `UNAUTHORIZED` 401, `FORBIDDEN` 403, `NOT_FOUND` 404, `CONFLICT` 409, `STATE_TRANSITION_ERROR` 409) plus `toErrorResponse`.

- [ ] **Step 5: Run tests, lint, and typecheck**

Run: `npx vitest run tests/unit/crypto-env.test.ts; npm run typecheck; npm run lint`
Expected: PASS, 0 errors.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json tsconfig.json .oxlintrc.json .oxfmtrc.json vitest.config.ts docker-compose.yml .env.example .gitignore src/server/config src/server/shared/errors.ts tests/unit/crypto-env.test.ts
git commit -m "chore: scaffold project tooling, env validation, and secret encryption"
```

---

### Task 2: Database Schema, Migrations, Seed, and Operational Endpoints

**Files:**
- Create: `drizzle.config.ts`, `src/server/shared/types.ts`, `src/server/db/schema.ts`, `src/server/db/client.ts`, `src/server/db/migrate.ts`, `src/server/db/seed.ts`, `src/server/features/system/system.handler.ts`, `src/server/app.ts`, `src/server/index.ts`
- Test: `tests/unit/system.handler.test.ts`

**Interfaces:**
- Consumes: `loadEnv`, `toErrorResponse` (Task 1)
- Produces:
  - Shared types/enums in `src/server/shared/types.ts`: `SubjectStatus`, `LedgerStatus`, `ProviderCode`, `ExecutionMode`, `PmProvider`, `UserRole`
  - Drizzle tables in `src/server/db/schema.ts`: `organizations`, `users`, `sessions`, `apiKeys`, `roleTemplates`, `connectorConfigs`, `accessSubjects`, `accessLedgerEntries`, `idempotencyKeys`, `auditLogs`
  - `createDb(databaseUrl: string): DbClient`
  - `runMigrations(dbUrl: string): Promise<void>`
  - `seedDatabase(db: DbClient, mode: "dev" | "qa"): Promise<void>`
  - `createApp(deps: AppDeps): Hono`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it, vi } from "vitest";
import { createSystemRoutes } from "../../src/server/features/system/system.handler";

describe("system operational endpoints", () => {
  it("reports healthy status when db and queue probes succeed", async () => {
    const app = createSystemRoutes({
      nodeEnv: "production",
      checkDb: vi.fn().mockResolvedValue(true),
      checkQueue: vi.fn().mockResolvedValue(true),
      resetState: vi.fn(),
    });
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "ok",
      dependencies: { database: "up", queue: "up" },
    });
  });

  it("returns 503 when database probe fails", async () => {
    const app = createSystemRoutes({
      nodeEnv: "development",
      checkDb: vi.fn().mockResolvedValue(false),
      checkQueue: vi.fn().mockResolvedValue(true),
      resetState: vi.fn(),
    });
    const res = await app.request("/health");
    expect(res.status).toBe(503);
  });

  it("does not mount /admin/reset-state in production", async () => {
    const prodApp = createSystemRoutes({
      nodeEnv: "production",
      checkDb: async () => true,
      checkQueue: async () => true,
      resetState: vi.fn(),
    });
    const res = await prodApp.request("/admin/reset-state", { method: "POST" });
    expect(res.status).toBe(404);
  });

  it("mounts /admin/reset-state in test/dev and invokes resetState", async () => {
    const resetState = vi.fn().mockResolvedValue(undefined);
    const devApp = createSystemRoutes({
      nodeEnv: "test",
      checkDb: async () => true,
      checkQueue: async () => true,
      resetState,
    });
    const res = await devApp.request("/admin/reset-state", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ seed: "qa" }),
    });
    expect(res.status).toBe(200);
    expect(resetState).toHaveBeenCalledWith("qa");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/unit/system.handler.test.ts`
Expected: FAIL with missing `system.handler.ts`.

- [ ] **Step 3: Implement `types.ts`, `schema.ts`, `client.ts`, `migrate.ts`, `seed.ts`, `system.handler.ts`, and initial `app.ts`**

- Define enums and tables in `src/server/db/schema.ts`, including:
  - Partial unique index `access_subjects_active_key_uidx` on `(organization_id, external_subject_key)` `WHERE status <> 'OFFBOARDED'` so re-hires succeed without conflict.
  - `idempotency_keys` keyed by `(organization_id, endpoint, key)` storing response snapshot.
  - `connector_configs` storing provider (`GITHUB_ORG`, `GOOGLE_DRIVE`, `PM_TOOL`, `SOP_EMAIL`, `MAIL_ROUNDCUBE`, `OUTSYSTEMS`, `FORTIGATE_VPN`), `execution_mode`, public JSON config, and `encrypted_secrets`.
- Generate initial SQL migration under `drizzle/` (`npx drizzle-kit generate`) and verify `migrate.ts` resolves migrations relative to `import.meta.dirname` (never hardcoded operator paths).
- Implement idempotent `seed.ts` creating the default organization, initial `ADMIN`/`HR`/`INFRA` dev/qa accounts, default `PM_TOOL` (`HULY` in `MANUAL_TASK` mode), and sample division/role templates.
- Implement `system.handler.ts` strictly skipping route registration of `POST /admin/reset-state` when `nodeEnv === "production"`.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `npx vitest run tests/unit/system.handler.test.ts; npm run typecheck; npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add drizzle.config.ts drizzle src/server/shared/types.ts src/server/db src/server/features/system src/server/app.ts src/server/index.ts tests/unit/system.handler.test.ts
git commit -m "feat: add database schema, migrations, seed, and operational health/reset routes"
```

---

### Task 3: Explicit State Machine and Auth / RBAC / HRIS API-Key Layer

**Files:**
- Create: `src/server/shared/state-machine.ts`
- Create: `src/server/features/auth/auth.repo.ts`, `src/server/features/auth/auth.service.ts`, `src/server/features/auth/auth.handler.ts`
- Test: `tests/unit/state-machine.test.ts`, `tests/unit/auth.test.ts`

**Interfaces:**
- Consumes: `SubjectStatus`, `LedgerStatus`, `UserRole`, `DomainError` types (Tasks 1-2)
- Produces:
  - `transitionSubjectStatus(current: SubjectStatus, next: SubjectStatus, ctx: { actorRole: UserRole | "SYSTEM"; allRequiredProvisioned?: boolean; allEntriesRevoked?: boolean }): SubjectStatus`
  - `transitionLedgerStatus(current: LedgerStatus, next: LedgerStatus, ctx: { actorRole: UserRole | "SYSTEM" }): LedgerStatus`
  - `AuthService`: `login(email, password)`, `authenticateSession(token)`, `authenticateApiKey(rawKey)`, `createApiKey(orgId, label, actorId)`, `revokeApiKey(orgId, keyId)`
  - Hono middleware `requireSessionRoles(roles: UserRole[])` and `requireHrisApiKey()`

- [ ] **Step 1: Write the failing tests**

```ts
// tests/unit/state-machine.test.ts
import { describe, expect, it } from "vitest";
import { transitionLedgerStatus, transitionSubjectStatus } from "../../src/server/shared/state-machine";

describe("state machine transitions", () => {
  it("blocks premature OFFBOARDED when any ledger entry is still open", () => {
    expect(() =>
      transitionSubjectStatus("OFFBOARDING_IN_PROGRESS", "OFFBOARDED", {
        actorRole: "INFRA",
        allEntriesRevoked: false,
      }),
    ).toThrow(/REVOKED/);
  });

  it("allows OFFBOARDED only when 100% of ledger entries are REVOKED", () => {
    expect(
      transitionSubjectStatus("OFFBOARDING_IN_PROGRESS", "OFFBOARDED", {
        actorRole: "SYSTEM",
        allEntriesRevoked: true,
      }),
    ).toBe("OFFBOARDED");
  });

  it("allows cancelling OFFBOARDING_SCHEDULED back to ACTIVE, but blocks cancelling OFFBOARDING_IN_PROGRESS", () => {
    expect(
      transitionSubjectStatus("OFFBOARDING_SCHEDULED", "ACTIVE", { actorRole: "HR" }),
    ).toBe("ACTIVE");
    expect(() =>
      transitionSubjectStatus("OFFBOARDING_IN_PROGRESS", "ACTIVE", { actorRole: "HR" }),
    ).toThrow();
  });

  it("rejects illegal ledger jump from PENDING_PREREQUISITE directly to PROVISIONED", () => {
    expect(() =>
      transitionLedgerStatus("PENDING_PREREQUISITE", "PROVISIONED", { actorRole: "SYSTEM" }),
    ).toThrow();
  });
});
```

Also write `tests/unit/auth.test.ts` testing password hashing (`crypto.scryptSync` + `timingSafeEqual`), RBAC denial (403 when `HR` calls `INFRA` or `ADMIN` endpoints), and `X-API-Key` validation returning `organizationId` (401 on missing/revoked key).

- [ ] **Step 2: Run tests to verify failure**

Run: `npx vitest run tests/unit/state-machine.test.ts tests/unit/auth.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement `state-machine.ts` and `auth/` feature**

- `state-machine.ts`: declarative transition maps with explicit actor sets and guard checks (never bypass via plain status assignment in any service).
- `auth.service.ts` / `auth.handler.ts`:
  - `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` (HTTP-only `SameSite=Lax` cookie storing opaque token hashed with SHA-256 in `sessions`).
  - `GET /api/admin/api-keys`, `POST /api/admin/api-keys`, `DELETE /api/admin/api-keys/:id` (`ADMIN` only; returns raw key once on creation and stores SHA-256 hash + prefix).

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `npx vitest run tests/unit/state-machine.test.ts tests/unit/auth.test.ts; npm run typecheck; npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/shared/state-machine.ts src/server/features/auth tests/unit/state-machine.test.ts tests/unit/auth.test.ts
git commit -m "feat: implement explicit state machine guards, RBAC auth, and HRIS API keys"
```

---

### Task 4: Role/Division SOP Templates & Encrypted Connector Configurations

**Files:**
- Create: `src/server/features/templates/templates.repo.ts`, `templates.service.ts`, `templates.handler.ts`
- Create: `src/server/features/connectors/connectors.repo.ts`, `connectors.service.ts`, `connectors.handler.ts`
- Create: `tests/helpers/fakes.ts`
- Test: `tests/unit/templates-connectors.test.ts`

**Interfaces:**
- Consumes: `encryptSecret`, `decryptSecret`, `requireSessionRoles`, `schema` (Tasks 1-3)
- Produces:
  - `TemplatesService`: `listTemplates(orgId)`, `getByDivisionRole(orgId, division, roleCode)`, `upsertTemplate(orgId, input)`, `deleteTemplate(orgId, id)`
  - `ConnectorsService`: `listMaskedConfigs(orgId)`, `upsertConnectorConfig(orgId, provider, input)`, `getDecryptedConnectorConfig(orgId, provider)`
  - Routes: `/api/templates*` (read: `HR`/`ADMIN`, write: `ADMIN`), `/api/admin/connectors*` (`ADMIN`)

- [ ] **Step 1: Write the failing test**

Test in `tests/unit/templates-connectors.test.ts`:
- Upserting a `(division: "TECH", roleCode: "DEV-BE")` bundle stores required account flags (`MAIL_ROUNDCUBE`, `OUTSYSTEMS`, `FORTIGATE_VPN`), `githubTeams`, `driveFolders` (work + SOP folders with `reader`/`writer`), `pmTargets` (workspace/project), and `sopLinks` (Drive/PPT/Docs) + email template body.
- Saving a connector config with secrets (`githubToken`, `googleRefreshToken`, `smtpPass`, `pmApiToken`) encrypts secrets in repository storage and `listMaskedConfigs` returns masked indicators (`hasSecret: true`, `secretPreview: "****1234"`) while never exposing plaintext secrets (Review Focus #5).
- Switching `PM_TOOL` active provider between `HULY` (`MANUAL_TASK` default), `JIRA`, and `TRELLO` validates provider-specific fields with Zod discriminated union.

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/unit/templates-connectors.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `templates/` and `connectors/` config modules + `tests/helpers/fakes.ts`**

- Implement in-memory repository fakes in `tests/helpers/fakes.ts` conforming to typed repository interfaces so service unit tests stay fast and isolated.
- Add `ADMIN` Google Drive OAuth URL generator & callback route (`/api/admin/connectors/google-drive/oauth/start` and `/callback`) storing the encrypted Refresh Token in `connector_configs`.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `npx vitest run tests/unit/templates-connectors.test.ts; npm run typecheck; npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/features/templates src/server/features/connectors tests/helpers/fakes.ts tests/unit/templates-connectors.test.ts
git commit -m "feat: add division/role SOP templates and encrypted connector configuration"
```

---

### Task 5: Two-Stage Onboarding Engine, Idempotency, and Re-hire Support

**Files:**
- Create: `src/server/features/onboarding/onboarding.repo.ts`, `onboarding.service.ts`, `onboarding.handler.ts`
- Test: `tests/unit/onboarding.service.test.ts`

**Interfaces:**
- Consumes: `TemplatesService`, `transitionSubjectStatus`, `transitionLedgerStatus`, `requireSessionRoles`, `requireHrisApiKey` (Tasks 2-4)
- Produces:
  - `OnboardingService`: `triggerOnboarding(orgId, input, actor, idempotencyKey?)`, `advanceToStageTwo(orgId, subjectId, companyEmail, actor)`, `listSubjects(orgId, filters)`, `getSubjectDetail(orgId, subjectId)`, `retryLedgerEntry(orgId, entryId, actor)`
  - Routes: `/api/onboarding*` (`HR`/`INFRA`/`ADMIN`) and `/api/v1/events/onboard` (HRIS `X-API-Key`)

- [ ] **Step 1: Write the failing tests**

Cover in `tests/unit/onboarding.service.test.ts`:
1. Creating an onboarding episode for a role requiring `MAIL_ROUNDCUBE`, `OUTSYSTEMS`, `FORTIGATE_VPN`, `GITHUB_ORG`, `GOOGLE_DRIVE`, `PM_TOOL`, and `SOP_EMAIL`:
   - Rejects with `400 VALIDATION_ERROR` if `github_username` is missing when `GITHUB_ORG` is included.
   - Places `MAIL_ROUNDCUBE`, `OUTSYSTEMS`, `FORTIGATE_VPN` in `PENDING_EXECUTION` and Stage 2 items (`GITHUB_ORG`, `GOOGLE_DRIVE`, `PM_TOOL`, `SOP_EMAIL`) in `PENDING_PREREQUISITE`.
2. Calling `POST /api/v1/events/onboard` twice with the same `Idempotency-Key` returns the same subject ID and exact ledger count (no duplicate entries; Review Focus #1).
3. Submitting a new onboarding with the same `external_subject_key` after the prior episode reached `OFFBOARDED` creates a brand-new episode cleanly, whereas submitting while still `ACTIVE` throws `ConflictError` (Review Focus #1).
4. `advanceToStageTwo` rejects an email not matching the configured `COMPANY_EMAIL_DOMAIN` (`example.com`) and, when called concurrently twice, transitions `PENDING_PREREQUISITE` -> `PENDING_EXECUTION` and schedules Stage 2 jobs at most once (Review Focus #2).
5. Exception path: submitting onboarding with a pre-existing valid `companyEmail` skips Stage 1 email wait and schedules Stage 2 immediately.

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/unit/onboarding.service.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `onboarding/` repo, service, and handler**

- Inject a `JobScheduler` port (`enqueueStageTwo(orgId, subjectId)`, `scheduleOffboard`, etc.) so Task 5 stays cleanly testable without a live DB before Task 7 wires `pg-boss`.
- Enforce atomic DB transactions wrapping subject creation, ledger expansion from role template, idempotency record, and audit log.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `npx vitest run tests/unit/onboarding.service.test.ts; npm run typecheck; npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/features/onboarding tests/unit/onboarding.service.test.ts
git commit -m "feat: implement two-stage onboarding service with idempotency and re-hire support"
```

---

### Task 6: Infra Task Queue and Manual Completion / Revocation Flow

**Files:**
- Create: `src/server/features/infra-tasks/infra-tasks.repo.ts`, `infra-tasks.service.ts`, `infra-tasks.handler.ts`
- Test: `tests/unit/infra-tasks.service.test.ts`

**Interfaces:**
- Consumes: `OnboardingService.advanceToStageTwo`, `transitionSubjectStatus`, `transitionLedgerStatus` (Tasks 3, 5)
- Produces:
  - `InfraTasksService`: `listOpenTasks(orgId, kind?: "PROVISION" | "REVOCATION")`, `completeProvisionTask(orgId, entryId, input, actor)`, `completeRevocationTask(orgId, entryId, input, actor)`
  - Routes: `GET /api/infra-tasks`, `POST /api/infra-tasks/:entryId/complete-provision`, `POST /api/infra-tasks/:entryId/complete-revocation` (`INFRA` or `ADMIN`)

- [ ] **Step 1: Write the failing tests**

Cover in `tests/unit/infra-tasks.service.test.ts`:
- Completing `MAIL_ROUNDCUBE` provision requires `companyEmail`, updates `access_subjects.company_email`, sets entry to `PROVISIONED`, and triggers Stage 2 dispatch.
- Completing `OUTSYSTEMS` or `FORTIGATE_VPN` stores `externalIdentifier` (e.g. username) and `evidenceNote`; subject reaches `ACTIVE` only when the last required ledger entry becomes `PROVISIONED`.
- Confirming manual revocation on `MAIL_ROUNDCUBE`, `OUTSYSTEMS`, `FORTIGATE_VPN`, or `HULY` sets `REVOKED` with `revokedAt` and transitions subject to `OFFBOARDED` automatically only when 100% of ledger entries are `REVOKED` (otherwise keeps `OFFBOARDING_IN_PROGRESS`).

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/unit/infra-tasks.service.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `infra-tasks/` repo, service, and handler**

- Reject `completeProvisionTask` on `AUTO_API` entries unless explicitly overridden by `ADMIN`/`INFRA` on a `FAILED` entry.
- Wrap ledger entry update + subject status recalculation in one transaction using the state-machine guards.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `npx vitest run tests/unit/infra-tasks.service.test.ts; npm run typecheck; npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/features/infra-tasks tests/unit/infra-tasks.service.test.ts
git commit -m "feat: add Infra task queue for manual provisioning and revocation proof"
```

---

### Task 7: Provisioning Port, External Adapters, and `pg-boss` Worker

**Files:**
- Create: `src/server/features/connectors/port.ts`, `registry.ts`
- Create: `src/server/features/connectors/adapters/github.adapter.ts`, `google-drive.adapter.ts`, `pm-tool.adapter.ts`, `sop-email.adapter.ts`, `manual-task.adapter.ts`
- Create: `src/server/features/jobs/boss.ts`
- Modify: `src/server/app.ts`, `src/server/index.ts`
- Test: `tests/unit/adapters.test.ts`

**Interfaces:**
- Consumes: `ConnectorsService.getDecryptedConnectorConfig`, `transitionLedgerStatus`, `transitionSubjectStatus` (Tasks 3, 4)
- Produces:
  - `ProvisioningAdapter`: `provision(ctx: ProvisionRequest): Promise<ProvisionResult>` and `revoke(ctx: RevokeRequest): Promise<RevokeResult>`
  - `AdapterRegistry`: `resolve(orgId: string, provider: ProviderCode): Promise<ProvisioningAdapter>`
  - `createJobWorker(deps)`: `enqueueStageTwo`, `scheduleOffboard`, `cancelScheduledOffboard`, `enqueueRevocations`, `start`, `stop`

- [ ] **Step 1: Write the failing tests**

Cover in `tests/unit/adapters.test.ts` (mocking HTTP `fetch` and Nodemailer transport at the third-party edge):
1. **GitHub Org Adapter:**
   - Provision resolves `github_username` via `GET /users/{username}`, calls `POST /orgs/{org}/invitations` with `invitee_id` + `team_ids`, and returns `PROVISIONED` with `externalIdentifier = "${githubUsername}|${invitationId}"`.
   - Revoke calls `DELETE /orgs/{org}/memberships/{username}` (treating 404 already-absent as `REVOKED` idempotently).
2. **Google Drive Adapter (OAuth2 Refresh Token):**
   - Exchanges refresh token for access token, calls `POST /drive/v3/files/{folderId}/permissions` using `google_account_email` (failing explicitly when `google_account_email` is absent or Google returns `invalidSharingRequest` for non-Google emails; Review Focus #3), and stores `permissionId` list per folder.
   - Revoke deletes each recorded `permissionId` (`DELETE /drive/v3/files/{folderId}/permissions/{permissionId}`).
3. **PM Tool Adapter (Configurable `HULY` / `JIRA` / `TRELLO`):**
   - With `HULY` in default `MANUAL_TASK` mode, returns `{ mode: "MANUAL_TASK", status: "PENDING_EXECUTION" }` on provision and `{ mode: "MANUAL_TASK", status: "REVOCATION_PENDING" }` on revoke; when configured for `TRELLO` or `JIRA` API mode, calls the configured REST endpoint.
4. **SOP Email Adapter:**
   - Sends Indonesian welcome + division/role SOP email via Nodemailer SMTP (`mail.example.com`) containing every mapped SOP link/title, returning `PROVISIONED` (and `REVOKED` as no-op on offboarding since Drive folder permissions are revoked separately).

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/unit/adapters.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `port.ts`, `registry.ts`, all 5 adapters, and `boss.ts`**

- Keep every adapter <= 200 lines and complexity <= 10.
- Configure `pg-boss` queues (`provision-stage-2`, `execute-offboard`, `revoke-entry`, `offboard-sla-check` cron every hour) with retry limit (e.g. 5 with exponential backoff) and mark permanent failures as `FAILED` / `REVOCATION_FAILED` with stored error messages.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `npx vitest run tests/unit/adapters.test.ts; npm run typecheck; npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/features/connectors src/server/features/jobs src/server/app.ts src/server/index.ts tests/unit/adapters.test.ts
git commit -m "feat: implement provisioning port, external adapters, and pg-boss workers"
```

---

### Task 8: Offboarding Engine (Single, Batch Name List, Scheduled `effective_at`, and SLA Monitor)

**Files:**
- Create: `src/server/features/offboarding/offboarding.repo.ts`, `offboarding.service.ts`, `offboarding.handler.ts`
- Modify: `src/server/features/jobs/boss.ts`, `src/server/app.ts`
- Test: `tests/unit/offboarding.service.test.ts`

**Interfaces:**
- Consumes: `transitionSubjectStatus`, `transitionLedgerStatus`, `JobScheduler`, `SopEmailAdapter` (Tasks 3, 5, 7)
- Produces:
  - `OffboardingService`:
    - `previewBatchMatches(orgId, lines: Array<{ query: string; effectiveAt?: string }>): Promise<BatchMatchPreview>`
    - `triggerOffboard(orgId, subjectId, effectiveAt, actor)`
    - `triggerBatchOffboard(orgId, items, actor, idempotencyKey?)`
    - `cancelScheduledOffboard(orgId, subjectId, actor)`
    - `activateScheduledOffboard(orgId, subjectId)`
    - `listMonitoring(orgId)`
    - `sendOverdueSlaReminders(now: Date)`
  - Routes: `/api/offboarding/preview-batch`, `/api/offboarding/batch`, `/api/offboarding/:subjectId`, `/api/offboarding/:subjectId/cancel`, `/api/offboarding/monitoring`, plus `/api/v1/events/offboard` and `/api/v1/events/offboard-batch` (HRIS `X-API-Key`)

- [ ] **Step 1: Write the failing tests**

Cover in `tests/unit/offboarding.service.test.ts`:
1. **Batch preview ambiguity & safety (Review Focus #4):** Submitting 3 queries where one matches uniquely, one matches two active subjects (`AMBIGUOUS`), and one matches nobody (`NOT_FOUND`) returns match diagnostics and calling `triggerBatchOffboard` with unresolved items throws `ValidationError` without changing any subject's state.
2. **Immediate vs future `effective_at`:**
   - `effectiveAt <= now`: moves immediately to `OFFBOARDING_IN_PROGRESS`, sets `MANUAL_TASK` items to `REVOCATION_PENDING`, and enqueues `AUTO_API` revocations.
   - `effectiveAt > now`: sets `OFFBOARDING_SCHEDULED` and ledger `REVOCATION_SCHEDULED`, registers delayed `pg-boss` job at `effectiveAt`, leaves access intact until `activateScheduledOffboard` fires.
3. **Cancellation guard:** Cancelling `OFFBOARDING_SCHEDULED` restores `ACTIVE` and cancels the scheduled job; cancelling `OFFBOARDING_IN_PROGRESS` is rejected (Review Focus #4).
4. **24h SLA reminder:** `sendOverdueSlaReminders` detects `OFFBOARDING_IN_PROGRESS` subjects whose `offboardEffectiveAt + 24h < now` and dispatches one reminder email per SLA window without spamming every hour.

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/unit/offboarding.service.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement `offboarding/` repo, service, and handler + wire into `boss.ts` and `app.ts`**

- Ensure `previewBatchMatches` matches case-insensitively across `fullName`, `companyEmail`, and `externalSubjectKey` on non-`OFFBOARDED` subjects.
- Wire `POST /api/v1/events/offboard` and `POST /api/v1/events/offboard-batch` with `Idempotency-Key` support.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `npx vitest run tests/unit/offboarding.service.test.ts; npm run typecheck; npm run lint`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/server/features/offboarding src/server/features/jobs/boss.ts src/server/app.ts tests/unit/offboarding.service.test.ts
git commit -m "feat: add single, batch, and scheduled offboarding with SLA monitoring"
```

---

### Task 9: Internal Portal UI (React + Vite, Defensive CSS, Indonesian Copy)

**Files:**
- Create: `vite.config.ts`, `src/client/index.html`, `src/client/main.tsx`, `src/client/App.tsx`, `src/client/lib/api.ts`, `src/client/styles/app.css`
- Create: `src/client/pages/LoginPage.tsx`, `OnboardingPage.tsx`, `OffboardingPage.tsx`, `InfraQueuePage.tsx`, `TemplatesPage.tsx`, `ConnectorsPage.tsx`
- Modify: `src/server/app.ts` (serve built `dist/client` static assets in production)
- Test: `tests/unit/ui-smoke.test.tsx` (or React render/validation test with `vitest` + `@testing-library/react` / jsdom if added, plus `vite build`)

**Interfaces:**
- Consumes: All REST routes implemented in Tasks 3-8
- Produces: Production bundle `dist/client/` served by Hono and complete internal portal UI matching the Section 5.5 layout sketch

- [ ] **Step 1: Write the failing UI validation/smoke test**

Write `tests/unit/ui-helpers.test.ts` testing client-side batch text parser (`parseBatchOffboardInput("Andi | 2026-12-31\nBudi")` -> structured rows) and role-template form state helpers ensuring `github_username` is required whenever the selected template includes `GITHUB_ORG`.

- [ ] **Step 2: Run test to verify failure**

Run: `npx vitest run tests/unit/ui-helpers.test.ts`
Expected: FAIL.

- [ ] **Step 3: Build UI pages, Defensive CSS stylesheet, and Hono static asset serving**

- All user-visible copy in Bahasa Indonesia (`Request Onboarding`, `Offboarding Satuan & Batch`, `Antrean Tugas Infra`, `Monitoring Offboarding`, `Konfigurasi Role & SOP`, `Pengaturan Konektor & API Key HRIS`).
- Follow Defensive CSS rules (`min-width: 0`, `minmax(0, 1fr)`, `gap`, `overflow: auto`, `scrollbar-gutter: stable`, `font-size >= 16px` on inputs, mobile-to-desktop responsive layout without overflow).
- Enforce role-based navigation visibility (`HR` sees onboarding/offboarding/monitoring; `INFRA` sees Infra queue + monitoring; `ADMIN` sees all including templates & connectors).
- Include explicit confirmation modal/preview step before submitting Batch Offboarding.

- [ ] **Step 4: Run tests, build frontend + backend, lint, and format check**

Run: `npx vitest run tests/unit/ui-helpers.test.ts; npm run build; npm run typecheck; npm run lint; npm run format:check`
Expected: PASS and `dist/` generated cleanly.

- [ ] **Step 5: Commit**

```bash
git add vite.config.ts src/client src/server/app.ts tests/unit/ui-helpers.test.ts
git commit -m "feat: build internal HR, Infra, and Admin portal UI"
```

---

### Task 10: Database Integration Test and End-to-End Smoke Flow

**Files:**
- Create: `playwright.config.ts`, `tests/integration/workflow.db.test.ts`, `tests/e2e/smoke.spec.ts`
- Modify: `src/server/index.ts` (support optional test-mode adapter override env or fake SMTP/API server during e2e smoke)

**Interfaces:**
- Consumes: Full built application + PostgreSQL 17 (`docker-compose.yml`)
- Produces: Passing DB integration test and Playwright e2e smoke verification proving onboarding -> Stage 2 -> offboarding -> 100% revocation

- [ ] **Step 1: Write `tests/integration/workflow.db.test.ts` and `tests/e2e/smoke.spec.ts`**

- `workflow.db.test.ts` (gated on `TEST_DATABASE_URL`): runs real migrations, creates a role template, triggers `POST /api/v1/events/onboard` via HRIS API key, verifies idempotency, completes `MAIL_ROUNDCUBE`, verifies partial unique index lets an `OFFBOARDED` `external_subject_key` re-hire cleanly.
- `tests/e2e/smoke.spec.ts`: boots app + fake external HTTP/SMTP mock server, resets state via `POST /admin/reset-state`, logs in as HR to submit onboarding with `github_username` + `google_account_email`, logs in as Infra to finish `mail.example.com` + OutSystems + FortiGate + Huly, triggers Batch Offboard via UI preview/confirm, confirms manual revocations as Infra, and asserts subject appears as `OFFBOARDED` with 100% ledger entries `REVOKED`.

- [ ] **Step 2: Run full local verification gate**

Run:
1. `docker compose up -d postgres`
2. `npm run db:migrate`
3. `npm run check` (runs `typecheck`, `lint`, `format:check`, `vitest`, `build`)
4. `npm run test:e2e`
Expected: All unit, DB integration, and Playwright e2e smoke checks PASS with 0 errors.

- [ ] **Step 3: Commit**

```bash
git add playwright.config.ts tests/integration/workflow.db.test.ts tests/e2e/smoke.spec.ts src/server/index.ts
git commit -m "test: add PostgreSQL integration tests and Playwright e2e smoke flow"
```

---

## Self-Review Notes

- **Spec coverage:** Every Phase 1 requirement in `docs/superpowers/specs/2026-12-15-onboarder-design.md` maps directly to Tasks 1 through 10 (`mail.example.com`, OutSystems, FortiGate, GitHub Org with mandatory `github_username`, non-Workspace Google Drive OAuth2, configurable PM tool defaulting to Huly `MANUAL_TASK`, division/role SOP distribution, single/batch/scheduled offboarding, 24h SLA reminder, HRIS webhook API keys, and operational `/health` + non-prod reset). `MICROSOFT_ADP` and active-role mutations stay out of scope per Section 6.
- **Type & signature consistency:** Shared status enums, provider names, and error classes originate in Task 1 and Task 2 and stay uniform across Tasks 3 through 10.
- **Proportionality:** Each task is bounded to one testable slice with clear interfaces and no bloated implementation transcripts.
