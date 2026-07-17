import type { Metadata } from "next";

import { RulePage } from "@/components/marketing/rule-page";

export const metadata: Metadata = {
  title: "交易规则 | 码上好",
  description: "码上好需求审核、报价、合作确认、交付验收和线下付款边界规则。",
  alternates: { canonical: "/rules/trading" },
};

export default function TradingRulesPage() {
  return (
    <RulePage
      description="当前阶段用于需求撮合、报价选择和订单协作留痕，不提供平台内付款。"
      title="交易规则"
    >
      <h2>需求与报价</h2>
      <p>
        需求通过审核后公开。客户选择一份有效报价后生成订单，需求停止接受新的有效报价。
      </p>
      <h2>当前付款边界</h2>
      <p>
        当前阶段不提供平台内付款。客户选择报价后，订单直接进入履约协作；平台不代收、不托管、不分账，也不替双方确认线下款项是否到账。
      </p>
      <h2>线下成交</h2>
      <p>
        如双方在线下达成合作，线下合作应自行签署合同，并通过合法合规方式收付款；平台不指定个人账户收款，也不对线下款项承担保管或代付责任。
      </p>
      <h2>履约与交付</h2>
      <p>
        双方应在订单内保留关键沟通和文件。新增范围通过补充订单处理，不直接修改已确认的主订单金额。
      </p>
      <h2>验收与结算</h2>
      <p>
        客户根据约定成果验收。真实支付能力上线后，付款、退款、开发者结算与平台服务费以支付渠道实际能力和正式签约规则为准。
      </p>
    </RulePage>
  );
}
