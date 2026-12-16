import type { AdapterRegistry } from "../connectors/registry.ts";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
} from "../onboarding/onboarding.repo.types.ts";
import type { TemplatesService } from "../templates/templates.service.ts";
import type { JobsRepo } from "./boss.repo.ts";

export interface WorkerHandlerDeps {
  jobsRepo: JobsRepo;
  templatesService: Pick<TemplatesService, "getByDivisionRole">;
  adapterRegistry: AdapterRegistry;
}

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : "Unknown worker error";
}

export async function processSingleProvisionEntry(
  deps: WorkerHandlerDeps,
  subject: AccessSubjectRecord,
  entry: AccessLedgerEntryRecord,
  isFinalAttempt: boolean,
): Promise<void> {
  if (
    entry.executionMode === "MANUAL_TASK" ||
    entry.status !== "PENDING_EXECUTION"
  ) {
    return;
  }
  const template = await deps.templatesService.getByDivisionRole(
    subject.organizationId,
    subject.division,
    subject.roleCode,
  );
  const adapter = await deps.adapterRegistry.resolve(
    subject.organizationId,
    entry.provider,
  );
  try {
    const result = await adapter.provision({
      organizationId: subject.organizationId,
      subject,
      entry,
      template,
    });
    if (result.status === "PENDING_EXECUTION") {
      await deps.jobsRepo.applyProvisionOutcome({
        organizationId: subject.organizationId,
        entryId: entry.id,
        outcome: { kind: "MANUAL_TASK" },
      });
      return;
    }
    if (result.status === "PROVISIONED") {
      await deps.jobsRepo.applyProvisionOutcome({
        organizationId: subject.organizationId,
        entryId: entry.id,
        outcome: {
          kind: "PROVISIONED",
          externalIdentifier: result.externalIdentifier,
          evidenceNote: result.evidenceNote,
        },
      });
      return;
    }
    await deps.jobsRepo.applyProvisionOutcome({
      organizationId: subject.organizationId,
      entryId: entry.id,
      outcome: { kind: "FAILED", errorMessage: result.errorMessage },
    });
  } catch (err) {
    if (!isFinalAttempt) throw err;
    await deps.jobsRepo.applyProvisionOutcome({
      organizationId: subject.organizationId,
      entryId: entry.id,
      outcome: { kind: "FAILED", errorMessage: toErrorMessage(err) },
    });
  }
}

export async function processSingleRevocationEntry(
  deps: WorkerHandlerDeps,
  subject: AccessSubjectRecord,
  entry: AccessLedgerEntryRecord,
  isFinalAttempt: boolean,
): Promise<void> {
  if (
    entry.executionMode === "MANUAL_TASK" ||
    entry.status !== "REVOCATION_PENDING"
  ) {
    return;
  }
  const template = await deps.templatesService.getByDivisionRole(
    subject.organizationId,
    subject.division,
    subject.roleCode,
  );
  const adapter = await deps.adapterRegistry.resolve(
    subject.organizationId,
    entry.provider,
  );
  try {
    const result = await adapter.revoke({
      organizationId: subject.organizationId,
      subject,
      entry,
      template,
    });
    if (result.status === "REVOCATION_PENDING") {
      await deps.jobsRepo.applyRevocationOutcome({
        organizationId: subject.organizationId,
        entryId: entry.id,
        outcome: { kind: "MANUAL_TASK" },
      });
      return;
    }
    if (result.status === "REVOKED") {
      await deps.jobsRepo.applyRevocationOutcome({
        organizationId: subject.organizationId,
        entryId: entry.id,
        outcome: { kind: "REVOKED", evidenceNote: result.evidenceNote },
      });
      return;
    }
    await deps.jobsRepo.applyRevocationOutcome({
      organizationId: subject.organizationId,
      entryId: entry.id,
      outcome: { kind: "REVOCATION_FAILED", errorMessage: result.errorMessage },
    });
  } catch (err) {
    if (!isFinalAttempt) throw err;
    await deps.jobsRepo.applyRevocationOutcome({
      organizationId: subject.organizationId,
      entryId: entry.id,
      outcome: { kind: "REVOCATION_FAILED", errorMessage: toErrorMessage(err) },
    });
  }
}

/**
 * Processes all Stage 2 provisioning entries for a subject, deferring transient rethrows until all siblings run.
 */
export async function runStageTwoProvisionBatch(
  deps: WorkerHandlerDeps,
  subject: AccessSubjectRecord,
  entries: ReadonlyArray<AccessLedgerEntryRecord>,
  isFinalAttempt: boolean,
): Promise<void> {
  let firstTransientError: unknown = null;
  for (const entry of entries) {
    if (entry.stage !== 2) continue;
    try {
      await processSingleProvisionEntry(deps, subject, entry, isFinalAttempt);
    } catch (err) {
      if (firstTransientError === null) {
        firstTransientError = err;
      }
    }
  }
  if (firstTransientError !== null) {
    throw firstTransientError;
  }
}

/**
 * Processes all pending revocation entries for a subject, deferring transient rethrows until all siblings run.
 */
export async function runMultiEntryRevocationBatch(
  deps: WorkerHandlerDeps,
  subject: AccessSubjectRecord,
  entries: ReadonlyArray<AccessLedgerEntryRecord>,
  isFinalAttempt: boolean,
): Promise<void> {
  let firstTransientError: unknown = null;
  for (const entry of entries) {
    try {
      await processSingleRevocationEntry(deps, subject, entry, isFinalAttempt);
    } catch (err) {
      if (firstTransientError === null) {
        firstTransientError = err;
      }
    }
  }
  if (firstTransientError !== null) {
    throw firstTransientError;
  }
}
