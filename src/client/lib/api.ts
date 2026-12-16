import { z } from "zod";
import { adminAndOperationsApi } from "./api-admin.ts";
import { ApiClientError, requestJson } from "./api-core.ts";
import {
  accessLedgerEntrySchema,
  accessSubjectSchema,
  publicUserSchema,
  subjectDetailSchema,
} from "./api-schemas.ts";
import type {
  AccessLedgerEntryRecord,
  AccessSubjectRecord,
  PublicUser,
  SubjectDetailResponse,
  TriggerOnboardingPayload,
} from "./types.ts";

export { ApiClientError };

const okStatusSchema = z.object({ status: z.string() });
const authMeSchema = z.object({
  user: publicUserSchema,
  organizationId: z.string(),
});
const loginSchema = z.object({ user: publicUserSchema });
const listSubjectsSchema = z.object({ items: z.array(accessSubjectSchema) });
const triggerOnboardingResSchema = z.object({
  subject: accessSubjectSchema,
  ledgerEntries: z.array(accessLedgerEntrySchema),
});
const advanceStageTwoResSchema = z.object({
  subject: accessSubjectSchema,
  ledgerEntries: z.array(accessLedgerEntrySchema),
  advanced: z.boolean(),
});
const taskResultSchema = z.object({
  entry: accessLedgerEntrySchema,
  subject: accessSubjectSchema,
});
const updateSubjectResSchema = z.object({
  subject: accessSubjectSchema,
});

export const api = {
  ...adminAndOperationsApi,

  login(email: string, password: string): Promise<{ user: PublicUser }> {
    return requestJson("/api/auth/login", loginSchema, {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  },

  logout(): Promise<{ status: string }> {
    return requestJson("/api/auth/logout", okStatusSchema, {
      method: "POST",
    });
  },

  getMe(): Promise<{ user: PublicUser; organizationId: string }> {
    return requestJson("/api/auth/me", authMeSchema);
  },

  listSubjects(params?: { status?: string; search?: string }): Promise<
    AccessSubjectRecord[]
  > {
    const query = new URLSearchParams();
    if (params?.status) query.set("status", params.status);
    if (params?.search) query.set("search", params.search);
    const qs = query.toString();
    return requestJson(
      qs ? `/api/onboarding?${qs}` : "/api/onboarding",
      listSubjectsSchema,
    ).then((r) => r.items);
  },

  getSubjectDetail(id: string): Promise<SubjectDetailResponse> {
    return requestJson(`/api/onboarding/${id}`, subjectDetailSchema);
  },

  triggerOnboarding(payload: TriggerOnboardingPayload): Promise<{
    subject: AccessSubjectRecord;
    ledgerEntries: AccessLedgerEntryRecord[];
  }> {
    return requestJson("/api/onboarding", triggerOnboardingResSchema, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  advanceStageTwo(subjectId: string, companyEmail: string): Promise<{
    subject: AccessSubjectRecord;
    ledgerEntries: AccessLedgerEntryRecord[];
    advanced: boolean;
  }> {
    return requestJson(
      `/api/onboarding/${subjectId}/advance-stage-2`,
      advanceStageTwoResSchema,
      {
        method: "POST",
        body: JSON.stringify({ companyEmail }),
      },
    );
  },

  retryLedgerEntry(entryId: string): Promise<{
    entry: AccessLedgerEntryRecord;
    subject: AccessSubjectRecord;
  }> {
    return requestJson(
      `/api/onboarding/entries/${entryId}/retry`,
      taskResultSchema,
      { method: "POST" },
    );
  },

  updateOnboardingSubject(
    subjectId: string,
    patch: {
      googleAccountEmail?: string | null;
      githubUsername?: string | null;
      personalEmail?: string | null;
    },
  ): Promise<{ subject: AccessSubjectRecord }> {
    return requestJson(`/api/onboarding/${subjectId}`, updateSubjectResSchema, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },
};
