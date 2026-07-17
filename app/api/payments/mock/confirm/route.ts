import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as {
    providerPaymentId?: string;
  };

  return NextResponse.json(
    {
      error: "平台内付款确认已关闭。",
      providerPaymentId: body.providerPaymentId ?? null,
    },
    { status: 410 },
  );
}
