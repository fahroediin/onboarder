import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
  AuditLogRecord,
  OffboardingMonitoringItem,
} from "./offboarding.repo.types.ts";

const MS_PER_HOUR = 3_600_000;

/**
 * Builds monitoring dashboard rows with SLA overdue status and ledger revocation counts.
 */
export function buildMonitoringItems(
  subjects: ReadonlyArray<AccessSubjectRecord>,
  entriesBySubjectId: ReadonlyMap<string, AccessLedgerEntryRecord[]>,
  slaHours: number,
  now: Date,
): OffboardingMonitoringItem[] {
  return subjects.map((subject) => {
    const ledgerEntries = entriesBySubjectId.get(subject.id) ?? [];
    const slaDueAt = subject.offboardEffectiveAt
      ? new Date(subject.offboardEffectiveAt.getTime() + slaHours * MS_PER_HOUR)
      : null;
    const isSlaOverdue =
      subject.status === "OFFBOARDING_IN_PROGRESS" &&
      slaDueAt !== null &&
      slaDueAt.getTime() < now.getTime();

    let revoked = 0;
    let pending = 0;
    let failed = 0;
    let scheduled = 0;
    for (const entry of ledgerEntries) {
      if (entry.status === "REVOKED") revoked += 1;
      else if (entry.status === "REVOCATION_PENDING") pending += 1;
      else if (entry.status === "REVOCATION_FAILED") failed += 1;
      else if (entry.status === "REVOCATION_SCHEDULED") scheduled += 1;
    }

    return {
      subject,
      ledgerEntries,
      slaDueAt,
      isSlaOverdue,
      counts: {
        total: ledgerEntries.length,
        revoked,
        pending,
        failed,
        scheduled,
      },
    };
  });
}

/**
 * Determines whether an SLA reminder was already logged within the active `slaHours` window.
 */
export function hasReminderInCurrentWindow(
  logs: ReadonlyArray<AuditLogRecord>,
  offboardEffectiveAt: Date,
  slaHours: number,
  now: Date,
): boolean {
  const windowMs = slaHours * MS_PER_HOUR;
  return logs.some((log) => {
    if (log.action !== "offboarding.sla_reminder_sent") return false;
    if (log.createdAt.getTime() < offboardEffectiveAt.getTime()) return false;
    return log.createdAt.getTime() + windowMs > now.getTime();
  });
}
