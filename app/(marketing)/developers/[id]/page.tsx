import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { Card } from "@/components/ui/card";
import { getPublicDeveloperDetail } from "@/lib/domain/developers/service";
import { createClient } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;

  return {
    title: "开发者资料 | 码上好",
    description: "查看经过平台审核的开发者公开资料与技能方向。",
    alternates: { canonical: `/developers/${id}` },
  };
}

export default async function DeveloperDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const developer = await getPublicDeveloperDetail(supabase, id);

  if (!developer) {
    notFound();
  }

  const title =
    developer.display_name || developer.headline || "AI 开发服务者";
  const shouldShowHeadline =
    developer.headline && developer.headline !== developer.display_name;
  const hasPortfolio =
    developer.portfolio_title ||
    developer.portfolio_description ||
    developer.portfolio_url ||
    developer.portfolio_image_url;

  return (
    <main className="marketing-page">
      <Card className="profile-card">
        <div className="profile-meta">
          <span className="status-badge status-badge-completed">已认证</span>
          {developer.city ? (
            <span className="profile-location">{developer.city}</span>
          ) : null}
        </div>
        <h1>{title}</h1>
        {shouldShowHeadline ? (
          <p className="profile-subtitle">{developer.headline}</p>
        ) : null}
        <p>{developer.bio || "开发者正在完善公开介绍。"}</p>
        <div className="skill-list">
          {developer.skills.map((skill) => (
            <span key={skill}>{skill}</span>
          ))}
        </div>
        {developer.service_scopes.length > 0 ? (
          <section className="profile-section">
            <h2>可提供服务</h2>
            <div className="skill-list">
              {developer.service_scopes.map((scope) => (
                <span key={scope}>{scope}</span>
              ))}
            </div>
          </section>
        ) : null}
        {hasPortfolio ? (
          <section className="profile-section">
            <h2>代表作品</h2>
            {developer.portfolio_title ? (
              <h3>{developer.portfolio_title}</h3>
            ) : null}
            {developer.portfolio_description ? (
              <p>{developer.portfolio_description}</p>
            ) : null}
            <div className="profile-link-list">
              {developer.portfolio_url ? (
                <a
                  href={developer.portfolio_url}
                  rel="noreferrer"
                  target="_blank"
                >
                  查看作品链接
                </a>
              ) : null}
              {developer.portfolio_image_url ? (
                <a
                  href={developer.portfolio_image_url}
                  rel="noreferrer"
                  target="_blank"
                >
                  查看作品图片
                </a>
              ) : null}
            </div>
          </section>
        ) : null}
        {developer.hourly_rate_cents ? (
          <p className="profile-note">参考服务价格由具体需求和正式报价确定。</p>
        ) : null}
      </Card>
    </main>
  );
}
