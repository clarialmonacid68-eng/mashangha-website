import type { Metadata } from "next";

import { RulePage } from "@/components/marketing/rule-page";

export const metadata: Metadata = {
  title: "服务协议 | 码上好",
  description: "码上好平台账号、内容、服务边界和用户责任说明。",
  alternates: { canonical: "/rules/service" },
};

export default function ServiceRulesPage() {
  return (
    <RulePage
      description="使用平台前，请了解账号、内容、短期服务定位与资金边界。"
      title="服务协议"
    >
      <h2>平台角色</h2>
      <p>
        客户发布真实开发需求，开发者提交方案和报价，平台提供信息展示、内容审核和订单过程记录。
      </p>
      <h2>账号责任</h2>
      <p>
        用户应提供真实、合法的信息并妥善保管登录凭证，不得冒用他人身份或发布违法内容。
      </p>
      <h2>短期服务定位</h2>
      <p>
        当前阶段，平台用于需求撮合、报价展示、订单协作留痕和模拟交易流程验证，不提供真实在线支付。
      </p>
      <h2>资金边界</h2>
      <p>
        平台不保管交易资金，不提供用户余额、充值、提现、自动分账或自动退款服务，也不作为付款担保方、资金保管方或任一方的履约保证人。
      </p>
      <h2>线下合作</h2>
      <p>
        用户基于平台信息达成线下合作的，应自行签署合同并通过合法合规方式完成收付款，相关税费、发票、交付和违约责任由交易双方按合同约定承担。
      </p>
      <h2>内容处理</h2>
      <p>
        平台可对违法、侵权、虚假或明显无法履行的内容拒绝发布、暂停展示或保留证据。
      </p>
    </RulePage>
  );
}
