import { redirect } from "next/navigation";

import { Card } from "@/components/ui/card";
import { verifyEmailToken } from "@/lib/auth/service";

export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;

  if (!token) {
    return <VerifyError message="验证链接缺少 token，请重新发送验证邮件。" />;
  }

  try {
    await verifyEmailToken(token);
  } catch {
    return <VerifyError message="验证链接已失效，请返回登录页重新发送验证邮件。" />;
  }

  redirect("/login?verified=1");
}

function VerifyError({ message }: { message: string }) {
  return (
    <main className="auth-page">
      <Card className="auth-card">
        <p className="eyebrow">邮箱验证</p>
        <h1>无法完成邮箱验证</h1>
        <p className="auth-message">{message}</p>
      </Card>
    </main>
  );
}
