import { sql } from "drizzle-orm";
import {
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  executionModeEnum,
  ledgerStatusEnum,
  providerCodeEnum,
  subjectStatusEnum,
} from "./enums.ts";
import { organizations } from "./schema.core.ts";

export const accessSubjects = pgTable(
  "access_subjects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    externalSubjectKey: text("external_subject_key"),
    fullName: text("full_name").notNull(),
    personalEmail: text("personal_email"),
    companyEmail: text("company_email"),
    googleAccountEmail: text("google_account_email"),
    githubUsername: text("github_username"),
    division: text("division").notNull(),
    roleCode: text("role_code").notNull(),
    status: subjectStatusEnum("status").notNull().default("ONBOARDING_STAGE_1"),
    offboardEffectiveAt: timestamp("offboard_effective_at", {
      withTimezone: true,
    }),
    offboardJobId: text("offboard_job_id"),
    slaReminderSentAt: timestamp("sla_reminder_sent_at", {
      withTimezone: true,
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("access_subjects_active_key_uidx")
      .on(table.organizationId, table.externalSubjectKey)
      .where(sql`${table.status} <> 'OFFBOARDED'`),
    index("access_subjects_org_status_idx").on(
      table.organizationId,
      table.status,
    ),
  ],
);

export const accessLedgerEntries = pgTable(
  "access_ledger_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    subjectId: uuid("subject_id")
      .notNull()
      .references(() => accessSubjects.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    provider: providerCodeEnum("provider").notNull(),
    executionMode: executionModeEnum("execution_mode").notNull(),
    stage: integer("stage").notNull().default(1),
    targetResource: text("target_resource").notNull(),
    externalIdentifier: text("external_identifier"),
    status: ledgerStatusEnum("status").notNull(),
    evidenceNote: text("evidence_note"),
    lastError: text("last_error"),
    provisionedAt: timestamp("provisioned_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    updatedBy: text("updated_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("access_ledger_org_subject_idx").on(
      table.organizationId,
      table.subjectId,
    ),
    index("access_ledger_org_status_idx").on(
      table.organizationId,
      table.status,
    ),
  ],
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    key: text("key").notNull(),
    requestHash: text("request_hash"),
    responseStatus: integer("response_status").notNull(),
    responseBody: jsonb("response_body").$type<unknown>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("idempotency_keys_org_endpoint_key_uidx").on(
      table.organizationId,
      table.endpoint,
      table.key,
    ),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    actorType: text("actor_type").notNull(),
    actorId: text("actor_id"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("audit_logs_org_created_idx").on(
      table.organizationId,
      table.createdAt,
    ),
  ],
);
