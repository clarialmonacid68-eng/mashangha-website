import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChangePasswordForm } from "@/components/auth/change-password-form";
import { requireRequestActor } from "@/lib/auth/actor";
import {
  canAccessWorkspace,
  getUsableWorkspaceRoles,
  resolveWorkspaceRole,
  type WorkspaceRole,
} from "@/lib/auth/guards";

type DeveloperReviewStatus = "draft" | "pending" | "approved" | "rejected";

const developerStatusCopy = {
  approved: {
    label: "已通过认证",
    message: "你现在可以切换开发者工作台，参与报价、交付和商品上架。",
  },
  draft: {
    label: "资料待提交",
    message: "请先提交开发者认证资料。审核通过后才可切换开发者工作台。",
  },
  pending: {
    label: "审核中",
    message: "平台正在审核你的开发者资料。审核通过后才可切换开发者工作台。",
  },
  rejected: {
    label: "未通过",
    message: "开发者认证未通过，请修改资料后重新提交。审核通过前不能报价。",
  },
} satisfies Record<
  DeveloperReviewStatus,
  { label: string; message: string }
>;

async function switchRole(formData: FormData) {
  "use server";

  const requestedRole = formData.get("role");
  const actor = await requireRequestActor();
  const usableRoles = getUsableWorkspaceRoles(
    actor.roles,
    actor.developerReviewStatus,
  );

  if (!canAccessWorkspace(usableRoles, requestedRole)) {
    redirect("/workspace/settings?error=role_not_allowed");
  }

  await setWorkspaceRoleCookie(requestedRole);
  redirect("/workspace/settings");
}

async function setWorkspaceRoleCookie(role: WorkspaceRole) {
  const cookieStore = await cookies();
  cookieStore.set("workspace-role", role, {
    httpOnly: true,
    maxAge: 60 * 60 * 24 * 30,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });
}

export default async function WorkspaceSettingsPage() {
  const actor = await requireRequestActor();
  const cookieStore = await cookies();
  const usableRoles = getUsableWorkspaceRoles(
    actor.roles,
    actor.developerReviewStatus,
  );
  const currentRole = resolveWorkspaceRole(
    usableRoles,
    cookieStore.get("workspace-role")?.value,
  );

  if (!currentRole) {
    redirect("/login");
  }

  return (
    <SettingsContent
      accountId={actor.id}
      currentRole={currentRole}
      developerReviewStatus={actor.developerReviewStatus}
      email={actor.email}
      roles={actor.roles}
      usableRoles={usableRoles}
    />
  );
}

function SettingsContent({
  accountId,
  currentRole,
  developerReviewStatus,
  email,
  roles,
  usableRoles,
}: {
  accountId: string;
  currentRole: WorkspaceRole;
  developerReviewStatus: DeveloperReviewStatus | null;
  email: string | null;
  roles: readonly string[];
  usableRoles: readonly WorkspaceRole[];
}) {
  const canUseDeveloperWorkspace = usableRoles.includes("developer");
  const hasDeveloperRole = roles.includes("developer");
  const developerStatus =
    developerReviewStatus && developerReviewStatus in developerStatusCopy
      ? developerStatusCopy[developerReviewStatus as DeveloperReviewStatus]
      : null;

  return (
    <div className="workspace-page">
      <div>
        <p className="eyebrow">账号设置</p>
        <h1>工作台身份</h1>
        <p className="auth-intro">
          切换只改变当前工作台视角，不会创建第二个账号。
        </p>
      </div>

      <Card className="settings-card">
        <p className="application-label">当前工作台</p>
        <div className="identity-status">
          <div>
            <strong>
              {currentRole === "developer" ? "开发者工作台" : "客户工作台"}
              已启用
            </strong>
            <p className="auth-message">
              {currentRole === "developer"
                ? "你正在以开发者身份查看报价、交付和商品相关功能。"
                : "你正在以客户身份发布需求、查看订单和管理购买记录。"}
            </p>
          </div>
          <span className="status-pill">当前身份</span>
        </div>
        <div className="role-options">
          {(["customer", "developer"] as WorkspaceRole[]).map((role) => {
            const enabled = usableRoles.includes(role);
            if (role === "developer" && !enabled) {
              return null;
            }
            return (
              <form action={switchRole} key={role}>
                <input name="role" type="hidden" value={role} />
                <Button
                  disabled={!enabled || currentRole === role}
                  type="submit"
                  variant={currentRole === role ? "secondary" : "primary"}
                >
                  {currentRole === role
                    ? role === "customer"
                      ? "当前：客户工作台"
                      : "当前：开发者工作台"
                    : role === "customer"
                      ? "切换为客户工作台"
                      : "切换为开发者工作台"}
                </Button>
              </form>
            );
          })}
        </div>
      </Card>

      <Card className="settings-card">
        <p className="application-label">开发者认证状态</p>
        {!hasDeveloperRole ? (
          <>
            <p className="auth-message">
              当前账号尚未开通开发者认证。认证通过后才会出现开发者工作台切换入口。
            </p>
            <Button href="/workspace/developer/apply" variant="secondary">
              申请开发者认证
            </Button>
          </>
        ) : developerStatus ? (
          <div className="identity-status">
            <div>
              <strong>{developerStatus.label}</strong>
              <p className="auth-message">{developerStatus.message}</p>
            </div>
            <Button
              href="/workspace/developer/profile"
              variant={canUseDeveloperWorkspace ? "primary" : "secondary"}
            >
              查看认证资料
            </Button>
          </div>
        ) : null}
      </Card>

      <Card className="settings-card">
        <p className="application-label">账号标识</p>
        <code className="account-id" data-testid="account-id">
          {accountId}
        </code>
        <p className="auth-message">绑定邮箱：{email ?? "未提供"}</p>
      </Card>

      <Card className="settings-card">
        <p className="application-label">登录安全</p>
        <p className="auth-message">
          修改后将退出所有设备，并需要使用新密码重新登录。
        </p>
        <ChangePasswordForm />
      </Card>
    </div>
  );
}
