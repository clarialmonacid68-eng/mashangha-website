import type { Metadata } from "next";

import { RulePage } from "@/components/marketing/rule-page";

export const metadata: Metadata = {
  title: "隐私政策 | 码上好",
  description: "码上好收集、使用、保存和保护个人信息的规则。",
  alternates: { canonical: "/rules/privacy" },
};

export default function PrivacyRulesPage() {
  return (
    <RulePage
      description="我们只在提供账号、审核、协作留痕和安全服务所需范围内处理信息。"
      title="隐私政策"
    >
      <h2>收集的信息</h2>
      <p>
        包括登录邮箱、账号资料、需求与报价、订单留言、附件元数据以及必要的安全日志。
      </p>
      <h2>使用目的</h2>
      <p>
        用于身份验证、内容审核、履约协作、争议处理、通知发送、安全风控和平台规则执行。
      </p>
      <h2>支付资料</h2>
      <p>
        当前阶段平台不处理真实在线支付，不要求用户提交银行卡、支付账户、身份证件照片或其他用于真实收付款的高敏资料。
      </p>
      <h2>保存与访问</h2>
      <p>
        私有需求附件、订单文件和争议证据不作为公开内容展示，仅向有权限的参与方和管理人员开放。
      </p>
      <h2>证据留存</h2>
      <p>
        订单沟通、附件记录和状态历史可能用于审核、协作、争议评审和安全风控；依法必须保留的交易、审计和风控记录不因用户删除账号而立即删除。
      </p>
      <h2>用户权利</h2>
      <p>
        用户可申请查询、更正或删除个人资料；依法必须保留的交易和审计记录除外。
      </p>
    </RulePage>
  );
}
