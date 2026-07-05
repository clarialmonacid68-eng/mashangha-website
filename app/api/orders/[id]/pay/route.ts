import { NextResponse } from "next/server";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  return NextResponse.json(
    {
      error: "平台内付款已关闭，请在订单内协作并线下自行确认合作与付款。",
      orderId: id,
    },
    { status: 410 },
  );
}
