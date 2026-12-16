import { and, desc, eq, ilike, or } from "drizzle-orm";
import type { DbClient } from "../../db/client.ts";
import {
  accessLedgerEntries,
  accessSubjects,
  auditLogs,
} from "../../db/schema.ts";
import { NotFoundError, StateTransitionError } from "../../shared/errors.ts";
import {
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../shared/state-machine.ts";
import {
  findIdempotencyRecord,
  insertEpisodeInTx,
  listEntriesForSubject,
  resolveUniqueConflict,
} from "./onboarding.repo.helpers.ts";
import { updateSubjectProfileInTx } from "./onboarding.repo.profile.ts";
import type {
  AccessSubjectRecord,
  AdvanceStageTwoInput,
  AdvanceStageTwoResult,
  OnboardingRepo,
  RetryLedgerEntryResult,
  SubjectDetail,
  TriggerEpisodeInput,
  TriggerEpisodeResult,
} from "./onboarding.repo.types.ts";
import type { ParsedListSubjectsFilters } from "./onboarding.schemas.ts";

export { resolveUniqueConflict } from "./onboarding.repo.helpers.ts";
export * from "./onboarding.repo.types.ts";

/**
 * Creates a Drizzle-backed repository for onboarding episodes, idempotency, and audit logging.
 */
export function createDrizzleOnboardingRepo(db: DbClient): OnboardingRepo {
  return {
    async createEpisodeAtomic(
      input: TriggerEpisodeInput,
    ): Promise<TriggerEpisodeResult> {
      try {
        return await db.transaction((tx) => insertEpisodeInTx(tx, input));
      } catch (err) {
        return resolveUniqueConflict(
          (orgId, endpoint, key) =>
            findIdempotencyRecord(db, orgId, endpoint, key),
          err,
          input,
        );
      }
    },

    async transitionToStageTwoAtomic(
      input: AdvanceStageTwoInput,
    ): Promise<AdvanceStageTwoResult> {
      return db.transaction(async (tx) => {
        const now = new Date();
        const [updatedSubject] = await tx
          .update(accessSubjects)
          .set({
            status: "ONBOARDING_STAGE_2",
            companyEmail: input.companyEmail,
            updatedAt: now,
          })
          .where(
            and(
              eq(accessSubjects.organizationId, input.organizationId),
              eq(accessSubjects.id, input.subjectId),
              eq(accessSubjects.status, "ONBOARDING_STAGE_1"),
            ),
          )
          .returning();

        if (!updatedSubject) {
          const [existing] = await tx
            .select()
            .from(accessSubjects)
            .where(
              and(
                eq(accessSubjects.organizationId, input.organizationId),
                eq(accessSubjects.id, input.subjectId),
              ),
            )
            .limit(1);
          if (!existing) {
            throw new NotFoundError("Onboarding subject not found");
          }
          if (existing.status !== "ONBOARDING_STAGE_2") {
            transitionSubjectStatus(existing.status, "ONBOARDING_STAGE_2", {
              actorRole: input.actor.actorRole,
            });
          }
          const entries = await listEntriesForSubject(
            tx,
            input.organizationId,
            input.subjectId,
          );
          return { subject: existing, ledgerEntries: entries, advanced: false };
        }

        const nextStatus = transitionLedgerStatus(
          "PENDING_PREREQUISITE",
          "PENDING_EXECUTION",
          { actorRole: input.actor.actorRole },
        );

        await tx
          .update(accessLedgerEntries)
          .set({
            status: nextStatus,
            updatedBy: input.actor.actorId,
            updatedAt: now,
          })
          .where(
            and(
              eq(accessLedgerEntries.organizationId, input.organizationId),
              eq(accessLedgerEntries.subjectId, input.subjectId),
              eq(accessLedgerEntries.status, "PENDING_PREREQUISITE"),
            ),
          );

        await tx.insert(auditLogs).values({
          organizationId: input.organizationId,
          actorType: input.actor.actorType,
          actorId: input.actor.actorId,
          action: "onboarding.stage_two_advanced",
          entityType: "ACCESS_SUBJECT",
          entityId: updatedSubject.id,
          metadata: { companyEmail: input.companyEmail },
        });

        const ledgerEntries = await listEntriesForSubject(
          tx,
          input.organizationId,
          input.subjectId,
        );
        return { subject: updatedSubject, ledgerEntries, advanced: true };
      });
    },

    async listSubjects(
      organizationId: string,
      filters: ParsedListSubjectsFilters,
    ): Promise<AccessSubjectRecord[]> {
      const conditions = [eq(accessSubjects.organizationId, organizationId)];
      if (filters.status)
        conditions.push(eq(accessSubjects.status, filters.status));
      if (filters.division)
        conditions.push(eq(accessSubjects.division, filters.division));
      if (filters.search) {
        const pattern = `%${filters.search}%`;
        const searchClause = or(
          ilike(accessSubjects.fullName, pattern),
          ilike(accessSubjects.companyEmail, pattern),
          ilike(accessSubjects.personalEmail, pattern),
          ilike(accessSubjects.externalSubjectKey, pattern),
          ilike(accessSubjects.githubUsername, pattern),
        );
        if (searchClause) conditions.push(searchClause);
      }
      return db
        .select()
        .from(accessSubjects)
        .where(and(...conditions))
        .orderBy(desc(accessSubjects.createdAt))
        .limit(filters.limit)
        .offset(filters.offset);
    },

    async getSubjectDetail(
      organizationId: string,
      subjectId: string,
    ): Promise<SubjectDetail | null> {
      const [subject] = await db
        .select()
        .from(accessSubjects)
        .where(
          and(
            eq(accessSubjects.organizationId, organizationId),
            eq(accessSubjects.id, subjectId),
          ),
        )
        .limit(1);
      if (!subject) return null;

      const [ledgerEntries, subjectAuditLogs] = await Promise.all([
        listEntriesForSubject(db, organizationId, subjectId),
        db
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.organizationId, organizationId),
              eq(auditLogs.entityType, "ACCESS_SUBJECT"),
              eq(auditLogs.entityId, subjectId),
            ),
          )
          .orderBy(desc(auditLogs.createdAt)),
      ]);
      return { subject, ledgerEntries, auditLogs: subjectAuditLogs };
    },

    async retryLedgerEntryAtomic(
      input,
    ): Promise<RetryLedgerEntryResult | null> {
      return db.transaction(async (tx) => {
        const [entry] = await tx
          .select()
          .from(accessLedgerEntries)
          .where(
            and(
              eq(accessLedgerEntries.organizationId, input.organizationId),
              eq(accessLedgerEntries.id, input.entryId),
            ),
          )
          .limit(1);
        if (!entry) return null;

        const nextStatus = input.resolveNextStatus(entry.status);
        const [updatedEntry] = await tx
          .update(accessLedgerEntries)
          .set({
            status: nextStatus,
            lastError: null,
            updatedBy: input.actor.actorId,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(accessLedgerEntries.organizationId, input.organizationId),
              eq(accessLedgerEntries.id, input.entryId),
              eq(accessLedgerEntries.status, entry.status),
            ),
          )
          .returning();
        if (!updatedEntry) {
          throw new StateTransitionError(
            "Ledger entry status changed concurrently; retry aborted",
          );
        }
        const [subject] = await tx
          .select()
          .from(accessSubjects)
          .where(
            and(
              eq(accessSubjects.organizationId, input.organizationId),
              eq(accessSubjects.id, entry.subjectId),
            ),
          )
          .limit(1);
        if (!subject) return null;

        await tx.insert(auditLogs).values({
          organizationId: input.organizationId,
          actorType: input.actor.actorType,
          actorId: input.actor.actorId,
          action: "ledger_entry.retried",
          entityType: "ACCESS_SUBJECT",
          entityId: subject.id,
          metadata: {
            entryId: updatedEntry.id,
            provider: updatedEntry.provider,
            previousStatus: entry.status,
            nextStatus,
          },
        });
        return { entry: updatedEntry, subject };
      });
    },

    async updateSubjectProfileAtomic(organizationId, subjectId, patch, actor) {
      return db.transaction((tx) =>
        updateSubjectProfileInTx(tx, organizationId, subjectId, patch, actor),
      );
    },
  };
}
