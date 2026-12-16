import { and, asc, eq } from "drizzle-orm";
import type { DbClient } from "../../db/client.ts";
import { accessLedgerEntries, accessSubjects } from "../../db/schema.ts";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
} from "../onboarding/onboarding.repo.types.ts";
import {
  applyProvisionInTx,
  applyRevocationInTx,
  executeOffboardInTx,
  loadEntryAndSubjectInTx,
  type ApplyProvisionInput,
  type ApplyRevocationInput,
} from "./boss.repo.tx.ts";

export type {
  ApplyProvisionInput,
  ApplyRevocationInput,
  ProvisionOutcome,
  RevocationOutcome,
} from "./boss.repo.tx.ts";

export interface JobsRepo {
  findSubject(
    organizationId: string,
    subjectId: string,
  ): Promise<AccessSubjectRecord | null>;
  listSubjectEntries(
    organizationId: string,
    subjectId: string,
  ): Promise<AccessLedgerEntryRecord[]>;
  findEntryAndSubject(
    organizationId: string,
    entryId: string,
  ): Promise<{
    entry: AccessLedgerEntryRecord;
    subject: AccessSubjectRecord;
  } | null>;
  setSubjectOffboardJobId(
    organizationId: string,
    subjectId: string,
    jobId: string | null,
  ): Promise<void>;
  getSubjectOffboardJobId(
    organizationId: string,
    subjectId: string,
  ): Promise<string | null>;
  applyProvisionOutcome(input: ApplyProvisionInput): Promise<void>;
  applyExecuteOffboard(
    organizationId: string,
    subjectId: string,
  ): Promise<{ executed: boolean; hasAutoRevocations: boolean }>;
  applyRevocationOutcome(input: ApplyRevocationInput): Promise<void>;
}

/**
 * Creates a Drizzle-backed repository for background worker state transitions and audit logs.
 */
export function createDrizzleJobsRepo(db: DbClient): JobsRepo {
  return {
    async findSubject(organizationId, subjectId) {
      const [row] = await db
        .select()
        .from(accessSubjects)
        .where(
          and(
            eq(accessSubjects.organizationId, organizationId),
            eq(accessSubjects.id, subjectId),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async listSubjectEntries(organizationId, subjectId) {
      return db
        .select()
        .from(accessLedgerEntries)
        .where(
          and(
            eq(accessLedgerEntries.organizationId, organizationId),
            eq(accessLedgerEntries.subjectId, subjectId),
          ),
        )
        .orderBy(
          asc(accessLedgerEntries.stage),
          asc(accessLedgerEntries.provider),
        );
    },

    async findEntryAndSubject(organizationId, entryId) {
      return db.transaction((tx) =>
        loadEntryAndSubjectInTx(tx, organizationId, entryId),
      );
    },

    async setSubjectOffboardJobId(organizationId, subjectId, jobId) {
      await db
        .update(accessSubjects)
        .set({ offboardJobId: jobId, updatedAt: new Date() })
        .where(
          and(
            eq(accessSubjects.organizationId, organizationId),
            eq(accessSubjects.id, subjectId),
          ),
        );
    },

    async getSubjectOffboardJobId(organizationId, subjectId) {
      const [row] = await db
        .select({ offboardJobId: accessSubjects.offboardJobId })
        .from(accessSubjects)
        .where(
          and(
            eq(accessSubjects.organizationId, organizationId),
            eq(accessSubjects.id, subjectId),
          ),
        )
        .limit(1);
      return row?.offboardJobId ?? null;
    },

    async applyProvisionOutcome(input) {
      await db.transaction((tx) => applyProvisionInTx(tx, input));
    },

    async applyExecuteOffboard(organizationId, subjectId) {
      return db.transaction((tx) =>
        executeOffboardInTx(tx, organizationId, subjectId),
      );
    },

    async applyRevocationOutcome(input) {
      await db.transaction((tx) => applyRevocationInTx(tx, input));
    },
  };
}
