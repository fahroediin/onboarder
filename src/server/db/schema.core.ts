import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  DriveFolderConfig,
  PmTargetConfig,
  ProviderCode,
  SopLinkConfig,
} from "../shared/types.ts";
import {
  executionModeEnum,
  pmProviderEnum,
  providerCodeEnum,
  userRoleEnum,
} from "./enums.ts";

export const organizations = pgTable("organizations", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  emailDomain: text("email_domain").notNull().default("example.com"),
  offboardingSlaHours: integer("offboarding_sla_hours").notNull().default(24),
  offboardingDefaultHourWib: integer("offboarding_default_hour_wib")
    .notNull()
    .default(17),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    fullName: text("full_name").notNull(),
    role: userRoleEnum("role").notNull(),
    passwordHash: text("password_hash").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("users_org_email_uidx").on(table.organizationId, table.email),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    keyPrefix: text("key_prefix").notNull(),
    keyHash: text("key_hash").notNull().unique(),
    createdBy: uuid("created_by").references(() => users.id, {
      onDelete: "set null",
    }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("api_keys_org_idx").on(table.organizationId)],
);

export const roleTemplates = pgTable(
  "role_templates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    division: text("division").notNull(),
    roleCode: text("role_code").notNull(),
    displayName: text("display_name").notNull(),
    requiredAccounts: jsonb("required_accounts")
      .$type<ProviderCode[]>()
      .notNull()
      .default([]),
    githubTeams: jsonb("github_teams").$type<string[]>().notNull().default([]),
    driveFolders: jsonb("drive_folders")
      .$type<DriveFolderConfig[]>()
      .notNull()
      .default([]),
    pmTargets: jsonb("pm_targets")
      .$type<PmTargetConfig[]>()
      .notNull()
      .default([]),
    sopLinks: jsonb("sop_links").$type<SopLinkConfig[]>().notNull().default([]),
    emailTemplateBody: text("email_template_body").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("role_templates_org_div_role_uidx").on(
      table.organizationId,
      table.division,
      table.roleCode,
    ),
  ],
);

export const connectorConfigs = pgTable(
  "connector_configs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    provider: providerCodeEnum("provider").notNull(),
    executionMode: executionModeEnum("execution_mode").notNull(),
    pmProvider: pmProviderEnum("pm_provider"),
    isEnabled: boolean("is_enabled").notNull().default(true),
    publicConfig: jsonb("public_config")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    encryptedSecrets: text("encrypted_secrets"),
    secretPreview: text("secret_preview"),
    updatedBy: uuid("updated_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("connector_configs_org_provider_uidx").on(
      table.organizationId,
      table.provider,
    ),
  ],
);
