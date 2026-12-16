import { and, asc, eq, or, type SQL } from "drizzle-orm";
import type { DbClient } from "../../db/client.ts";
import { accessLedgerEntries, accessSubjects } from "../../db/schema.ts";
import { NotFoundError } from "../../shared/errors.ts";
import type { ActorContext } from "../../shared/types.ts";
import {
  applySubjectRollupInTx,
  deriveTaskKind,
  type AccessSubjectRecord,
  type CompleteProvisionRepoInput,
  type CompleteRevocationRepoInput,
  type CompleteTaskResult,
  type InfraTaskItem,
} from "./infra-tasks.repo.helpers.ts";
import {
  executeProvisionInTx,
  executeRevocationInTx,
} from "./infra-tasks.repo.tx.ts";
import type { InfraTaskKind } from "./infra-tasks.schemas.ts";

export * from "./infra-tasks.repo.helpers.ts";

export interface InfraTasksRepo {
  listOpenTasks(
    organizationId: string,
    kind?: InfraTaskKind,
  ): Promise<InfraTaskItem[]>;
  completeProvisionAtomic(
    input: CompleteProvisionRepoInput,
  ): Promise<CompleteTaskResult>;
  completeRevocationAtomic(
    input: CompleteRevocationRepoInput,
  ): Promise<CompleteTaskResult>;
  rollupSubjectToActiveAtomic(
    organizationId: string,
    subjectId: string,
    actor: ActorContext,
    triggerEntryId: string,
  ): Promise<AccessSubjectRecord>;
}

function buildTaskKindFilter(kind?: InfraTaskKind): SQL {
  const provisionClause = or(
    and(
      eq(accessLedgerEntries.executionMode, "MANUAL_TASK"),
      eq(accessLedgerEntries.status, "PENDING_EXECUTION"),
    ),
    eq(accessLedgerEntries.status, "FAILED"),
  );
  const revocationClause = or(
    and(
      eq(accessLedgerEntries.executionMode, "MANUAL_TASK"),
      eq(accessLedgerEntries.status, "REVOCATION_PENDING"),
    ),
    eq(accessLedgerEntries.status, "REVOCATION_FAILED"),
  );

  if (kind === "PROVISION" && provisionClause) {
    return provisionClause;
  }
  if (kind === "REVOCATION" && revocationClause) {
    return revocationClause;
  }
  const combined = or(provisionClause, revocationClause);
  if (!combined) {
    throw new Error("Failed to construct infra task queue filter");
  }
  return combined;
}

/**
 * Creates a Drizzle-backed repository for the Infra manual provisioning and revocation queue.
 */
export function createDrizzleInfraTasksRepo(db: DbClient): InfraTasksRepo {
  return {
    async listOpenTasks(organizationId: string, kind?: InfraTaskKind): Promise<
      InfraTaskItem[]
    > {
      const rows = await db
        .select({
          entry: accessLedgerEntries,
          subject: accessSubjects,
        })
        .from(accessLedgerEntries)
        .innerJoin(
          accessSubjects,
          and(
            eq(accessLedgerEntries.subjectId, accessSubjects.id),
            eq(
              accessLedgerEntries.organizationId,
              accessSubjects.organizationId,
            ),
          ),
        )
        .where(
          and(
            eq(accessLedgerEntries.organizationId, organizationId),
            buildTaskKindFilter(kind),
          ),
        )
        .orderBy(
          asc(accessLedgerEntries.createdAt),
          asc(accessLedgerEntries.stage),
          asc(accessLedgerEntries.provider),
        );

      return rows.map((row) => ({
        entry: row.entry,
        subject: row.subject,
        taskKind: deriveTaskKind(row.entry.status),
      }));
    },

    async completeProvisionAtomic(
      input: CompleteProvisionRepoInput,
    ): Promise<CompleteTaskResult> {
      return db.transaction((tx) => executeProvisionInTx(tx, input));
    },

    async completeRevocationAtomic(
      input: CompleteRevocationRepoInput,
    ): Promise<CompleteTaskResult> {
      return db.transaction((tx) => executeRevocationInTx(tx, input));
    },

    async rollupSubjectToActiveAtomic(
      organizationId: string,
      subjectId: string,
      actor: ActorContext,
      triggerEntryId: string,
    ): Promise<AccessSubjectRecord> {
      return db.transaction(async (tx) => {
        const [subject] = await tx
          .select()
          .from(accessSubjects)
          .where(
            and(
              eq(accessSubjects.organizationId, organizationId),
              eq(accessSubjects.id, subjectId),
            ),
          )
          .limit(1);
        if (!subject) {
          throw new NotFoundError("Access subject not found");
        }
        return applySubjectRollupInTx(
          tx,
          subject,
          actor,
          triggerEntryId,
          new Date(),
        );
      });
    },
  };
}
