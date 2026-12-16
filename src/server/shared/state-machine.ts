import { ForbiddenError, StateTransitionError } from "./errors.ts";
import type { ActorRole, LedgerStatus, SubjectStatus } from "./types.ts";

export interface SubjectTransitionContext {
  actorRole: ActorRole;
  allRequiredProvisioned?: boolean;
  allEntriesRevoked?: boolean;
}

export interface LedgerTransitionContext {
  actorRole: ActorRole;
}

interface SubjectTransitionRule {
  actors: ReadonlySet<ActorRole>;
  guard?: (ctx: SubjectTransitionContext) => string | null;
}

const HR_ADMIN_SYSTEM: ReadonlySet<ActorRole> = new Set([
  "HR",
  "ADMIN",
  "SYSTEM",
]);
const INFRA_ADMIN_SYSTEM: ReadonlySet<ActorRole> = new Set([
  "INFRA",
  "ADMIN",
  "SYSTEM",
]);
const ALL_INTERNAL_ACTORS: ReadonlySet<ActorRole> = new Set([
  "HR",
  "INFRA",
  "ADMIN",
  "SYSTEM",
]);

const SUBJECT_TRANSITIONS: Record<
  SubjectStatus,
  Partial<Record<SubjectStatus, SubjectTransitionRule>>
> = {
  ONBOARDING_STAGE_1: {
    ONBOARDING_STAGE_2: { actors: INFRA_ADMIN_SYSTEM },
    OFFBOARDING_SCHEDULED: { actors: HR_ADMIN_SYSTEM },
    OFFBOARDING_IN_PROGRESS: { actors: HR_ADMIN_SYSTEM },
  },
  ONBOARDING_STAGE_2: {
    ACTIVE: {
      actors: INFRA_ADMIN_SYSTEM,
      guard: (ctx) =>
        ctx.allRequiredProvisioned === true
          ? null
          : "Cannot transition to ACTIVE until all required ledger entries are PROVISIONED",
    },
    OFFBOARDING_SCHEDULED: { actors: HR_ADMIN_SYSTEM },
    OFFBOARDING_IN_PROGRESS: { actors: HR_ADMIN_SYSTEM },
  },
  ACTIVE: {
    OFFBOARDING_SCHEDULED: { actors: HR_ADMIN_SYSTEM },
    OFFBOARDING_IN_PROGRESS: { actors: HR_ADMIN_SYSTEM },
  },
  OFFBOARDING_SCHEDULED: {
    ACTIVE: { actors: HR_ADMIN_SYSTEM },
    OFFBOARDING_IN_PROGRESS: { actors: HR_ADMIN_SYSTEM },
  },
  OFFBOARDING_IN_PROGRESS: {
    OFFBOARDED: {
      actors: INFRA_ADMIN_SYSTEM,
      guard: (ctx) =>
        ctx.allEntriesRevoked === true
          ? null
          : "Cannot transition to OFFBOARDED until 100% of ledger entries are REVOKED",
    },
  },
  OFFBOARDED: {},
};

const LEDGER_TRANSITIONS: Record<
  LedgerStatus,
  Partial<Record<LedgerStatus, ReadonlySet<ActorRole>>>
> = {
  PENDING_PREREQUISITE: {
    PENDING_EXECUTION: INFRA_ADMIN_SYSTEM,
    REVOCATION_SCHEDULED: HR_ADMIN_SYSTEM,
    REVOKED: HR_ADMIN_SYSTEM,
  },
  PENDING_EXECUTION: {
    PROVISIONED: INFRA_ADMIN_SYSTEM,
    FAILED: INFRA_ADMIN_SYSTEM,
    REVOCATION_SCHEDULED: HR_ADMIN_SYSTEM,
    REVOCATION_PENDING: HR_ADMIN_SYSTEM,
    REVOKED: ALL_INTERNAL_ACTORS,
  },
  FAILED: {
    PENDING_EXECUTION: ALL_INTERNAL_ACTORS,
    PROVISIONED: INFRA_ADMIN_SYSTEM,
    REVOCATION_SCHEDULED: HR_ADMIN_SYSTEM,
    REVOCATION_PENDING: HR_ADMIN_SYSTEM,
    REVOKED: ALL_INTERNAL_ACTORS,
  },
  PROVISIONED: {
    REVOCATION_SCHEDULED: HR_ADMIN_SYSTEM,
    REVOCATION_PENDING: HR_ADMIN_SYSTEM,
    REVOKED: INFRA_ADMIN_SYSTEM,
  },
  REVOCATION_SCHEDULED: {
    PROVISIONED: HR_ADMIN_SYSTEM,
    REVOCATION_PENDING: HR_ADMIN_SYSTEM,
    REVOKED: INFRA_ADMIN_SYSTEM,
  },
  REVOCATION_PENDING: {
    REVOKED: INFRA_ADMIN_SYSTEM,
    REVOCATION_FAILED: INFRA_ADMIN_SYSTEM,
  },
  REVOCATION_FAILED: {
    REVOCATION_PENDING: ALL_INTERNAL_ACTORS,
    REVOKED: INFRA_ADMIN_SYSTEM,
  },
  REVOKED: {},
};

/**
 * Transitions an access subject between lifecycle states after validating actor role and guards.
 */
export function transitionSubjectStatus(
  current: SubjectStatus,
  next: SubjectStatus,
  ctx: SubjectTransitionContext,
): SubjectStatus {
  const rule = SUBJECT_TRANSITIONS[current][next];
  if (!rule) {
    throw new StateTransitionError(
      `Illegal subject status transition from ${current} to ${next}`,
    );
  }
  if (!rule.actors.has(ctx.actorRole)) {
    throw new ForbiddenError(
      `Actor role ${ctx.actorRole} cannot transition subject from ${current} to ${next}`,
    );
  }
  const guardError = rule.guard ? rule.guard(ctx) : null;
  if (guardError !== null) {
    throw new StateTransitionError(guardError);
  }
  return next;
}

/**
 * Transitions an access ledger entry between execution/revocation states after validating actor role.
 */
export function transitionLedgerStatus(
  current: LedgerStatus,
  next: LedgerStatus,
  ctx: LedgerTransitionContext,
): LedgerStatus {
  const allowedActors = LEDGER_TRANSITIONS[current][next];
  if (!allowedActors) {
    throw new StateTransitionError(
      `Illegal ledger status transition from ${current} to ${next}`,
    );
  }
  if (!allowedActors.has(ctx.actorRole)) {
    throw new ForbiddenError(
      `Actor role ${ctx.actorRole} cannot transition ledger entry from ${current} to ${next}`,
    );
  }
  return next;
}

/**
 * Evaluates whether a subject should automatically roll up to ACTIVE or OFFBOARDED based on its ledger entries.
 */
export function resolveSubjectRollupTransition(
  currentStatus: SubjectStatus,
  entries: ReadonlyArray<{ status: LedgerStatus; isRequired?: boolean }>,
): SubjectStatus | null {
  if (entries.length === 0) {
    return null;
  }
  if (currentStatus === "ONBOARDING_STAGE_2") {
    const allRequiredProvisioned = entries.every(
      (entry) => entry.isRequired === false || entry.status === "PROVISIONED",
    );
    return allRequiredProvisioned ? "ACTIVE" : null;
  }
  if (currentStatus === "OFFBOARDING_IN_PROGRESS") {
    const allRevoked = entries.every((entry) => entry.status === "REVOKED");
    return allRevoked ? "OFFBOARDED" : null;
  }
  return null;
}
