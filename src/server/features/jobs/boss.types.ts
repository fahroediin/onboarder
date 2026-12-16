import type PgBoss from "pg-boss";
import type { DbClient } from "../../db/client.ts";
import type { JobScheduler } from "../../shared/types.ts";
import type { AdapterRegistry } from "../connectors/registry.ts";
import type { TemplatesService } from "../templates/templates.service.ts";
import type { JobsRepo } from "./boss.repo.ts";

export const QUEUE_NAMES = {
  PROVISION_STAGE_2: "provision-stage-2",
  EXECUTE_OFFBOARD: "execute-offboard",
  REVOKE_ENTRY: "revoke-entry",
  OFFBOARD_SLA_CHECK: "offboard-sla-check",
} as const;

export const DEFAULT_RETRY_OPTIONS = {
  retryLimit: 5,
  retryDelay: 30,
  retryBackoff: true,
} as const;

export interface StageTwoJobPayload {
  organizationId: string;
  subjectId: string;
}

export interface ExecuteOffboardJobPayload {
  organizationId: string;
  subjectId: string;
}

export interface RevokeEntryJobPayload {
  organizationId: string;
  subjectId: string;
  entryId?: string;
}

export interface BossJobWithMetadata<T> {
  id: string;
  name: string;
  data: T;
  expireInSeconds: number;
  retryCount: number;
  retryLimit: number;
}

export type BossWorkHandler<T> = (
  jobs: BossJobWithMetadata<T>[],
) => Promise<void>;

export interface BossClient {
  on(event: "error", handler: (error: Error) => void): void;
  start(): Promise<unknown>;
  stop(options?: { graceful?: boolean; timeout?: number }): Promise<void>;
  isInstalled(): Promise<unknown>;
  createQueue(name: string, options?: PgBoss.Queue): Promise<void>;
  schedule(
    name: string,
    cron: string,
    data?: object,
    options?: PgBoss.ScheduleOptions,
  ): Promise<void>;
  work<T>(
    name: string,
    options: PgBoss.WorkOptions & { includeMetadata: true },
    handler: BossWorkHandler<T>,
  ): Promise<string>;
  send(
    name: string,
    data: object,
    options: PgBoss.SendOptions,
  ): Promise<string | null>;
  sendAfter(
    name: string,
    data: object,
    options: PgBoss.SendOptions,
    date: Date,
  ): Promise<string | null>;
  cancel(name: string, id: string): Promise<void>;
}

export interface JobWorkerDeps {
  connectionString?: string;
  db?: DbClient;
  jobsRepo?: JobsRepo;
  bossClient?: BossClient;
  templatesService: Pick<TemplatesService, "getByDivisionRole">;
  adapterRegistry: AdapterRegistry;
  onExecuteOffboard?: (
    organizationId: string,
    subjectId: string,
  ) => Promise<void>;
  onOffboardSlaCheck?: () => Promise<void>;
}

export interface JobWorker extends JobScheduler {
  start(): Promise<void>;
  stop(): Promise<void>;
  isReady(): Promise<boolean>;
}
