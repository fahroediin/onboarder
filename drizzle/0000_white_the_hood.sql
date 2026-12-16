CREATE TYPE "public"."execution_mode" AS ENUM('AUTO_API', 'MANUAL_TASK');--> statement-breakpoint
CREATE TYPE "public"."ledger_status" AS ENUM('PENDING_PREREQUISITE', 'PENDING_EXECUTION', 'PROVISIONED', 'FAILED', 'REVOCATION_SCHEDULED', 'REVOCATION_PENDING', 'REVOKED', 'REVOCATION_FAILED');--> statement-breakpoint
CREATE TYPE "public"."pm_provider" AS ENUM('HULY', 'JIRA', 'TRELLO');--> statement-breakpoint
CREATE TYPE "public"."provider_code" AS ENUM('MAIL_ROUNDCUBE', 'OUTSYSTEMS', 'FORTIGATE_VPN', 'GITHUB_ORG', 'GOOGLE_DRIVE', 'PM_TOOL', 'SOP_EMAIL');--> statement-breakpoint
CREATE TYPE "public"."subject_status" AS ENUM('ONBOARDING_STAGE_1', 'ONBOARDING_STAGE_2', 'ACTIVE', 'OFFBOARDING_SCHEDULED', 'OFFBOARDING_IN_PROGRESS', 'OFFBOARDED');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('HR', 'INFRA', 'ADMIN');--> statement-breakpoint
CREATE TABLE "access_ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject_id" uuid NOT NULL,
	"organization_id" uuid NOT NULL,
	"provider" "provider_code" NOT NULL,
	"execution_mode" "execution_mode" NOT NULL,
	"stage" integer DEFAULT 1 NOT NULL,
	"target_resource" text NOT NULL,
	"external_identifier" text,
	"status" "ledger_status" NOT NULL,
	"evidence_note" text,
	"last_error" text,
	"provisioned_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "access_subjects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"external_subject_key" text,
	"full_name" text NOT NULL,
	"personal_email" text,
	"company_email" text,
	"google_account_email" text,
	"github_username" text,
	"division" text NOT NULL,
	"role_code" text NOT NULL,
	"status" "subject_status" DEFAULT 'ONBOARDING_STAGE_1' NOT NULL,
	"offboard_effective_at" timestamp with time zone,
	"offboard_job_id" text,
	"sla_reminder_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"label" text NOT NULL,
	"key_prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"created_by" uuid,
	"revoked_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "api_keys_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" text,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connector_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"provider" "provider_code" NOT NULL,
	"execution_mode" "execution_mode" NOT NULL,
	"pm_provider" "pm_provider",
	"is_enabled" boolean DEFAULT true NOT NULL,
	"public_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"encrypted_secrets" text,
	"secret_preview" text,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"key" text NOT NULL,
	"request_hash" text,
	"response_status" integer NOT NULL,
	"response_body" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"email_domain" text DEFAULT 'example.com' NOT NULL,
	"offboarding_sla_hours" integer DEFAULT 24 NOT NULL,
	"offboarding_default_hour_wib" integer DEFAULT 17 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "role_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"division" text NOT NULL,
	"role_code" text NOT NULL,
	"display_name" text NOT NULL,
	"required_accounts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"github_teams" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"drive_folders" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"pm_targets" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sop_links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"email_template_body" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"email" text NOT NULL,
	"full_name" text NOT NULL,
	"role" "user_role" NOT NULL,
	"password_hash" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "access_ledger_entries" ADD CONSTRAINT "access_ledger_entries_subject_id_access_subjects_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."access_subjects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_ledger_entries" ADD CONSTRAINT "access_ledger_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_subjects" ADD CONSTRAINT "access_subjects_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_configs" ADD CONSTRAINT "connector_configs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connector_configs" ADD CONSTRAINT "connector_configs_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_templates" ADD CONSTRAINT "role_templates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "access_ledger_org_subject_idx" ON "access_ledger_entries" USING btree ("organization_id","subject_id");--> statement-breakpoint
CREATE INDEX "access_ledger_org_status_idx" ON "access_ledger_entries" USING btree ("organization_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "access_subjects_active_key_uidx" ON "access_subjects" USING btree ("organization_id","external_subject_key") WHERE "access_subjects"."status" <> 'OFFBOARDED';--> statement-breakpoint
CREATE INDEX "access_subjects_org_status_idx" ON "access_subjects" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "api_keys_org_idx" ON "api_keys" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "audit_logs_org_created_idx" ON "audit_logs" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "connector_configs_org_provider_uidx" ON "connector_configs" USING btree ("organization_id","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "idempotency_keys_org_endpoint_key_uidx" ON "idempotency_keys" USING btree ("organization_id","endpoint","key");--> statement-breakpoint
CREATE UNIQUE INDEX "role_templates_org_div_role_uidx" ON "role_templates" USING btree ("organization_id","division","role_code");--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_org_email_uidx" ON "users" USING btree ("organization_id","email");