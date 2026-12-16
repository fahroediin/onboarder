import { and, asc, eq, ne } from "drizzle-orm";
import type { DbClient } from "../../db/client.ts";
import {
  accessLedgerEntries,
  accessSubjects,
  auditLogs,
  idempotencyKeys,
} from "../../db/schema.ts";
import { ConflictError } from "../../shared/errors.ts";
import {
  extractPgErrorInfo,
  replayFromIdempotencyRecord,
  type AccessLedgerEntryRecord,
  type IdempotencyKeyRecord,
  type TriggerEpisodeInput,
  type TriggerEpisodeResult,
} from "./onboarding.repo.types.ts";

/**
 * Resolves PostgreSQL `23505` unique conflicts by checking idempotency replay first,
 * then mapping active `externalSubjectKey` collisions to `ConflictError`.
 */
export async function resolveUniqueConflict(
  findWinner: (
    organizationId: string,
    endpoint: string,
    key: string,
  ) => Promise<IdempotencyKeyRecord | null>,
  err: unknown,
  input: TriggerEpisodeInput,
): Promise<TriggerEpisodeResult> {
  const pgInfo = extractPgErrorInfo(err);
  if (pgInfo?.code !== "23505") {
    throw err;
  }
  if (input.idempotency) {
    const winner = await findWinner(
      input.organizationId,
      input.idempotency.endpoint,
      input.idempotency.key,
    );
    if (winner) {
      return replayFromIdempotencyRecord(winner, input.idempotency.requestHash);
    }
  }
  if (pgInfo.constraint === "access_subjects_active_key_uidx") {
    throw new ConflictError(
      "An active episode already exists for externalSubjectKey",
    );
  }
  throw err;
}

export type TxExecutor = Parameters<Parameters<DbClient["transaction"]>[0]>[0];

/**
 * Looks up a stored idempotency record for an organization, endpoint, and key.
 */
export async function findIdempotencyRecord(
  executor: DbClient | TxExecutor,
  organizationId: string,
  endpoint: string,
  key: string,
): Promise<IdempotencyKeyRecord | null> {
  const [row] = await executor
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.organizationId, organizationId),
        eq(idempotencyKeys.endpoint, endpoint),
        eq(idempotencyKeys.key, key),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * Ensures no non-OFFBOARDED episode currently holds the same externalSubjectKey.
 */
export async function assertNoActiveSubject(
  tx: TxExecutor,
  organizationId: string,
  externalSubjectKey: string | null,
): Promise<void> {
  if (externalSubjectKey === null) {
    return;
  }
  const [activeSubject] = await tx
    .select({ id: accessSubjects.id })
    .from(accessSubjects)
    .where(
      and(
        eq(accessSubjects.organizationId, organizationId),
        eq(accessSubjects.externalSubjectKey, externalSubjectKey),
        ne(accessSubjects.status, "OFFBOARDED"),
      ),
    )
    .limit(1);
  if (activeSubject) {
    throw new ConflictError(
      "An active episode already exists for externalSubjectKey",
    );
  }
}

/**
 * Lists all ledger entries belonging to a subject ordered by stage and creation time.
 */
export async function listEntriesForSubject(
  executor: DbClient | TxExecutor,
  organizationId: string,
  subjectId: string,
): Promise<AccessLedgerEntryRecord[]> {
  return executor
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
      asc(accessLedgerEntries.createdAt),
      asc(accessLedgerEntries.provider),
    );
}

/**
 * Inserts a new onboarding episode, its ledger entries, audit log, and optional idempotency record.
 */
export async function insertEpisodeInTx(
  tx: TxExecutor,
  input: TriggerEpisodeInput,
): Promise<TriggerEpisodeResult> {
  if (input.idempotency) {
    const existing = await findIdempotencyRecord(
      tx,
      input.organizationId,
      input.idempotency.endpoint,
      input.idempotency.key,
    );
    if (existing) {
      return replayFromIdempotencyRecord(
        existing,
        input.idempotency.requestHash,
      );
    }
  }

  await assertNoActiveSubject(
    tx,
    input.organizationId,
    input.normalized.externalSubjectKey,
  );

  const [subject] = await tx
    .insert(accessSubjects)
    .values({
      organizationId: input.organizationId,
      externalSubjectKey: input.normalized.externalSubjectKey,
      fullName: input.normalized.fullName,
      personalEmail: input.normalized.personalEmail,
      companyEmail: input.normalized.companyEmail,
      googleAccountEmail: input.normalized.googleAccountEmail,
      githubUsername: input.normalized.githubUsername,
      division: input.normalized.division,
      roleCode: input.normalized.roleCode,
      status: input.initialSubjectStatus,
    })
    .returning();
  if (!subject) {
    throw new Error("Failed to insert access subject");
  }

  const ledgerEntries =
    input.plannedEntries.length > 0
      ? await tx
          .insert(accessLedgerEntries)
          .values(
            input.plannedEntries.map((entry) => ({
              subjectId: subject.id,
              organizationId: input.organizationId,
              provider: entry.provider,
              executionMode: entry.executionMode,
              stage: entry.stage,
              targetResource: entry.targetResource,
              status: entry.status,
              updatedBy: input.actor.actorId,
            })),
          )
          .returning()
      : [];

  await tx.insert(auditLogs).values({
    organizationId: input.organizationId,
    actorType: input.actor.actorType,
    actorId: input.actor.actorId,
    action: "onboarding.triggered",
    entityType: "ACCESS_SUBJECT",
    entityId: subject.id,
    metadata: {
      division: subject.division,
      roleCode: subject.roleCode,
      initialStatus: subject.status,
      entryCount: ledgerEntries.length,
    },
  });

  if (input.idempotency) {
    await tx.insert(idempotencyKeys).values({
      organizationId: input.organizationId,
      endpoint: input.idempotency.endpoint,
      key: input.idempotency.key,
      requestHash: input.idempotency.requestHash,
      responseStatus: 201,
      responseBody: { subject, ledgerEntries },
    });
  }

  return { subject, ledgerEntries, replayed: false, statusCode: 201 };
}
