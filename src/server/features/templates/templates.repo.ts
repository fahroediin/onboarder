import { and, asc, eq } from "drizzle-orm";
import type { DbClient } from "../../db/client.ts";
import { roleTemplates } from "../../db/schema.ts";
import type {
  DriveFolderConfig,
  PmTargetConfig,
  ProviderCode,
  SopLinkConfig,
} from "../../shared/types.ts";

export type RoleTemplateRecord = typeof roleTemplates.$inferSelect;

export interface UpsertRoleTemplateInput {
  organizationId: string;
  division: string;
  roleCode: string;
  displayName: string;
  requiredAccounts: ProviderCode[];
  githubTeams: string[];
  driveFolders: DriveFolderConfig[];
  pmTargets: PmTargetConfig[];
  sopLinks: SopLinkConfig[];
  emailTemplateBody: string;
}

export interface TemplatesRepo {
  listByOrg(organizationId: string): Promise<RoleTemplateRecord[]>;
  findByDivisionRole(
    organizationId: string,
    division: string,
    roleCode: string,
  ): Promise<RoleTemplateRecord | null>;
  findById(
    organizationId: string,
    id: string,
  ): Promise<RoleTemplateRecord | null>;
  upsert(input: UpsertRoleTemplateInput): Promise<RoleTemplateRecord>;
  deleteById(organizationId: string, id: string): Promise<boolean>;
}

/**
 * Creates a Drizzle-backed repository for division/role SOP and provisioning templates.
 */
export function createDrizzleTemplatesRepo(db: DbClient): TemplatesRepo {
  return {
    async listByOrg(organizationId: string): Promise<RoleTemplateRecord[]> {
      return db
        .select()
        .from(roleTemplates)
        .where(eq(roleTemplates.organizationId, organizationId))
        .orderBy(asc(roleTemplates.division), asc(roleTemplates.roleCode));
    },

    async findByDivisionRole(
      organizationId: string,
      division: string,
      roleCode: string,
    ): Promise<RoleTemplateRecord | null> {
      const [row] = await db
        .select()
        .from(roleTemplates)
        .where(
          and(
            eq(roleTemplates.organizationId, organizationId),
            eq(roleTemplates.division, division),
            eq(roleTemplates.roleCode, roleCode),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async findById(
      organizationId: string,
      id: string,
    ): Promise<RoleTemplateRecord | null> {
      const [row] = await db
        .select()
        .from(roleTemplates)
        .where(
          and(
            eq(roleTemplates.organizationId, organizationId),
            eq(roleTemplates.id, id),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async upsert(input: UpsertRoleTemplateInput): Promise<RoleTemplateRecord> {
      const [row] = await db
        .insert(roleTemplates)
        .values(input)
        .onConflictDoUpdate({
          target: [
            roleTemplates.organizationId,
            roleTemplates.division,
            roleTemplates.roleCode,
          ],
          set: {
            displayName: input.displayName,
            requiredAccounts: input.requiredAccounts,
            githubTeams: input.githubTeams,
            driveFolders: input.driveFolders,
            pmTargets: input.pmTargets,
            sopLinks: input.sopLinks,
            emailTemplateBody: input.emailTemplateBody,
            updatedAt: new Date(),
          },
        })
        .returning();
      if (!row) {
        throw new Error("Failed to upsert role template");
      }
      return row;
    },

    async deleteById(organizationId: string, id: string): Promise<boolean> {
      const deleted = await db
        .delete(roleTemplates)
        .where(
          and(
            eq(roleTemplates.organizationId, organizationId),
            eq(roleTemplates.id, id),
          ),
        )
        .returning({ id: roleTemplates.id });
      return deleted.length > 0;
    },
  };
}
