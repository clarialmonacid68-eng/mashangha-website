export function ContactBinding({
  email,
}: {
  email?: string;
}) {
  return (
    <section className="contact-binding">
      <div>
        <p className="application-label">登录邮箱</p>
        {email ? (
          <>
            <strong>{email}</strong>
            <p className="auth-message">
              忘记密码时将通过此绑定邮箱接收重置邮件。
            </p>
          </>
        ) : (
          <p className="auth-message">
            当前账号未绑定邮箱，请联系平台管理员核验后处理。
          </p>
        )}
      </div>
    </section>
  );
}
