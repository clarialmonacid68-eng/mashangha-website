import { redirect } from "next/navigation";

export default async function OrderPayPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/workspace/orders/${id}`);
}
