import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { WorkspaceShell } from "@/components/workspace/workspace-shell";
import {
  getUsableWorkspaceRoles,
  resolveWorkspaceRole,
} from "@/lib/auth/guards";
import { createClient } from "@/lib/auth/server";
import { getCurrentDomesticUser } from "@/lib/auth/session";
import {
  getDeveloperReviewStatus,
  listCurrentUserRoles,
} from "@/lib/domain/settings/queries";

export default async function WorkspaceLayout({
  children,
}: {
  children: ReactNode;
}) {
  const domesticUser = await getCurrentDomesticUser();
  const cookieStore = await cookies();

  if (domesticUser) {
    const usableRoles = getUsableWorkspaceRoles(
      domesticUser.roles,
      domesticUser.developerReviewStatus,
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
        canAccessAdmin={domesticUser.roles.includes("admin")}
        role={role}
      >
        {children}
      </WorkspaceShell>
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const roles = await listCurrentUserRoles(supabase, user.id);
  const developerProfile = await getDeveloperReviewStatus(supabase, user.id);
  const usableRoles = getUsableWorkspaceRoles(
    roles,
    developerProfile?.review_status,
  );

  const role = resolveWorkspaceRole(
    usableRoles,
    cookieStore.get("workspace-role")?.value,
  );

  if (!role) {
    redirect("/login");
  }

  return (
    <WorkspaceShell canAccessAdmin={roles.includes("admin")} role={role}>
      {children}
    </WorkspaceShell>
  );
}
