import type { LedgerStatus, SubjectStatus } from "../lib/types.ts";
import {
  translateLedgerStatus,
  translateSubjectStatus,
} from "../lib/ui-helpers.ts";

function subjectBadgeClass(status: SubjectStatus): string {
  switch (status) {
    case "ACTIVE":
      return "badge badge-success";
    case "OFFBOARDING_IN_PROGRESS":
      return "badge badge-danger";
    case "OFFBOARDING_SCHEDULED":
      return "badge badge-warn";
    case "ONBOARDING_STAGE_1":
    case "ONBOARDING_STAGE_2":
      return "badge badge-info";
    case "OFFBOARDED":
      return "badge";
  }
}

function ledgerBadgeClass(status: LedgerStatus): string {
  switch (status) {
    case "PROVISIONED":
      return "badge badge-success";
    case "FAILED":
    case "REVOCATION_FAILED":
      return "badge badge-danger";
    case "REVOCATION_PENDING":
    case "REVOCATION_SCHEDULED":
    case "PENDING_EXECUTION":
      return "badge badge-warn";
    case "PENDING_PREREQUISITE":
      return "badge badge-info";
    case "REVOKED":
      return "badge";
  }
}

export function SubjectStatusBadge({ status }: { status: SubjectStatus }) {
  return (
    <span className={subjectBadgeClass(status)}>
      {translateSubjectStatus(status)}
    </span>
  );
}

export function LedgerStatusBadge({ status }: { status: LedgerStatus }) {
  return (
    <span className={ledgerBadgeClass(status)}>
      {translateLedgerStatus(status)}
    </span>
  );
}
