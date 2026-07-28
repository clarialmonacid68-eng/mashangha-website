# Authenticated Password Change Design

## Goal

Let an already signed-in user change their own login password from **账号设置** without relying on email delivery. The change must prove knowledge of the current password, apply the existing password policy, and invalidate every active login session for that account.

## Scope

- Add a `登录安全` card to `/workspace/settings`.
- Require three fields: current password, new password, and new-password confirmation.
- Verify the current password through the domestic authentication service.
- Change the password and revoke all sessions in one database operation.
- Clear the browser session cookie and send the user to `/login?password=changed` after success.
- Add unit coverage for the UI, server action, service, repository adapters, and migration contract.

## Non-Goals

- Do not change the existing email-based password-reset flow.
- Do not send email, SMS, or Tencent SES notifications for this action.
- Do not add email changes, profile changes, device management, or multi-factor authentication.
- Do not deploy to production as part of this implementation; database migration and application release remain separate, explicitly approved operations.

## User Experience

### Settings Card

`app/(workspace)/workspace/settings/page.tsx` renders a client-side `ChangePasswordForm` below the existing account identity information. The card explains that changing the password signs the account out on all devices.

The form contains:

1. `当前密码`
2. `新密码` (at least 8 characters, matching the existing `assertPasswordPolicy` rule)
3. `确认新密码`
4. A disabled-while-submitting `更新登录密码` button

The client checks that the new values match before submitting. The server remains authoritative for the password policy and current-password verification. Password values are never displayed back to the user or written to logs.

### Results

- Wrong current password: `当前密码不正确，请重试。`
- Disabled account: `账号已停用，请联系平台处理。`
- New password fails policy: reuse the existing password-policy message.
- Confirmation mismatch: `两次输入的新密码不一致。`
- New password equals current password: `新密码不能与当前密码相同。`
- Success: clear the current cookie, redirect to `/login?password=changed`, and show `密码已更新，请使用新密码重新登录。`
- Unexpected repository failure: reuse the existing generic auth-service message.

The form does not claim success until the server action confirms the atomic database operation.

## Server Action And Service

### Server Action

Add `changePasswordAction` in `app/(auth)/actions.ts` with this input shape:

```ts
{
  currentPassword: string;
  newPassword: string;
  confirm: string;
}
```

The action will:

1. Reject mismatched `newPassword` and `confirm` before calling the service.
2. Resolve the signed-in identity through `requireRequestActor`.
3. Call the authenticated password-change service with the actor identity ID.
4. Only on success, set `createExpiredSessionCookie()` to remove `msh_session` in this browser.
5. Return an `AuthActionState` redirecting to `/login?password=changed`.

The action must not accept an identity ID or email from the browser; it derives identity from the authenticated request.

### Service

Add `changePasswordForAuthenticatedIdentity` in `lib/auth/service.ts`. It will:

1. Load the identity by actor ID.
2. Reject a missing identity as `invalid_credentials` and non-active status as `account_disabled`.
3. Verify `currentPassword` against the stored hash with the existing password verification helper.
4. Apply `assertPasswordPolicy(newPassword)`.
5. Reject a new password that verifies against the current hash.
6. Create a new password hash.
7. Call one repository method that conditionally replaces the password hash and revokes all sessions.
8. Interpret a failed conditional update as `current_password_invalid` so concurrent password changes cannot overwrite each other.

`toAuthActionState` gains mappings for `current_password_invalid` and `new_password_matches_current`; no password value is included in error state.

## Repository And Database Design

### Repository Contract

Extend `DomesticAuthRepository` with:

```ts
findIdentityById(identityId: string): Promise<DomesticIdentity | null>;
changePasswordAndRevokeSessions(input: {
  identityId: string;
  expectedPasswordHash: string;
  passwordHash: string;
}): Promise<boolean>;
```

Both `PostgresDomesticAuthRepository` and `SupabaseTransitionDomesticAuthRepository` implement the same contract. The adapters send only hashes and identity ID to the database RPC; plaintext passwords never leave the service layer.

### Migration/RPC

Add a new, forward-only domestic schema migration defining a SECURITY DEFINER RPC, named `public.change_domestic_password`, that:

1. Updates `auth_identities.password_hash` only when `id`, `password_hash`, and `status = 'active'` match the supplied values.
2. Returns `false` without changing sessions if no identity row matches.
3. Revokes every currently unrevoked session for the matched identity by setting `revoked_at` in the same transaction.
4. Returns `true` only after both password replacement and session revocation finish.
5. Grants execution only to the runtime role(s) already used by the domestic auth RPCs.

The repository uses the RPC rather than issuing two independent client-side updates. This avoids a state where the password changes but an old session remains valid.

## Security Properties

- Current-password validation is mandatory; browser-provided account identifiers are ignored.
- The update uses the old password hash as a conditional guard, protecting against concurrent changes and stale form submissions.
- Passwords are hashed with the project’s existing domestic-auth helper and are not logged, serialized in redirects, or emailed.
- All sessions, including the browser session used to make the request, are invalidated. The expired cookie prevents an apparent logged-in state after the action.
- Password reset by email remains a separate recovery path and does not share tokens with this feature.

## Tests

### UI And Action

- Extend `tests/unit/workspace-settings-ui.test.ts` to assert the security card and its disclosure about signing out all devices.
- Add a React test for `ChangePasswordForm`: fields render, mismatched confirmation is displayed without action submission, submit state is disabled while pending, and server error/success states are rendered safely.
- Add server-action tests that confirm actor-derived identity is used, mismatched confirmation short-circuits, errors map correctly, and the session cookie is expired only after success.

### Service And Repository

- Add service tests for successful change, wrong current password, disabled identity, policy rejection, same-as-current rejection, and a conditional-update failure.
- Add adapter tests for `findIdentityById` and the `change_domestic_password` RPC request/response handling in both Postgres and Supabase transition adapters.
- Add migration contract tests verifying the conditional password guard and session-revocation behavior are present in the migration SQL.

### End-To-End Acceptance

In the domestic test environment after migration application:

1. Sign in with the old password.
2. Change it from account settings using the current password.
3. Confirm the current browser is redirected to login.
4. Confirm old-password login fails and new-password login succeeds.
5. Confirm a previously issued session cannot access a protected route.

## Delivery And Rollback

1. Run targeted tests, then `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` locally.
2. Review the diff and commit application code plus the migration together.
3. Apply the migration before deploying the application to a non-production domestic environment, then run the end-to-end acceptance sequence.
4. Production rollout requires a separate approval after staging evidence is available.

The migration is forward-only. If application rollout must be paused after the migration, the previous application remains compatible because it ignores the new RPC. The feature can be disabled by withholding the application deployment; password changes already completed cannot and must not be rolled back to an old password.
