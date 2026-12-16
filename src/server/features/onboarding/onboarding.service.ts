import type { ConnectorsRepo } from "../connectors/connectors.repo.ts";
import type { TemplatesService } from "../templates/templates.service.ts";
import { NotFoundError, ValidationError } from "../../shared/errors.ts";
import {
  transitionLedgerStatus,
  transitionSubjectStatus,
} from "../../shared/state-machine.ts";
import type {
  ActorContext,
  ExecutionMode,
  JobScheduler,
  LedgerStatus,
  ProviderCode,
} from "../../shared/types.ts";
import type {
  AccessSubjectRecord,
  AdvanceStageTwoResult,
  OnboardingRepo,
  RetryLedgerEntryResult,
  SubjectDetail,
  TriggerEpisodeResult,
} from "./onboarding.repo.ts";
import {
  buildLedgerExpansion,
  computeTriggerRequestHash,
  listSubjectsFiltersSchema,
  normalizeTriggerRawInput,
  parseUuidOrThrow,
  triggerOnboardingSchema,
  updateSubjectProfileSchema,
  validateCompanyEmail,
} from "./onboarding.schemas.ts";

export interface OnboardingServiceDeps {
  repo: OnboardingRepo;
  templatesService: TemplatesService;
  jobScheduler: JobScheduler;
  companyEmailDomain: string;
  connectorsRepo?: Pick<ConnectorsRepo, "listByOrg">;
}

/**
 * Coordinates two-stage onboarding episodes, idempotent HRIS ingestion, re-hire checks, and retries.
 */
export class OnboardingService {
  private readonly repo: OnboardingRepo;
  private readonly templatesService: TemplatesService;
  private readonly jobScheduler: JobScheduler;
  private readonly companyEmailDomain: string;
  private readonly connectorsRepo?: Pick<ConnectorsRepo, "listByOrg">;

  constructor(deps: OnboardingServiceDeps) {
    this.repo = deps.repo;
    this.templatesService = deps.templatesService;
    this.jobScheduler = deps.jobScheduler;
    this.companyEmailDomain = deps.companyEmailDomain;
    this.connectorsRepo = deps.connectorsRepo;
  }

  private async resolveExecutionModes(
    orgId: string,
  ): Promise<Partial<Record<ProviderCode, ExecutionMode>>> {
    if (!this.connectorsRepo) {
      return {};
    }
    const configs = await this.connectorsRepo.listByOrg(orgId);
    const modes: Partial<Record<ProviderCode, ExecutionMode>> = {};
    for (const cfg of configs) {
      modes[cfg.provider] = cfg.executionMode;
    }
    return modes;
  }

  async triggerOnboarding(
    orgId: string,
    input: unknown,
    actor: ActorContext,
    idempotencyKey?: string,
    endpoint = "POST:/api/onboarding",
  ): Promise<TriggerEpisodeResult> {
    const parsed = triggerOnboardingSchema.safeParse(
      normalizeTriggerRawInput(input),
    );
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid onboarding payload",
        parsed.error.flatten(),
      );
    }

    const companyEmail =
      parsed.data.companyEmail !== null
        ? validateCompanyEmail(
            parsed.data.companyEmail,
            this.companyEmailDomain,
          )
        : null;
    const normalized = { ...parsed.data, companyEmail };

    const template = await this.templatesService.getByDivisionRole(
      orgId,
      normalized.division,
      normalized.roleCode,
    );
    if (!template) {
      throw new NotFoundError(
        `Role template not found for ${normalized.division}/${normalized.roleCode}`,
      );
    }

    if (
      template.requiredAccounts.includes("GITHUB_ORG") &&
      !normalized.githubUsername
    ) {
      throw new ValidationError(
        "githubUsername is required when role requires GITHUB_ORG",
      );
    }

    const executionModes = await this.resolveExecutionModes(orgId);
    const { initialSubjectStatus, entries } = buildLedgerExpansion(template, {
      companyEmail,
      executionModes,
    });

    const trimmedKey = idempotencyKey?.trim();
    const result = await this.repo.createEpisodeAtomic({
      organizationId: orgId,
      actor,
      normalized,
      initialSubjectStatus,
      plannedEntries: entries,
      idempotency: trimmedKey
        ? {
            endpoint,
            key: trimmedKey,
            requestHash: computeTriggerRequestHash(normalized),
          }
        : undefined,
    });

    if (!result.replayed && result.subject.status === "ONBOARDING_STAGE_2") {
      await this.jobScheduler.enqueueStageTwo(orgId, result.subject.id);
    }

    return result;
  }

  async advanceToStageTwo(
    orgId: string,
    subjectId: string,
    companyEmail: string,
    actor: ActorContext,
  ): Promise<AdvanceStageTwoResult> {
    const validSubjectId = parseUuidOrThrow(subjectId, "subject ID");
    const validEmail = validateCompanyEmail(
      companyEmail,
      this.companyEmailDomain,
    );

    transitionSubjectStatus("ONBOARDING_STAGE_1", "ONBOARDING_STAGE_2", {
      actorRole: actor.actorRole,
    });

    const result = await this.repo.transitionToStageTwoAtomic({
      organizationId: orgId,
      subjectId: validSubjectId,
      companyEmail: validEmail,
      actor,
    });

    if (result.advanced) {
      await this.jobScheduler.enqueueStageTwo(orgId, result.subject.id);
    }

    return result;
  }

  async listSubjects(
    orgId: string,
    filters: unknown = {},
  ): Promise<AccessSubjectRecord[]> {
    const parsed = listSubjectsFiltersSchema.safeParse(filters);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid onboarding filter parameters",
        parsed.error.flatten(),
      );
    }
    return this.repo.listSubjects(orgId, parsed.data);
  }

  async getSubjectDetail(
    orgId: string,
    subjectId: string,
  ): Promise<SubjectDetail> {
    const validSubjectId = parseUuidOrThrow(subjectId, "subject ID");
    const detail = await this.repo.getSubjectDetail(orgId, validSubjectId);
    if (!detail) {
      throw new NotFoundError("Onboarding subject not found");
    }
    return detail;
  }

  async retryLedgerEntry(
    orgId: string,
    entryId: string,
    actor: ActorContext,
  ): Promise<RetryLedgerEntryResult> {
    const validEntryId = parseUuidOrThrow(entryId, "ledger entry ID");

    const result = await this.repo.retryLedgerEntryAtomic({
      organizationId: orgId,
      entryId: validEntryId,
      actor,
      resolveNextStatus: (current: LedgerStatus): LedgerStatus => {
        if (current === "REVOCATION_FAILED") {
          return transitionLedgerStatus(current, "REVOCATION_PENDING", {
            actorRole: actor.actorRole,
          });
        }
        return transitionLedgerStatus(current, "PENDING_EXECUTION", {
          actorRole: actor.actorRole,
        });
      },
    });

    if (!result) {
      throw new NotFoundError("Ledger entry not found");
    }

    if (
      result.entry.status === "PENDING_EXECUTION" &&
      result.entry.stage === 2 &&
      result.subject.status === "ONBOARDING_STAGE_2"
    ) {
      await this.jobScheduler.enqueueStageTwo(orgId, result.subject.id);
    } else if (result.entry.status === "REVOCATION_PENDING") {
      await this.jobScheduler.enqueueRevocations(orgId, result.subject.id);
    }

    return result;
  }

  async updateSubjectProfile(
    orgId: string,
    subjectId: string,
    input: unknown,
    actor: ActorContext,
  ): Promise<AccessSubjectRecord> {
    const validSubjectId = parseUuidOrThrow(subjectId, "subject ID");
    const parsed = updateSubjectProfileSchema.safeParse(input);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid subject profile update payload",
        parsed.error.flatten(),
      );
    }
    return this.repo.updateSubjectProfileAtomic(
      orgId,
      validSubjectId,
      parsed.data,
      actor,
    );
  }
}
