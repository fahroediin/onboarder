import { ValidationError } from "../../shared/errors.ts";
import type { LedgerStatus } from "../../shared/types.ts";
import type {
  AccessSubjectRecord,
  BatchMatchCandidate,
  BatchMatchItem,
  BatchMatchPreview,
  BatchMatchStatus,
  ResolvedBatchPlanItem,
} from "./offboarding.repo.types.ts";

export {
  buildMonitoringItems,
  hasReminderInCurrentWindow,
} from "./offboarding.sla.helpers.ts";

function toCandidate(subject: AccessSubjectRecord): BatchMatchCandidate {
  return {
    id: subject.id,
    fullName: subject.fullName,
    companyEmail: subject.companyEmail,
    externalSubjectKey: subject.externalSubjectKey,
    division: subject.division,
    roleCode: subject.roleCode,
    status: subject.status,
  };
}

function isAlreadyOffboarding(subject: AccessSubjectRecord): boolean {
  return (
    subject.status === "OFFBOARDING_SCHEDULED" ||
    subject.status === "OFFBOARDING_IN_PROGRESS"
  );
}

/**
 * Finds non-OFFBOARDED subjects matching a query case-insensitively across fullName, companyEmail, and externalSubjectKey.
 */
export function matchQueryAgainstSubjects(
  subjects: ReadonlyArray<AccessSubjectRecord>,
  rawQuery: string,
): AccessSubjectRecord[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [];
  const activePool = subjects.filter((s) => s.status !== "OFFBOARDED");

  const exactMatches = activePool.filter(
    (s) =>
      s.externalSubjectKey?.trim().toLowerCase() === q ||
      s.companyEmail?.trim().toLowerCase() === q ||
      s.fullName.trim().toLowerCase() === q,
  );
  if (exactMatches.length > 0) {
    return exactMatches;
  }

  return activePool.filter((s) => s.fullName.trim().toLowerCase().includes(q));
}

function classifyMatches(matches: ReadonlyArray<AccessSubjectRecord>): {
  matchStatus: BatchMatchStatus;
  matchedSubject: BatchMatchCandidate | null;
} {
  if (matches.length === 0) {
    return { matchStatus: "NOT_FOUND", matchedSubject: null };
  }
  if (matches.length > 1) {
    return { matchStatus: "AMBIGUOUS", matchedSubject: null };
  }
  const single = matches[0];
  if (!single) {
    return { matchStatus: "NOT_FOUND", matchedSubject: null };
  }
  const candidate = toCandidate(single);
  if (isAlreadyOffboarding(single)) {
    return { matchStatus: "ALREADY_OFFBOARDING", matchedSubject: candidate };
  }
  return { matchStatus: "MATCHED", matchedSubject: candidate };
}

interface MatchSummaryCounters {
  matched: number;
  ambiguous: number;
  notFound: number;
  alreadyOffboarding: number;
  duplicates: number;
}

const STATUS_COUNTER_KEY: Record<BatchMatchStatus, keyof MatchSummaryCounters> =
  {
    MATCHED: "matched",
    AMBIGUOUS: "ambiguous",
    NOT_FOUND: "notFound",
    ALREADY_OFFBOARDING: "alreadyOffboarding",
  };

function recordMatchClassification(
  counters: MatchSummaryCounters,
  seenIds: Set<string>,
  matchStatus: BatchMatchStatus,
  matchedSubject: BatchMatchCandidate | null,
): void {
  counters[STATUS_COUNTER_KEY[matchStatus]] += 1;
  if (matchStatus !== "MATCHED" || !matchedSubject) return;
  if (seenIds.has(matchedSubject.id)) {
    counters.duplicates += 1;
    return;
  }
  seenIds.add(matchedSubject.id);
}

/**
 * Evaluates batch offboarding preview lines and computes match diagnostics and duplicate counts.
 */
export function matchBatchLines(
  subjects: ReadonlyArray<AccessSubjectRecord>,
  lines: ReadonlyArray<{ query: string; effectiveAt?: string | Date | null }>,
): BatchMatchPreview {
  const items: BatchMatchItem[] = [];
  const seenIds = new Set<string>();
  const counters: MatchSummaryCounters = {
    matched: 0,
    ambiguous: 0,
    notFound: 0,
    alreadyOffboarding: 0,
    duplicates: 0,
  };

  lines.forEach((line, index) => {
    const matches = matchQueryAgainstSubjects(subjects, line.query);
    const classified = classifyMatches(matches);
    recordMatchClassification(
      counters,
      seenIds,
      classified.matchStatus,
      classified.matchedSubject,
    );

    items.push({
      index,
      query: line.query.trim(),
      effectiveAt:
        line.effectiveAt instanceof Date
          ? line.effectiveAt.toISOString()
          : (line.effectiveAt ?? null),
      matchStatus: classified.matchStatus,
      matchedSubject: classified.matchedSubject,
      candidates: matches.map(toCandidate),
    });
  });

  return {
    items,
    canProceed:
      items.length > 0 &&
      counters.ambiguous === 0 &&
      counters.notFound === 0 &&
      counters.alreadyOffboarding === 0 &&
      counters.duplicates === 0,
    summary: {
      total: items.length,
      ...counters,
    },
  };
}

interface BatchIssue {
  index: number;
  query: string;
  reason: BatchMatchStatus | "DUPLICATE_IN_BATCH";
  candidateCount: number;
}

function resolveSingleBatchItem(
  subjects: ReadonlyArray<AccessSubjectRecord>,
  item: ResolvedBatchPlanItem,
): { subject: AccessSubjectRecord | null; issueReason?: BatchMatchStatus } {
  const matches = item.subjectId
    ? subjects.filter(
        (s) => s.id === item.subjectId && s.status !== "OFFBOARDED",
      )
    : matchQueryAgainstSubjects(subjects, item.query ?? "");

  if (matches.length === 0) {
    return { subject: null, issueReason: "NOT_FOUND" };
  }
  if (matches.length > 1) {
    return { subject: null, issueReason: "AMBIGUOUS" };
  }
  const single = matches[0] ?? null;
  if (!single) {
    return { subject: null, issueReason: "NOT_FOUND" };
  }
  if (isAlreadyOffboarding(single)) {
    return { subject: null, issueReason: "ALREADY_OFFBOARDING" };
  }
  return { subject: single };
}

/**
 * Re-validates all batch offboarding items inside a transaction and throws `ValidationError` before any mutation.
 */
export function resolveBatchSubjectsOrThrow(
  subjects: ReadonlyArray<AccessSubjectRecord>,
  items: ReadonlyArray<ResolvedBatchPlanItem>,
): Array<{ subject: AccessSubjectRecord; effectiveAt: Date }> {
  const issues: BatchIssue[] = [];
  const resolved: Array<{ subject: AccessSubjectRecord; effectiveAt: Date }> =
    [];
  const seenSubjectIds = new Set<string>();

  items.forEach((item, index) => {
    const label = item.query ?? item.subjectId ?? "";
    const result = resolveSingleBatchItem(subjects, item);
    if (!result.subject) {
      const candidateCount = item.subjectId
        ? 0
        : matchQueryAgainstSubjects(subjects, item.query ?? "").length;
      issues.push({
        index,
        query: label,
        reason: result.issueReason ?? "NOT_FOUND",
        candidateCount,
      });
      return;
    }
    if (seenSubjectIds.has(result.subject.id)) {
      issues.push({
        index,
        query: label,
        reason: "DUPLICATE_IN_BATCH",
        candidateCount: 1,
      });
      return;
    }
    seenSubjectIds.add(result.subject.id);
    resolved.push({ subject: result.subject, effectiveAt: item.effectiveAt });
  });

  if (issues.length > 0) {
    throw new ValidationError(
      "Batch offboarding aborted because one or more entries are unresolved, already offboarding, or duplicated",
      { issues },
    );
  }

  return resolved;
}

/**
 * Returns whether a ledger entry status should transition to `REVOCATION_SCHEDULED` when scheduling offboarding.
 */
export function shouldScheduleEntryRevocation(status: LedgerStatus): boolean {
  return (
    status === "PENDING_PREREQUISITE" ||
    status === "PENDING_EXECUTION" ||
    status === "FAILED" ||
    status === "PROVISIONED"
  );
}
