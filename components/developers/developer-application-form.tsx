import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

type DeveloperApplicationFormProps = {
  action: (formData: FormData) => void | Promise<void>;
  error?: string;
};

const steps = [
  ["01", "基本信息"],
  ["02", "能力与服务"],
  ["03", "作品案例"],
  ["04", "联系与收款"],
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
            按步骤补全资料，提交后进入平台审核，审核通过前不会出现在公开开发者市场。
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
          <section aria-label="基本信息" className="developer-form-section">
            <div className="developer-form-section-heading">
              <span>01</span>
              <div>
                <h2>基本信息</h2>
                <p>让客户快速识别你是谁、在哪里、擅长做什么。</p>
              </div>
            </div>
            <div className="form-grid">
              <label htmlFor="displayName">
                姓名或品牌名
                <input id="displayName" name="displayName" required />
              </label>

              <label htmlFor="city">
                城市
                <input id="city" name="city" required />
              </label>
            </div>
            <label htmlFor="bio">简介</label>
            <textarea
              id="bio"
              name="bio"
              placeholder="说明你的服务方向、经验和适合承接的项目。"
              required
              rows={5}
            />
          </section>

          <section aria-label="能力与服务" className="developer-form-section">
            <div className="developer-form-section-heading">
              <span>02</span>
              <div>
                <h2>能力与服务</h2>
                <p>用换行或逗号分隔，方便平台和客户理解你的服务边界。</p>
              </div>
            </div>
            <label htmlFor="skills">技能</label>
            <textarea
              id="skills"
              name="skills"
              placeholder="例如：AI 应用、Next.js、小程序"
              required
              rows={3}
            />

            <label htmlFor="serviceScopes">服务范围</label>
            <textarea
              id="serviceScopes"
              name="serviceScopes"
              placeholder="例如：需求梳理、原型开发、上线部署"
              required
              rows={3}
            />
          </section>

          <section aria-label="作品案例" className="developer-form-section">
            <div className="developer-form-section-heading">
              <span>03</span>
              <div>
                <h2>作品案例</h2>
                <p>提交一个最能代表你能力的案例，审核时会优先参考。</p>
              </div>
            </div>
            <label htmlFor="portfolioTitle">作品标题</label>
            <input id="portfolioTitle" name="portfolioTitle" required />

            <label htmlFor="portfolioDescription">作品说明</label>
            <textarea
              id="portfolioDescription"
              name="portfolioDescription"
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

          <section aria-label="联系与收款" className="developer-form-section">
            <div className="developer-form-section-heading">
              <span>04</span>
              <div>
                <h2>联系与收款</h2>
                <p>仅用于平台审核和后续履约联系，不会直接公开收款信息。</p>
              </div>
            </div>
            <label htmlFor="contact">联系邮箱或作品主页</label>
            <input
              id="contact"
              name="contact"
              placeholder="例如：dev@example.com 或 https://example.com"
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
