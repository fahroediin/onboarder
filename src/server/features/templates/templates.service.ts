import { z } from "zod";
import { NotFoundError, ValidationError } from "../../shared/errors.ts";
import { PROVIDER_CODES } from "../../shared/types.ts";
import { httpUrlSchema } from "../../shared/validation.ts";
import type { RoleTemplateRecord, TemplatesRepo } from "./templates.repo.ts";

const driveFolderSchema = z.object({
  folderId: z.string().trim().min(1, "Folder ID is required"),
  label: z.string().trim().min(1, "Folder label is required"),
  category: z.enum(["WORK", "SOP"]),
  permissionRole: z.enum(["reader", "writer"]),
});

const pmTargetSchema = z.object({
  workspace: z.string().trim().min(1, "Workspace is required"),
  project: z.string().trim().min(1, "Project is required"),
  board: z.string().trim().min(1).optional(),
});

const sopLinkSchema = z.object({
  title: z.string().trim().min(1, "SOP title is required"),
  url: httpUrlSchema("SOP link URL must use http or https"),
  kind: z.enum(["DRIVE", "PPT", "DOCS", "OTHER"]),
});

export const upsertTemplateSchema = z.object({
  division: z
    .string()
    .trim()
    .min(1, "Division is required")
    .max(64)
    .transform((val) => val.toUpperCase()),
  roleCode: z
    .string()
    .trim()
    .min(1, "Role code is required")
    .max(64)
    .transform((val) => val.toUpperCase()),
  displayName: z.string().trim().min(1, "Display name is required").max(120),
  requiredAccounts: z
    .array(z.enum(PROVIDER_CODES))
    .default([])
    .transform((items) => [...new Set(items)]),
  githubTeams: z
    .array(z.string().trim().min(1, "GitHub team name cannot be blank"))
    .default([])
    .transform((items) => [...new Set(items)]),
  driveFolders: z.array(driveFolderSchema).default([]),
  pmTargets: z.array(pmTargetSchema).default([]),
  sopLinks: z.array(sopLinkSchema).default([]),
  emailTemplateBody: z.string().default(""),
});

export type UpsertTemplateInput = z.input<typeof upsertTemplateSchema>;

const uuidSchema = z.string().uuid("Template ID must be a valid UUID");

/**
 * Manages division/role SOP and provisioning template bundles scoped by organization.
 */
export class TemplatesService {
  private readonly repo: TemplatesRepo;

  constructor(repo: TemplatesRepo) {
    this.repo = repo;
  }

  async listTemplates(orgId: string): Promise<RoleTemplateRecord[]> {
    return this.repo.listByOrg(orgId);
  }

  async getByDivisionRole(
    orgId: string,
    division: string,
    roleCode: string,
  ): Promise<RoleTemplateRecord | null> {
    const normalizedDivision = division.trim().toUpperCase();
    const normalizedRoleCode = roleCode.trim().toUpperCase();
    if (!normalizedDivision || !normalizedRoleCode) {
      throw new ValidationError("Division and roleCode are required");
    }
    return this.repo.findByDivisionRole(
      orgId,
      normalizedDivision,
      normalizedRoleCode,
    );
  }

  async upsertTemplate(
    orgId: string,
    input: unknown,
  ): Promise<RoleTemplateRecord> {
    const parsed = upsertTemplateSchema.safeParse(input);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid role template payload",
        parsed.error.flatten(),
      );
    }
    return this.repo.upsert({
      organizationId: orgId,
      ...parsed.data,
    });
  }

  async deleteTemplate(orgId: string, id: string): Promise<void> {
    const parsedId = uuidSchema.safeParse(id);
    if (!parsedId.success) {
      throw new ValidationError(
        "Invalid template ID",
        parsedId.error.flatten(),
      );
    }
    const deleted = await this.repo.deleteById(orgId, parsedId.data);
    if (!deleted) {
      throw new NotFoundError("Role template not found");
    }
  }
}
