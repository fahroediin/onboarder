import { and, eq, ne } from "drizzle-orm";
import { accessSubjects, auditLogs } from "../../db/schema.ts";
import { NotFoundError, StateTransitionError } from "../../shared/errors.ts";
import type { ActorContext } from "../../shared/types.ts";
import type { TxExecutor } from "./onboarding.repo.helpers.ts";
import type { AccessSubjectRecord } from "./onboarding.repo.types.ts";
import type { SubjectProfilePatch } from "./onboarding.schemas.ts";

/**
 * Updates editable subject contact/account identifiers inside a transaction, rejecting OFFBOARDED subjects.
 */
export async function updateSubjectProfileInTx(
  tx: TxExecutor,
  organizationId: string,
  subjectId: string,
  patch: SubjectProfilePatch,
  actor: ActorContext,
): Promise<AccessSubjectRecord> {
  const [existing] = await tx
    .select()
    .from(accessSubjects)
    .where(
      and(
        eq(accessSubjects.organizationId, organizationId),
        eq(accessSubjects.id, subjectId),
      ),
    )
    .limit(1);
  if (!existing) {
    throw new NotFoundError("Onboarding subject not found");
  }
  if (existing.status === "OFFBOARDED") {
    throw new StateTransitionError(
      "Cannot update profile of an OFFBOARDED subject",
    );
  }

  const now = new Date();
  const updatedFields: string[] = [];
  const updateSet: Partial<typeof accessSubjects.$inferInsert> = {
    updatedAt: now,
  };
  if (patch.googleAccountEmail !== undefined) {
    updateSet.googleAccountEmail = patch.googleAccountEmail;
    updatedFields.push("googleAccountEmail");
  }
  if (patch.githubUsername !== undefined) {
    updateSet.githubUsername = patch.githubUsername;
    updatedFields.push("githubUsername");
  }
  if (patch.personalEmail !== undefined) {
    updateSet.personalEmail = patch.personalEmail;
    updatedFields.push("personalEmail");
  }

  const [updated] = await tx
    .update(accessSubjects)
    .set(updateSet)
    .where(
      and(
        eq(accessSubjects.organizationId, organizationId),
        eq(accessSubjects.id, subjectId),
        ne(accessSubjects.status, "OFFBOARDED"),
      ),
    )
    .returning();
  if (!updated) {
    throw new StateTransitionError(
      "Subject status changed concurrently; profile update aborted",
    );
  }

  await tx.insert(auditLogs).values({
    organizationId,
    actorType: actor.actorType,
    actorId: actor.actorId,
    action: "onboarding.subject_updated",
    entityType: "ACCESS_SUBJECT",
    entityId: updated.id,
    metadata: { updatedFields },
  });

  return updated;
}
