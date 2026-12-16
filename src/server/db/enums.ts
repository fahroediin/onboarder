import { pgEnum } from "drizzle-orm/pg-core";
import {
  EXECUTION_MODES,
  LEDGER_STATUSES,
  PM_PROVIDERS,
  PROVIDER_CODES,
  SUBJECT_STATUSES,
  USER_ROLES,
} from "../shared/types.ts";

export const userRoleEnum = pgEnum("user_role", USER_ROLES);
export const subjectStatusEnum = pgEnum("subject_status", SUBJECT_STATUSES);
export const ledgerStatusEnum = pgEnum("ledger_status", LEDGER_STATUSES);
export const providerCodeEnum = pgEnum("provider_code", PROVIDER_CODES);
export const executionModeEnum = pgEnum("execution_mode", EXECUTION_MODES);
export const pmProviderEnum = pgEnum("pm_provider", PM_PROVIDERS);
