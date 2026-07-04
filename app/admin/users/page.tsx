import Link from "next/link";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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

function roleText(user: AdminUserRow) {
  const roles = user.user_roles?.map((role) => role.role).filter(Boolean) ?? [];
  return roles.length ? roles.join(" / ") : "无角色";
}

function developerStatusText(user: AdminUserRow) {
  return user.developer_profiles?.[0]?.review_status ?? "未申请";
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
    <main className="workspace-page application-shell-admin">
      <div>
        <p className="eyebrow">运营后台</p>
        <h1>用户管理</h1>
        <p className="auth-intro">
          以用户为中心查看角色、封禁状态和开发者审核状态。封禁只阻止后续动作，不修改历史订单或支付记录。
        </p>
      </div>

      {query.error ? <p className="auth-message">请填写操作原因。</p> : null}
      {query.updated ? (
        <p className="auth-message">已更新用户状态：{query.updated}</p>
      ) : null}

      <Card className="settings-card">
        <h2>筛选用户</h2>
        <form action="/admin/users" className="auth-form" method="get">
          <label htmlFor="admin-user-id">用户 ID</label>
          <input
            defaultValue={query.userId ?? ""}
            id="admin-user-id"
            name="userId"
          />

          <label htmlFor="admin-user-keyword">昵称关键词</label>
          <input
            defaultValue={query.keyword ?? ""}
            id="admin-user-keyword"
            name="keyword"
          />

          <label htmlFor="admin-user-role">角色</label>
          <select defaultValue={query.role ?? ""} id="admin-user-role" name="role">
            <option value="">全部角色</option>
            <option value="customer">客户</option>
            <option value="developer">开发者</option>
            <option value="admin">管理员</option>
          </select>

          <label htmlFor="admin-user-suspended">封禁状态</label>
          <select
            defaultValue={query.suspended ?? ""}
            id="admin-user-suspended"
            name="suspended"
          >
            <option value="">全部状态</option>
            <option value="false">正常</option>
            <option value="true">已封禁</option>
          </select>

          <label htmlFor="admin-user-developer-status">开发者状态</label>
          <select
            defaultValue={query.developerStatus ?? ""}
            id="admin-user-developer-status"
            name="developerStatus"
          >
            <option value="">全部状态</option>
            <option value="draft">草稿</option>
            <option value="pending">待审核</option>
            <option value="approved">已通过</option>
            <option value="rejected">已拒绝</option>
          </select>

          <div className="button-row">
            <Button type="submit">筛选</Button>
            <Button href="/admin/users" variant="secondary">
              重置
            </Button>
          </div>
        </form>
      </Card>

      <div className="workspace-list">
        {users.length ? (
          users.map((user) => (
            <Card className="settings-card" key={user.id}>
              <span className="status-badge">
                {user.is_suspended ? "已封禁" : "正常"}
              </span>
              <h2>{user.display_name ?? "未命名用户"}</h2>
              <p>用户 ID：{user.id}</p>
              <p>角色：{roleText(user)}</p>
              <p>开发者状态：{developerStatusText(user)}</p>
              <p>最近更新：{user.updated_at}</p>
              <div className="button-row">
                <Button href={`/admin/users/${user.id}`} variant="secondary">
                  查看详情
                </Button>
              </div>
              <form action={toggleUserSuspension} className="auth-form">
                <input name="userId" type="hidden" value={user.id} />
                <input
                  name="suspended"
                  type="hidden"
                  value={user.is_suspended ? "unsuspend" : "suspend"}
                />
                <input
                  name="returnTo"
                  type="hidden"
                  value={`/admin/users?userId=${encodeURIComponent(user.id)}`}
                />
                <label htmlFor={`user-note-${user.id}`}>操作原因</label>
                <textarea
                  id={`user-note-${user.id}`}
                  name="note"
                  required
                  rows={2}
                />
                <Button
                  type="submit"
                  variant={user.is_suspended ? "secondary" : "primary"}
                >
                  {user.is_suspended ? "解封用户" : "封禁用户"}
                </Button>
              </form>
            </Card>
          ))
        ) : (
          <Card className="settings-card">
            <h2>暂无用户</h2>
            <p>没有匹配当前筛选条件的用户。</p>
            <Link href="/admin/users">返回全部用户</Link>
          </Card>
        )}
      </div>
    </main>
  );
}
