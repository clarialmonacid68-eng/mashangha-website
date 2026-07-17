import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { AdminUsersConsole } from "@/components/admin/admin-users-console";
import { createServiceClient } from "@/lib/auth/server";
import { setUserSuspension } from "@/lib/domain/admin/governance";
import {
  type AdminUserFilters,
  listAdminUsers,
} from "@/lib/domain/admin/queries";
import { requireAdmin } from "@/lib/security/audit";

type AdminUserSearchParams = {
  developerStatus?: string;
  error?: string;
  keyword?: string;
  role?: string;
  suspended?: string;
  updated?: string;
  userId?: string;
};

type AdminUserRow = Awaited<ReturnType<typeof listAdminUsers>>[number] & {
  developer_profiles?: Array<{
    headline?: string | null;
    review_status?: string | null;
  }> | null;
  user_roles?: Array<{ role?: string | null }> | null;
};

function parseFilters(query: AdminUserSearchParams): AdminUserFilters {
  return {
    developerStatus:
      query.developerStatus &&
      ["draft", "pending", "approved", "rejected"].includes(
        query.developerStatus,
      )
        ? (query.developerStatus as AdminUserFilters["developerStatus"])
        : undefined,
    keyword: query.keyword,
    role:
      query.role && ["customer", "developer", "admin"].includes(query.role)
        ? (query.role as AdminUserFilters["role"])
        : undefined,
    suspended:
      query.suspended === "true"
        ? true
        : query.suspended === "false"
          ? false
          : undefined,
    userId: query.userId,
  };
}

function safeReturnTo(value: FormDataEntryValue | null) {
  const path = String(value ?? "/admin/users");
  return path.startsWith("/admin/users") && !path.startsWith("//")
    ? path
    : "/admin/users";
}

async function toggleUserSuspension(formData: FormData) {
  "use server";

  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "").trim();
  const note = String(formData.get("note") ?? "").trim();
  const suspended = String(formData.get("suspended") ?? "") === "suspend";
  const returnTo = safeReturnTo(formData.get("returnTo"));

  if (!userId || !note) {
    redirect(`${returnTo}${returnTo.includes("?") ? "&" : "?"}error=missing_note`);
  }

  const service = createServiceClient();
  await setUserSuspension(service, { adminId: admin.id, note, suspended, userId });

  revalidatePath("/admin/users");
  revalidatePath(`/admin/users/${userId}`);
  redirect(`${returnTo}${returnTo.includes("?") ? "&" : "?"}updated=${userId}`);
}

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<AdminUserSearchParams>;
}) {
  await requireAdmin();
  const query = await searchParams;
  const users = (await listAdminUsers(
    createServiceClient(),
    parseFilters(query),
  )) as AdminUserRow[];

  return (
    <AdminUsersConsole
      query={query}
      suspensionAction={toggleUserSuspension}
      users={users}
    />
  );
}
