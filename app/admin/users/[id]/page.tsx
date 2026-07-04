import Link from "next/link";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { createServiceClient } from "@/lib/auth/server";
import { setUserSuspension } from "@/lib/domain/admin/governance";
import {
  getAdminUserDetail,
  listAdminUserAuditLogs,
  listAdminUserDemands,
  listAdminUserOrders,
} from "@/lib/domain/admin/queries";
import { requireAdmin } from "@/lib/security/audit";

const currency = new Intl.NumberFormat("zh-CN", {
  currency: "CNY",
  maximumFractionDigits: 0,
  style: "currency",
});

type AdminUserDetail = NonNullable<
  Awaited<ReturnType<typeof getAdminUserDetail>>
> & {
  developer_profiles?: Array<{
    headline?: string | null;
    rejection_reason?: string | null;
    review_status?: string | null;
    reviewed_at?: string | null;
    skills?: string[] | null;
  }> | null;
  user_roles?: Array<{ role?: string | null }> | null;
};

type AdminUserDemand = Awaited<ReturnType<typeof listAdminUserDemands>>[number];

type AdminUserOrder = Awaited<ReturnType<typeof listAdminUserOrders>>[number] & {
  demands?: { title?: string | null } | Array<{ title?: string | null }> | null;
};

type AdminUserAuditLog = Awaited<
  ReturnType<typeof listAdminUserAuditLogs>
>[number];

function roleText(user: AdminUserDetail) {
  const roles = user.user_roles?.map((role) => role.role).filter(Boolean) ?? [];
  return roles.length ? roles.join(" / ") : "无角色";
}

function hasAdminRole(user: AdminUserDetail) {
  return user.user_roles?.some((role) => role.role === "admin") ?? false;
}

function developerProfile(user: AdminUserDetail) {
  return user.developer_profiles?.[0] ?? null;
}

function orderDemandTitle(order: AdminUserOrder) {
  if (Array.isArray(order.demands)) {
    return order.demands[0]?.title ?? "关联需求";
  }

  return order.demands?.title ?? "关联需求";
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
    redirect(`${returnTo}?error=missing_note`);
  }

  const service = createServiceClient();
  await setUserSuspension(service, { adminId: admin.id, note, suspended, userId });

  revalidatePath("/admin/users");
  revalidatePath(`/admin/users/${userId}`);
  redirect(`${returnTo}?updated=1`);
}

export default async function AdminUserDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; updated?: string }>;
}) {
  await requireAdmin();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const service = createServiceClient();
  const [user, demands, orders, auditLogs] = await Promise.all([
    getAdminUserDetail(service, id),
    listAdminUserDemands(service, id),
    listAdminUserOrders(service, id),
    listAdminUserAuditLogs(service, id),
  ]);

  if (!user) {
    notFound();
  }

  const detail = user as AdminUserDetail;
  const developer = developerProfile(detail);

  return (
    <main className="workspace-page application-shell-admin">
      <div>
        <p className="eyebrow">运营后台</p>
        <h1>用户详情</h1>
        <p className="auth-intro">
          查看用户资料、角色、开发者状态、全部需求、全部订单和审计记录。
        </p>
      </div>

      {query.error ? <p className="auth-message">请填写操作原因。</p> : null}
      {query.updated ? <p className="auth-message">已更新用户状态。</p> : null}

      <Card className="settings-card">
        <span className="status-badge">
          {detail.is_suspended ? "已封禁" : "正常"}
        </span>
        {hasAdminRole(detail) ? <span className="status-badge">管理员</span> : null}
        <h2>{detail.display_name ?? "未命名用户"}</h2>
        <p>用户 ID：{detail.id}</p>
        <p>角色：{roleText(detail)}</p>
        <p>创建时间：{detail.created_at}</p>
        <p>最近更新：{detail.updated_at}</p>
        <div className="button-row">
          <Button href="/admin/users" variant="secondary">
            返回用户列表
          </Button>
        </div>
        <form action={toggleUserSuspension} className="auth-form">
          <input name="userId" type="hidden" value={detail.id} />
          <input
            name="suspended"
            type="hidden"
            value={detail.is_suspended ? "unsuspend" : "suspend"}
          />
          <input name="returnTo" type="hidden" value={`/admin/users/${detail.id}`} />
          <label htmlFor="detail-user-note">操作原因</label>
          <textarea id="detail-user-note" name="note" required rows={2} />
          <Button
            type="submit"
            variant={detail.is_suspended ? "secondary" : "primary"}
          >
            {detail.is_suspended ? "解封用户" : "封禁用户"}
          </Button>
        </form>
      </Card>

      <Card className="settings-card">
        <h2>开发者资料</h2>
        {developer ? (
          <>
            <p>审核状态：{developer.review_status}</p>
            <p>一句话介绍：{developer.headline ?? "未填写"}</p>
            <p>技能：{developer.skills?.length ? developer.skills.join("、") : "未填写"}</p>
            <p>审核时间：{developer.reviewed_at ?? "未审核"}</p>
            {developer.rejection_reason ? (
              <p>拒绝原因：{developer.rejection_reason}</p>
            ) : null}
          </>
        ) : (
          <p>该用户尚未申请开发者资料。</p>
        )}
      </Card>

      <section className="workspace-list" aria-label="用户需求">
        <Card className="settings-card">
          <h2>全部需求</h2>
          <p>共 {demands.length} 条。</p>
        </Card>
        {(demands as AdminUserDemand[]).map((demand) => (
          <Card className="settings-card" key={demand.id}>
            <span className="status-badge">{demand.status}</span>
            {demand.is_suspended ? (
              <span className="status-badge">已暂停</span>
            ) : null}
            <h3>{demand.title}</h3>
            <p>需求 ID：{demand.id}</p>
            <p>类型：{demand.project_type}</p>
            <p>
              预算：
              {currency.format(demand.budget_min_cents / 100)} -{" "}
              {currency.format(demand.budget_max_cents / 100)}
            </p>
            <p>创建时间：{demand.created_at}</p>
            <p>发布时间：{demand.published_at ?? "未发布"}</p>
            <p>审核备注：{demand.review_notes ?? "无"}</p>
            <Link href={`/admin/demands?demandId=${demand.id}`}>
              打开需求治理
            </Link>
          </Card>
        ))}
      </section>

      <section className="workspace-list" aria-label="用户订单">
        <Card className="settings-card">
          <h2>全部订单</h2>
          <p>共 {orders.length} 条。</p>
        </Card>
        {(orders as AdminUserOrder[]).map((order) => {
          const role = order.customer_id === detail.id ? "客户" : "开发者";
          const counterpart =
            order.customer_id === detail.id ? order.developer_id : order.customer_id;

          return (
            <Card className="settings-card" key={order.id}>
              <span className="status-badge">{order.status}</span>
              {order.is_frozen ? <span className="status-badge">已冻结</span> : null}
              <h3>{orderDemandTitle(order)}</h3>
              <p>订单 ID：{order.id}</p>
              <p>用户角色：{role}</p>
              <p>对方用户：{counterpart}</p>
              <p>金额：{currency.format(order.amount_cents / 100)}</p>
              <p>支付时间：{order.paid_at ?? "未支付"}</p>
              <p>创建时间：{order.created_at}</p>
              <Link href={`/admin/orders?orderId=${order.id}`}>
                打开订单治理
              </Link>
            </Card>
          );
        })}
      </section>

      <section className="workspace-list" aria-label="用户审计">
        <Card className="settings-card">
          <h2>相关审计</h2>
          <p>最近 {auditLogs.length} 条。</p>
        </Card>
        {(auditLogs as AdminUserAuditLog[]).map((log) => (
          <Card className="settings-card" key={log.id}>
            <span className="status-badge">{log.action}</span>
            <h3>{log.entity_type}</h3>
            <p>实体：{log.entity_id}</p>
            <p>操作人：{log.actor_id ?? "系统"}</p>
            <p>时间：{log.created_at}</p>
            <pre>{JSON.stringify(log.metadata, null, 2)}</pre>
          </Card>
        ))}
      </section>
    </main>
  );
}
