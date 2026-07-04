"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import { createClient } from "@/lib/auth/client";

type WorkspaceRole = "customer" | "developer";

const roleConfig = {
  customer: {
    label: "客户工作台",
    links: [
      { href: "/workspace/customer/demands", label: "我的需求" },
      { href: "/workspace/customer/demands/new", label: "发布需求" },
      { href: "/workspace/orders", label: "我的订单" },
      { href: "/workspace/purchases", label: "我的购买" },
      { href: "/workspace/notifications", label: "通知" },
      { href: "/workspace/settings", label: "账号设置" },
    ],
  },
  developer: {
    label: "开发者工作台",
    links: [
      { href: "/workspace/developer/profile", label: "认证资料" },
      { href: "/workspace/developer/demands", label: "可报价需求" },
      { href: "/workspace/developer/quotes", label: "我的报价" },
      { href: "/workspace/developer/products", label: "我的产品" },
      { href: "/workspace/orders", label: "履约订单" },
      { href: "/workspace/notifications", label: "通知" },
      { href: "/workspace/settings", label: "账号设置" },
    ],
  },
} satisfies Record<
  WorkspaceRole,
  { label: string; links: { href: string; label: string }[] }
>;

export function WorkspaceShell({
  canAccessAdmin = false,
  children,
  role,
}: {
  canAccessAdmin?: boolean;
  children: ReactNode;
  role: WorkspaceRole;
}) {
  const config = roleConfig[role];

  async function handleSignOut() {
    await createClient().auth.signOut();
    window.location.assign("/login");
  }

  return (
    <div className="application-shell">
      <aside className="application-sidebar">
        <Link className="brand application-brand" href="/">
          <span className="brand-mark">码</span>
          <span>码上好</span>
        </Link>
        <p className="application-label">{config.label}</p>
        <nav aria-label={config.label}>
          {config.links.map((link) => (
            <Link href={link.href} key={link.href}>
              {link.label}
            </Link>
          ))}
        </nav>
        {canAccessAdmin ? (
          <section aria-label="管理入口" className="application-admin-entry">
            <span>管理员可见</span>
            <Link href="/admin/users">进入后台</Link>
          </section>
        ) : null}
        <button
          className="application-sign-out"
          onClick={handleSignOut}
          type="button"
        >
          退出登录
        </button>
      </aside>
      <main className="application-content">{children}</main>
    </div>
  );
}
