# Production Domestic Auth Bootstrap Record

Date: 2026-07-11

Evidence source: Total Designer thread

## Reported Operation

The thread reports that `202607110001_domestic_auth_supabase_bootstrap.sql` was
executed against the production Supabase project through the linked Management
API after explicit user authorization.

Reported results:

- Three additive domestic Auth tables were created.
- Six service-role-only Auth RPCs were installed.
- Ten existing profile-backed users kept their UUIDs in `auth_identities`.
- Migrated identities were marked `password_reset_required=true`.
- `profiles_id_fkey` was not changed.
- The domestic-session application was not deployed.

## Repository Artifact

- Commit: `68431645 feat(auth): add production domestic auth bootstrap`
- File: `supabase/migrations/202607110001_domestic_auth_supabase_bootstrap.sql`
- SHA-256: `e2fef21f35dbb4c5eee01ab04b1118a080e8c48c7ee4eaa4f85660783bda7e20`

## Verification Boundary

The reported production results were not independently reverified while
writing this record. Before any further production write, the operator must
rerun the read-only table, function, ACL, RLS, UUID-parity, and FK checks in
`docs/deployment/domestic-auth-production-cutover-checklist.md`.

The production migration history is not synchronized with the local migration
directory. Do not manually reapply
`202607110001_domestic_auth_supabase_bootstrap.sql`. Do not use
`supabase db push` and do not fabricate migration-history rows.

## Credential Cleanup

The thread reports that the local Supabase CLI was logged out and local
credentials were removed. It also reports that deletion of the temporary
access token was submitted, but the dashboard token list failed to refresh.
The temporary access token therefore remains unverified until a human confirms
that it is absent from the Supabase Access Tokens page.

No credential value is stored in this record.
