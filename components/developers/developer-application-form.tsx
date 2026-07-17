import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

type DeveloperApplicationFormProps = {
  action: (formData: FormData) => void | Promise<void>;
  error?: string;
};

const steps = [
  ["01", "公开资料"],
  ["02", "服务能力"],
  ["03", "代表作品"],
  ["04", "审核与联系"],
] as const;

export function DeveloperApplicationForm({
  action,
  error,
}: DeveloperApplicationFormProps) {
  return (
    <div className="developer-application">
      <header className="developer-application-header">
        <div>
          <p className="eyebrow">开发者认证</p>
          <h1>提交开发者资料</h1>
          <p className="auth-intro">
            认证资料分为公开展示和平台审核两类，审核通过前不会出现在开发者市场。
          </p>
        </div>
        <ol className="application-stepper" aria-label="认证步骤">
          {steps.map(([number, label]) => (
            <li key={number}>
              <span>{number}</span>
              {label}
            </li>
          ))}
        </ol>
      </header>

      <Card className="settings-card developer-application-card">
        {error ? <p className="auth-message">{error}</p> : null}

        <form action={action} className="developer-step-form">
          <section aria-label="公开资料" className="developer-form-section">
            <div className="developer-form-section-heading">
              <span>01</span>
              <div>
                <h2>公开资料</h2>
                <p>审核通过后会展示在开发者市场。</p>
              </div>
            </div>
            <div className="form-grid">
              <label htmlFor="displayName">
                展示名称
                <input id="displayName" name="displayName" required />
              </label>

              <label htmlFor="city">
                城市
                <input id="city" name="city" required />
              </label>
            </div>
            <label htmlFor="headline">一句话定位</label>
            <input
              id="headline"
              name="headline"
              placeholder="例如：AI 应用与自动化流程开发"
              required
            />

            <label htmlFor="bio">服务简介</label>
            <textarea
              id="bio"
              name="bio"
              placeholder="说明你擅长什么、适合承接哪些项目、如何配合客户交付。"
              required
              rows={5}
            />
          </section>

          <section aria-label="服务能力" className="developer-form-section">
            <div className="developer-form-section-heading">
              <span>02</span>
              <div>
                <h2>服务能力</h2>
                <p>这些内容会帮助客户判断你是否适合他的项目。</p>
              </div>
            </div>
            <label htmlFor="skills">擅长方向与技术栈</label>
            <textarea
              id="skills"
              name="skills"
              placeholder="例如：AI 应用、数字员工、Next.js、Python、Supabase"
              required
              rows={3}
            />

            <label htmlFor="serviceScopes">服务范围</label>
            <textarea
              id="serviceScopes"
              name="serviceScopes"
              placeholder="例如：需求梳理、原型开发、AI 接入、上线部署、长期维护"
              required
              rows={3}
            />
          </section>

          <section aria-label="代表作品" className="developer-form-section">
            <div className="developer-form-section-heading">
              <span>03</span>
              <div>
                <h2>代表作品</h2>
                <p>提交一个最能证明你能力的案例，保密项目可写脱敏说明。</p>
              </div>
            </div>
            <label htmlFor="portfolioTitle">案例名称</label>
            <input id="portfolioTitle" name="portfolioTitle" required />

            <label htmlFor="portfolioDescription">案例说明</label>
            <textarea
              id="portfolioDescription"
              name="portfolioDescription"
              placeholder="说明你的角色、解决的问题、使用技术和交付结果。"
              required
              rows={4}
            />

            <div className="form-grid">
              <label htmlFor="portfolioUrl">
                作品链接
                <input id="portfolioUrl" name="portfolioUrl" required type="url" />
              </label>

              <label htmlFor="portfolioImageUrl">
                作品图片链接
                <input
                  id="portfolioImageUrl"
                  name="portfolioImageUrl"
                  required
                  type="url"
                />
              </label>
            </div>
          </section>

          <section aria-label="审核与联系" className="developer-form-section">
            <div className="developer-form-section-heading">
              <span>04</span>
              <div>
                <h2>审核与联系</h2>
                <p>仅平台审核和订单履约可见，不会公开收款主体信息。</p>
              </div>
            </div>
            <label htmlFor="contact">联系邮箱、微信、QQ 或作品主页</label>
            <input
              id="contact"
              name="contact"
              placeholder="例如：dev@example.com、wechat: name 或 https://example.com"
              required
            />

            <div className="form-grid">
              <label htmlFor="payoutSubjectType">
                收款主体类型
                <select id="payoutSubjectType" name="payoutSubjectType">
                  <option value="individual">个人</option>
                  <option value="company">企业</option>
                </select>
              </label>

              <label htmlFor="payoutSubjectName">
                收款主体名称
                <input id="payoutSubjectName" name="payoutSubjectName" required />
              </label>
            </div>
            <label className="form-checkbox" htmlFor="rulesConfirmed">
              <input id="rulesConfirmed" name="rulesConfirmed" required type="checkbox" />
              确认遵守平台交付、退款与争议处理规则
            </label>
          </section>

          <div className="developer-form-actions">
            <p>提交后资料会进入待审核状态，未通过时可按原因修改后重新提交。</p>
            <Button type="submit">提交审核</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
