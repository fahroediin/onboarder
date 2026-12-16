import { and, asc, desc, eq, inArray, isNotNull, lt, ne } from "drizzle-orm";
import type { DbClient } from "../../db/client.ts";
import {
  accessLedgerEntries,
  accessSubjects,
  auditLogs,
  users,
} from "../../db/schema.ts";
import { executeOffboardInTx } from "../jobs/boss.repo.tx.ts";
import { findIdempotencyRecord } from "../onboarding/onboarding.repo.helpers.ts";
import { extractPgErrorInfo } from "../onboarding/onboarding.repo.types.ts";
import { buildMonitoringItems } from "./offboarding.repo.helpers.ts";
import {
  cancelScheduledOffboardInTx,
  executeBatchOffboardInTx,
  executeSingleOffboardInTx,
} from "./offboarding.repo.tx.ts";
import {
  replayBatchOffboardIdempotency,
  replaySingleOffboardIdempotency,
  type AccessLedgerEntryRecord,
  type AuditLogRecord,
  type OffboardingRepo,
  type OverdueSlaCandidate,
} from "./offboarding.repo.types.ts";

export * from "./offboarding.repo.types.ts";

const MS_PER_HOUR = 3_600_000;

function groupEntriesBySubject(
  entries: ReadonlyArray<AccessLedgerEntryRecord>,
): Map<string, AccessLedgerEntryRecord[]> {
  const map = new Map<string, AccessLedgerEntryRecord[]>();
  for (const entry of entries) {
    const list = map.get(entry.subjectId) ?? [];
    list.push(entry);
    map.set(entry.subjectId, list);
  }
  return map;
}

/**
 * Creates a Drizzle-backed repository for single/batch/scheduled offboarding and SLA monitoring.
 */
export function createDrizzleOffboardingRepo(db: DbClient): OffboardingRepo {
  return {
    async findIdempotency(organizationId, endpoint, key) {
      return findIdempotencyRecord(db, organizationId, endpoint, key);
    },

    async listActiveSubjectsForMatching(organizationId) {
      return db
        .select()
        .from(accessSubjects)
        .where(
          and(
            eq(accessSubjects.organizationId, organizationId),
            ne(accessSubjects.status, "OFFBOARDED"),
          ),
        )
        .orderBy(asc(accessSubjects.fullName));
    },

    async triggerOffboardAtomic(input) {
      try {
        return await db.transaction((tx) =>
          executeSingleOffboardInTx(tx, input),
        );
      } catch (err) {
        const pgInfo = extractPgErrorInfo(err);
        if (pgInfo?.code === "23505" && input.idempotency) {
          const winner = await findIdempotencyRecord(
            db,
            input.organizationId,
            input.idempotency.endpoint,
            input.idempotency.key,
          );
          if (winner) {
            return replaySingleOffboardIdempotency(
              winner,
              input.idempotency.requestHash,
            );
          }
        }
        throw err;
      }
    },

    async triggerBatchOffboardAtomic(input) {
      try {
        return await db.transaction((tx) =>
          executeBatchOffboardInTx(tx, input),
        );
      } catch (err) {
        const pgInfo = extractPgErrorInfo(err);
        if (pgInfo?.code === "23505" && input.idempotency) {
          const winner = await findIdempotencyRecord(
            db,
            input.organizationId,
            input.idempotency.endpoint,
            input.idempotency.key,
          );
          if (winner) {
            return replayBatchOffboardIdempotency(
              winner,
              input.idempotency.requestHash,
            );
          }
        }
        throw err;
      }
    },

    async cancelScheduledOffboardAtomic(organizationId, subjectId, actor, now) {
      return db.transaction((tx) =>
        cancelScheduledOffboardInTx(tx, organizationId, subjectId, actor, now),
      );
    },

    async activateScheduledOffboardAtomic(organizationId, subjectId, now) {
      return db.transaction((tx) =>
        executeOffboardInTx(tx, organizationId, subjectId, now),
      );
    },

    async listMonitoring(organizationId, slaHours, now) {
      const subjects = await db
        .select()
        .from(accessSubjects)
        .where(
          and(
            eq(accessSubjects.organizationId, organizationId),
            inArray(accessSubjects.status, [
              "OFFBOARDING_SCHEDULED",
              "OFFBOARDING_IN_PROGRESS",
              "OFFBOARDED",
            ]),
          ),
        )
        .orderBy(desc(accessSubjects.updatedAt));

      if (subjects.length === 0) return [];
      const entries = await db
        .select()
        .from(accessLedgerEntries)
        .where(
          and(
            eq(accessLedgerEntries.organizationId, organizationId),
            inArray(
              accessLedgerEntries.subjectId,
              subjects.map((s) => s.id),
            ),
          ),
        )
        .orderBy(
          asc(accessLedgerEntries.stage),
          asc(accessLedgerEntries.provider),
        );

      return buildMonitoringItems(
        subjects,
        groupEntriesBySubject(entries),
        slaHours,
        now,
      );
    },

    async listOverdueSlaCandidates(now, slaHours) {
      const cutoff = new Date(now.getTime() - slaHours * MS_PER_HOUR);
      const overdueSubjects = await db
        .select()
        .from(accessSubjects)
        .where(
          and(
            eq(accessSubjects.status, "OFFBOARDING_IN_PROGRESS"),
            isNotNull(accessSubjects.offboardEffectiveAt),
            lt(accessSubjects.offboardEffectiveAt, cutoff),
          ),
        );
      if (overdueSubjects.length === 0) return [];

      const orgIds = [...new Set(overdueSubjects.map((s) => s.organizationId))];
      const subjectIds = overdueSubjects.map((s) => s.id);

      const [entries, reminderLogs, adminInfraUsers] = await Promise.all([
        db
          .select()
          .from(accessLedgerEntries)
          .where(
            and(
              inArray(accessLedgerEntries.subjectId, subjectIds),
              ne(accessLedgerEntries.status, "REVOKED"),
            ),
          )
          .orderBy(asc(accessLedgerEntries.provider)),
        db
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.entityType, "ACCESS_SUBJECT"),
              inArray(auditLogs.entityId, subjectIds),
              eq(auditLogs.action, "offboarding.sla_reminder_sent"),
            ),
          )
          .orderBy(desc(auditLogs.createdAt)),
        db
          .select({
            organizationId: users.organizationId,
            email: users.email,
          })
          .from(users)
          .where(
            and(
              inArray(users.organizationId, orgIds),
              inArray(users.role, ["INFRA", "ADMIN", "HR"]),
              eq(users.isActive, true),
            ),
          ),
      ]);

      const entriesBySubject = groupEntriesBySubject(entries);
      const logsBySubject = new Map<string, AuditLogRecord[]>();
      for (const log of reminderLogs) {
        const list = logsBySubject.get(log.entityId) ?? [];
        list.push(log);
        logsBySubject.set(log.entityId, list);
      }
      const recipientsByOrg = new Map<string, string[]>();
      for (const u of adminInfraUsers) {
        const list = recipientsByOrg.get(u.organizationId) ?? [];
        list.push(u.email);
        recipientsByOrg.set(u.organizationId, list);
      }

      return overdueSubjects.map(
        (subject): OverdueSlaCandidate => ({
          subject,
          pendingEntries: entriesBySubject.get(subject.id) ?? [],
          recipients: recipientsByOrg.get(subject.organizationId) ?? [],
          recentReminderLogs: logsBySubject.get(subject.id) ?? [],
        }),
      );
    },

    async recordSlaReminderSent(input) {
      await db.transaction(async (tx) => {
        await tx
          .update(accessSubjects)
          .set({
            slaReminderSentAt: input.now,
            updatedAt: input.now,
          })
          .where(
            and(
              eq(accessSubjects.organizationId, input.organizationId),
              eq(accessSubjects.id, input.subjectId),
            ),
          );

        await tx.insert(auditLogs).values({
          organizationId: input.organizationId,
          actorType: "SYSTEM",
          actorId: null,
          action: "offboarding.sla_reminder_sent",
          entityType: "ACCESS_SUBJECT",
          entityId: input.subjectId,
          createdAt: input.now,
          metadata: {
            slaHours: input.slaHours,
            offboardEffectiveAt: input.offboardEffectiveAt.toISOString(),
            pendingProviders: input.pendingProviders,
            recipients: input.recipients,
          },
        });
      });
    },
  };
}
