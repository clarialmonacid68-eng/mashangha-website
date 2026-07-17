import Link from "next/link";

import { Button } from "@/components/ui/button";

export type AdminUsersConsoleQuery = {
  developerStatus?: string;
  error?: string;
  keyword?: string;
  role?: string;
  suspended?: string;
  updated?: string;
  userId?: string;
};

export type AdminUsersConsoleRow = {
  created_at?: string | null;
  developer_profiles?: Array<{
    headline?: string | null;
    review_status?: string | null;
  }> | null;
  display_name?: string | null;
  id: string;
  is_suspended?: boolean | null;
  updated_at?: string | null;
  user_roles?: Array<{ role?: string | null }> | null;
};

type AdminUsersConsoleProps = {
  query: AdminUsersConsoleQuery;
  suspensionAction: (formData: FormData) => void | Promise<void>;
  users: AdminUsersConsoleRow[];
};

const developerStatusLabels: Record<string, string> = {
  approved: "已通过",
  draft: "草稿",
  pending: "待审核",
  rejected: "已拒绝",
};

function roleText(user: AdminUsersConsoleRow) {
  const roles = user.user_roles?.map((role) => role.role).filter(Boolean) ?? [];
  return roles.length ? roles.join(" / ") : "无角色";
}

function developerStatusText(user: AdminUsersConsoleRow) {
  const status = user.developer_profiles?.[0]?.review_status ?? "none";
  return developerStatusLabels[status] ?? "未申请";
}

function shortId(id: string) {
  return id.length > 14 ? `${id.slice(0, 8)}...${id.slice(-6)}` : id;
}

function statusClassName(isSuspended?: boolean | null) {
  return `status-badge ${isSuspended ? "status-badge-disputed" : "status-badge-completed"}`;
}

export function AdminUsersConsole({
  query,
  suspensionAction,
  users,
}: AdminUsersConsoleProps) {
  return (
    <main className="workspace-page application-shell-admin admin-console">
      <header className="admin-console-header">
        <div>
          <p className="eyebrow">运营后台</p>
          <h1>用户管理</h1>
          <p className="auth-intro">集中查看用户角色、开发者状态与治理状态。</p>
        </div>
        <div className="admin-console-summary">
          <span>{users.length}</span>
          <small>当前结果</small>
        </div>
      </header>

      {query.error ? <p className="auth-message">请填写操作原因。</p> : null}
      {query.updated ? (
        <p className="auth-message">已更新用户状态：{query.updated}</p>
      ) : null}

      <form action="/admin/users" className="admin-filter-bar" method="get">
        <label htmlFor="admin-user-id">
          <span>用户 ID</span>
          <input
            defaultValue={query.userId ?? ""}
            id="admin-user-id"
            name="userId"
          />
        </label>
        <label htmlFor="admin-user-keyword">
          <span>昵称关键词</span>
          <input
            defaultValue={query.keyword ?? ""}
            id="admin-user-keyword"
            name="keyword"
          />
        </label>
        <label htmlFor="admin-user-role">
          <span>角色</span>
          <select defaultValue={query.role ?? ""} id="admin-user-role" name="role">
            <option value="">全部角色</option>
            <option value="customer">客户</option>
            <option value="developer">开发者</option>
            <option value="admin">管理员</option>
          </select>
        </label>
        <label htmlFor="admin-user-suspended">
          <span>封禁状态</span>
          <select
            defaultValue={query.suspended ?? ""}
            id="admin-user-suspended"
            name="suspended"
          >
            <option value="">全部状态</option>
            <option value="false">正常</option>
            <option value="true">已封禁</option>
          </select>
        </label>
        <label htmlFor="admin-user-developer-status">
          <span>开发者状态</span>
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
        </label>
        <div className="admin-filter-actions">
          <Button type="submit">筛选</Button>
          <Button href="/admin/users" variant="secondary">
            重置
          </Button>
        </div>
      </form>

      <section className="admin-table-panel">
        {users.length ? (
          <div className="admin-table-scroll">
            <table aria-label="用户列表" className="admin-table">
              <thead>
                <tr>
                  <th scope="col">用户</th>
                  <th scope="col">角色</th>
                  <th scope="col">开发者状态</th>
                  <th scope="col">封禁状态</th>
                  <th scope="col">最近更新</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => {
                  const isSuspended = Boolean(user.is_suspended);
                  return (
                    <tr key={user.id}>
                      <td>
                        <strong>{user.display_name ?? "未命名用户"}</strong>
                        <span>{shortId(user.id)}</span>
                      </td>
                      <td>{roleText(user)}</td>
                      <td>{developerStatusText(user)}</td>
                      <td>
                        <span className={statusClassName(isSuspended)}>
                          {isSuspended ? "已封禁" : "正常"}
                        </span>
                      </td>
                      <td>{user.updated_at ?? "未记录"}</td>
                      <td>
                        <div className="admin-row-actions">
                          <Button
                            href={`/admin/users/${user.id}`}
                            variant="secondary"
                          >
                            详情
                          </Button>
                          <details className="admin-governance">
                            <summary>{isSuspended ? "解封" : "封禁"}</summary>
                            <form action={suspensionAction}>
                              <input name="userId" type="hidden" value={user.id} />
                              <input
                                name="suspended"
                                type="hidden"
                                value={isSuspended ? "unsuspend" : "suspend"}
                              />
                              <input
                                name="returnTo"
                                type="hidden"
                                value={`/admin/users?userId=${encodeURIComponent(user.id)}`}
                              />
                              <label htmlFor={`user-note-${user.id}`}>
                                操作原因
                              </label>
                              <textarea
                                id={`user-note-${user.id}`}
                                name="note"
                                required
                                rows={2}
                              />
                              <Button
                                type="submit"
                                variant={isSuspended ? "secondary" : "primary"}
                              >
                                确认{isSuspended ? "解封" : "封禁"}
                              </Button>
                            </form>
                          </details>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="admin-empty-state">
            <h2>暂无用户</h2>
            <p>没有匹配当前筛选条件的用户。</p>
            <Link href="/admin/users">返回全部用户</Link>
          </div>
        )}
      </section>
    </main>
  );
}
