import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { WorkspaceShell } from "@/components/workspace/workspace-shell";
import { requireRequestActor } from "@/lib/auth/actor";
import {
  getUsableWorkspaceRoles,
  resolveWorkspaceRole,
} from "@/lib/auth/guards";

export default async function WorkspaceLayout({
  children,
}: {
  children: ReactNode;
}) {
  const actor = await requireRequestActor();
  const cookieStore = await cookies();
  const usableRoles = getUsableWorkspaceRoles(
    actor.roles,
    actor.developerReviewStatus,
  );
  const role = resolveWorkspaceRole(
    usableRoles,
    cookieStore.get("workspace-role")?.value,
  );

  if (!role) {
    redirect("/login");
  }

  return (
    <WorkspaceShell
      canAccessAdmin={actor.roles.includes("admin")}
      role={role}
    >
      {children}
    </WorkspaceShell>
  );
}
