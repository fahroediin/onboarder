import { resolveSubjectRollupTransition } from "../../shared/state-machine.ts";
import type { ActorContext } from "../../shared/types.ts";
import { parseUuidOrThrow } from "../onboarding/onboarding.schemas.ts";
import type { OnboardingService } from "../onboarding/onboarding.service.ts";
import type {
  CompleteTaskResult,
  InfraTaskItem,
  InfraTasksRepo,
} from "./infra-tasks.repo.ts";
import {
  parseCompleteProvisionInput,
  parseCompleteRevocationInput,
  parseTaskKind,
  type InfraTaskKind,
} from "./infra-tasks.schemas.ts";

export interface InfraTasksServiceDeps {
  repo: InfraTasksRepo;
  onboardingService: Pick<OnboardingService, "advanceToStageTwo">;
  companyEmailDomain: string;
}

/**
 * Coordinates the Infra manual task queue, provision proof completion, Stage 2 dispatch, and revocation confirmation.
 */
export class InfraTasksService {
  private readonly repo: InfraTasksRepo;
  private readonly onboardingService: Pick<
    OnboardingService,
    "advanceToStageTwo"
  >;
  private readonly companyEmailDomain: string;

  constructor(deps: InfraTasksServiceDeps) {
    this.repo = deps.repo;
    this.onboardingService = deps.onboardingService;
    this.companyEmailDomain = deps.companyEmailDomain;
  }

  async listOpenTasks(
    orgId: string,
    kind?: InfraTaskKind | string,
  ): Promise<InfraTaskItem[]> {
    const validKind = parseTaskKind(kind);
    return this.repo.listOpenTasks(orgId, validKind);
  }

  async completeProvisionTask(
    orgId: string,
    entryId: string,
    input: unknown,
    actor: ActorContext,
  ): Promise<CompleteTaskResult> {
    const validEntryId = parseUuidOrThrow(entryId, "ledger entry ID");
    const parsed = parseCompleteProvisionInput(input);

    const result = await this.repo.completeProvisionAtomic({
      organizationId: orgId,
      entryId: validEntryId,
      actor,
      companyEmail: parsed.companyEmail,
      externalIdentifier: parsed.externalIdentifier,
      evidenceNote: parsed.evidenceNote,
      companyEmailDomain: this.companyEmailDomain,
    });

    if (
      result.entry.provider === "MAIL_ROUNDCUBE" &&
      result.subject.status === "ONBOARDING_STAGE_1" &&
      result.subject.companyEmail
    ) {
      const stageTwo = await this.onboardingService.advanceToStageTwo(
        orgId,
        result.subject.id,
        result.subject.companyEmail,
        actor,
      );
      if (
        resolveSubjectRollupTransition(
          stageTwo.subject.status,
          stageTwo.ledgerEntries,
        ) === "ACTIVE"
      ) {
        const finalSubject = await this.repo.rollupSubjectToActiveAtomic(
          orgId,
          stageTwo.subject.id,
          actor,
          result.entry.id,
        );
        return { entry: result.entry, subject: finalSubject };
      }
      return { entry: result.entry, subject: stageTwo.subject };
    }

    return result;
  }

  async completeRevocationTask(
    orgId: string,
    entryId: string,
    input: unknown,
    actor: ActorContext,
  ): Promise<CompleteTaskResult> {
    const validEntryId = parseUuidOrThrow(entryId, "ledger entry ID");
    const parsed = parseCompleteRevocationInput(input);

    return this.repo.completeRevocationAtomic({
      organizationId: orgId,
      entryId: validEntryId,
      actor,
      evidenceNote: parsed.evidenceNote,
    });
  }
}
