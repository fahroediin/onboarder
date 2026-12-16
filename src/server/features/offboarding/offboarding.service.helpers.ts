import { ValidationError } from "../../shared/errors.ts";
import type { SlaNotifier } from "./offboarding.notifier.ts";
import { hasReminderInCurrentWindow } from "./offboarding.repo.helpers.ts";
import {
  computeBatchOffboardHash,
  computeSingleOffboardHash,
  hrisSingleOffboardSchema,
  normalizeBatchOffboardInput,
  normalizeHrisSingleOffboardInput,
  parseEffectiveAt,
  parseUuidOrThrow,
  triggerBatchOffboardSchema,
} from "./offboarding.schemas.ts";
import type {
  OffboardingRepo,
  ResolvedBatchPlanItem,
} from "./offboarding.repo.types.ts";

export interface SlaReminderSummary {
  checked: number;
  reminded: number;
  skipped: number;
}

export interface PreparedHrisSingle {
  subjectId?: string;
  targetLabel: string;
  effectiveAt: Date;
  requestHash: string;
}

/**
 * Validates and normalizes an HRIS single-offboard webhook payload.
 */
export function prepareHrisSingleOffboard(
  rawBody: unknown,
  defaultHourWib: number,
  currentNow: Date,
): PreparedHrisSingle {
  const parsed = hrisSingleOffboardSchema.safeParse(
    normalizeHrisSingleOffboardInput(rawBody),
  );
  if (!parsed.success) {
    throw new ValidationError(
      "Invalid HRIS offboarding payload",
      parsed.error.flatten(),
    );
  }

  const hasExplicitEffectiveAt =
    parsed.data.effectiveAt !== undefined && parsed.data.effectiveAt !== null;
  const effectiveAt = parseEffectiveAt(
    parsed.data.effectiveAt,
    defaultHourWib,
    currentNow,
  );
  const targetLabel =
    parsed.data.subjectId ??
    parsed.data.externalSubjectKey ??
    parsed.data.companyEmail ??
    parsed.data.query ??
    parsed.data.fullName ??
    "";

  return {
    subjectId: parsed.data.subjectId
      ? parseUuidOrThrow(parsed.data.subjectId, "subject ID")
      : undefined,
    targetLabel,
    effectiveAt,
    requestHash: computeSingleOffboardHash(
      targetLabel,
      hasExplicitEffectiveAt ? effectiveAt : null,
    ),
  };
}

/**
 * Validates and normalizes a batch offboard request into plan items and a deterministic request hash.
 */
export function prepareBatchOffboardPlan(
  items: unknown,
  defaultHourWib: number,
  currentNow: Date,
): { planItems: ResolvedBatchPlanItem[]; requestHash: string } {
  const normalizedInput = Array.isArray(items)
    ? normalizeBatchOffboardInput({ items })
    : normalizeBatchOffboardInput(items);
  const parsed = triggerBatchOffboardSchema.safeParse(normalizedInput);
  if (!parsed.success) {
    throw new ValidationError(
      "Invalid batch offboarding payload",
      parsed.error.flatten(),
    );
  }

  const hashItems: Array<{
    subjectId?: string;
    query?: string;
    effectiveAt: Date | null;
  }> = [];

  const planItems = parsed.data.items.map((item) => {
    const validId = item.subjectId
      ? parseUuidOrThrow(item.subjectId, "subject ID")
      : undefined;
    const hasExplicitEffectiveAt =
      item.effectiveAt !== undefined && item.effectiveAt !== null;
    const parsedDate = parseEffectiveAt(
      item.effectiveAt,
      defaultHourWib,
      currentNow,
    );
    hashItems.push({
      subjectId: validId,
      query: item.query,
      effectiveAt: hasExplicitEffectiveAt ? parsedDate : null,
    });
    return {
      subjectId: validId,
      query: item.query,
      effectiveAt: parsedDate,
    };
  });

  return {
    planItems,
    requestHash: computeBatchOffboardHash(hashItems),
  };
}

/**
 * Evaluates overdue offboarding subjects and sends at most one reminder per SLA window.
 */
export async function runOverdueSlaReminders(
  repo: OffboardingRepo,
  slaNotifier: SlaNotifier,
  slaHours: number,
  now: Date,
): Promise<SlaReminderSummary> {
  const candidates = await repo.listOverdueSlaCandidates(now, slaHours);
  let reminded = 0;
  let skipped = 0;

  for (const candidate of candidates) {
    const effectiveAt = candidate.subject.offboardEffectiveAt;
    if (
      !effectiveAt ||
      hasReminderInCurrentWindow(
        candidate.recentReminderLogs,
        effectiveAt,
        slaHours,
        now,
      )
    ) {
      skipped += 1;
      continue;
    }

    const sent = await slaNotifier.sendSlaReminder({
      organizationId: candidate.subject.organizationId,
      subject: candidate.subject,
      pendingEntries: candidate.pendingEntries,
      recipients: candidate.recipients,
      offboardEffectiveAt: effectiveAt,
      slaHours,
      now,
    });
    if (!sent) {
      skipped += 1;
      continue;
    }

    await repo.recordSlaReminderSent({
      organizationId: candidate.subject.organizationId,
      subjectId: candidate.subject.id,
      now,
      slaHours,
      offboardEffectiveAt: effectiveAt,
      pendingProviders: candidate.pendingEntries.map((e) => e.provider),
      recipients: candidate.recipients,
    });
    reminded += 1;
  }

  return { checked: candidates.length, reminded, skipped };
}
