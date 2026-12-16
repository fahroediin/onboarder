import { NotFoundError, ValidationError } from "../../shared/errors.ts";
import type { ActorContext, JobScheduler } from "../../shared/types.ts";
import type { SlaNotifier } from "./offboarding.notifier.ts";
import {
  matchBatchLines,
  matchQueryAgainstSubjects,
} from "./offboarding.repo.helpers.ts";
import {
  replaySingleOffboardIdempotency,
  type AccessLedgerEntryRecord,
  type AccessSubjectRecord,
  type BatchMatchPreview,
  type BatchOffboardResult,
  type OffboardingMonitoringItem,
  type OffboardingRepo,
  type OffboardSubjectResult,
} from "./offboarding.repo.ts";
import {
  computeSingleOffboardHash,
  normalizePreviewBatchInput,
  parseEffectiveAt,
  parseUuidOrThrow,
  previewBatchSchema,
} from "./offboarding.schemas.ts";
import {
  prepareBatchOffboardPlan,
  prepareHrisSingleOffboard,
  runOverdueSlaReminders,
  type SlaReminderSummary,
} from "./offboarding.service.helpers.ts";

export type { SlaReminderSummary };

export interface OffboardingServiceDeps {
  repo: OffboardingRepo;
  jobScheduler: JobScheduler;
  slaNotifier: SlaNotifier;
  slaHours?: number;
  defaultHourWib?: number;
  now?: () => Date;
}

/**
 * Coordinates single, batch, and scheduled offboarding episodes plus SLA escalation reminders.
 */
export class OffboardingService {
  private readonly repo: OffboardingRepo;
  private readonly jobScheduler: JobScheduler;
  private readonly slaNotifier: SlaNotifier;
  private readonly slaHours: number;
  private readonly defaultHourWib: number;
  private readonly now: () => Date;

  constructor(deps: OffboardingServiceDeps) {
    this.repo = deps.repo;
    this.jobScheduler = deps.jobScheduler;
    this.slaNotifier = deps.slaNotifier;
    this.slaHours = deps.slaHours ?? 24;
    this.defaultHourWib = deps.defaultHourWib ?? 17;
    this.now = deps.now ?? (() => new Date());
  }

  private async dispatchScheduledJobs(
    orgId: string,
    result: OffboardSubjectResult,
  ): Promise<void> {
    if (result.replayed) return;
    if (result.mode === "IMMEDIATE") {
      if (result.previousJobId) {
        await this.jobScheduler.cancelScheduledOffboard(
          orgId,
          result.subject.id,
          result.previousJobId,
        );
      }
      if (result.hasAutoRevocations) {
        await this.jobScheduler.enqueueRevocations(orgId, result.subject.id);
      }
      return;
    }
    if (result.subject.offboardEffectiveAt) {
      await this.jobScheduler.scheduleOffboard(
        orgId,
        result.subject.id,
        result.subject.offboardEffectiveAt,
      );
    }
  }

  async previewBatchMatches(
    orgId: string,
    lines: Array<{ query: string; effectiveAt?: string }>,
  ): Promise<BatchMatchPreview> {
    const parsed = previewBatchSchema.safeParse(
      normalizePreviewBatchInput({ lines }),
    );
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid batch preview payload",
        parsed.error.flatten(),
      );
    }
    const subjects = await this.repo.listActiveSubjectsForMatching(orgId);
    return matchBatchLines(subjects, parsed.data.lines);
  }

  async triggerOffboard(
    orgId: string,
    subjectId: string,
    effectiveAt: Date | string | null | undefined,
    actor: ActorContext,
    idempotencyKey?: string,
    endpoint = "POST:/api/offboarding",
  ): Promise<OffboardSubjectResult> {
    const validSubjectId = parseUuidOrThrow(subjectId, "subject ID");
    const currentNow = this.now();
    const hasExplicit = effectiveAt !== undefined && effectiveAt !== null;
    const parsedEffectiveAt = parseEffectiveAt(
      effectiveAt,
      this.defaultHourWib,
      currentNow,
    );

    const trimmedKey = idempotencyKey?.trim();
    const result = await this.repo.triggerOffboardAtomic({
      organizationId: orgId,
      subjectId: validSubjectId,
      effectiveAt: parsedEffectiveAt,
      now: currentNow,
      actor,
      idempotency: trimmedKey
        ? {
            endpoint,
            key: trimmedKey,
            requestHash: computeSingleOffboardHash(
              validSubjectId,
              hasExplicit ? parsedEffectiveAt : null,
            ),
          }
        : undefined,
    });

    await this.dispatchScheduledJobs(orgId, result);
    return result;
  }

  async triggerHrisSingleOffboard(
    orgId: string,
    rawBody: unknown,
    actor: ActorContext,
    idempotencyKey?: string,
  ): Promise<OffboardSubjectResult> {
    const currentNow = this.now();
    const prepared = prepareHrisSingleOffboard(
      rawBody,
      this.defaultHourWib,
      currentNow,
    );
    const trimmedKey = idempotencyKey?.trim();
    const endpoint = "POST:/api/v1/events/offboard";

    if (trimmedKey) {
      const existing = await this.repo.findIdempotency(
        orgId,
        endpoint,
        trimmedKey,
      );
      if (existing) {
        return replaySingleOffboardIdempotency(existing, prepared.requestHash);
      }
    }

    let resolvedSubjectId = prepared.subjectId;
    if (!resolvedSubjectId) {
      const subjects = await this.repo.listActiveSubjectsForMatching(orgId);
      const matches = matchQueryAgainstSubjects(subjects, prepared.targetLabel);
      if (matches.length === 0) {
        throw new NotFoundError("Access subject not found");
      }
      if (matches.length > 1 || !matches[0]) {
        throw new ValidationError(
          "Offboarding query matched multiple active subjects",
          { count: matches.length },
        );
      }
      resolvedSubjectId = matches[0].id;
    }

    const result = await this.repo.triggerOffboardAtomic({
      organizationId: orgId,
      subjectId: resolvedSubjectId,
      effectiveAt: prepared.effectiveAt,
      now: currentNow,
      actor,
      idempotency: trimmedKey
        ? { endpoint, key: trimmedKey, requestHash: prepared.requestHash }
        : undefined,
    });

    await this.dispatchScheduledJobs(orgId, result);
    return result;
  }

  async triggerBatchOffboard(
    orgId: string,
    items: unknown,
    actor: ActorContext,
    idempotencyKey?: string,
    endpoint = "POST:/api/offboarding/batch",
  ): Promise<BatchOffboardResult> {
    const currentNow = this.now();
    const { planItems, requestHash } = prepareBatchOffboardPlan(
      items,
      this.defaultHourWib,
      currentNow,
    );

    const trimmedKey = idempotencyKey?.trim();
    const result = await this.repo.triggerBatchOffboardAtomic({
      organizationId: orgId,
      items: planItems,
      now: currentNow,
      actor,
      idempotency: trimmedKey
        ? { endpoint, key: trimmedKey, requestHash }
        : undefined,
    });

    if (!result.replayed) {
      for (const itemResult of result.items) {
        await this.dispatchScheduledJobs(orgId, itemResult);
      }
    }
    return result;
  }

  async cancelScheduledOffboard(
    orgId: string,
    subjectId: string,
    actor: ActorContext,
  ): Promise<{
    subject: AccessSubjectRecord;
    ledgerEntries: AccessLedgerEntryRecord[];
  }> {
    const validSubjectId = parseUuidOrThrow(subjectId, "subject ID");
    const result = await this.repo.cancelScheduledOffboardAtomic(
      orgId,
      validSubjectId,
      actor,
      this.now(),
    );
    await this.jobScheduler.cancelScheduledOffboard(orgId, validSubjectId);
    return { subject: result.subject, ledgerEntries: result.ledgerEntries };
  }

  async activateScheduledOffboard(
    orgId: string,
    subjectId: string,
  ): Promise<{ executed: boolean; hasAutoRevocations: boolean }> {
    const validSubjectId = parseUuidOrThrow(subjectId, "subject ID");
    const res = await this.repo.activateScheduledOffboardAtomic(
      orgId,
      validSubjectId,
      this.now(),
    );
    if (res.executed && res.hasAutoRevocations) {
      await this.jobScheduler.enqueueRevocations(orgId, validSubjectId);
    }
    return res;
  }

  async listMonitoring(orgId: string): Promise<OffboardingMonitoringItem[]> {
    return this.repo.listMonitoring(orgId, this.slaHours, this.now());
  }

  async sendOverdueSlaReminders(now: Date): Promise<SlaReminderSummary> {
    return runOverdueSlaReminders(
      this.repo,
      this.slaNotifier,
      this.slaHours,
      now,
    );
  }
}
