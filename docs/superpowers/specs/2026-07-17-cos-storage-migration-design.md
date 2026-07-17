# COS Storage Migration Design

## Goal

Move application-managed file objects from Supabase Storage to Tencent Cloud
COS without changing the stable object keys stored in business records. The
first deliverable is a tested storage boundary and an offline rehearsal tool;
it must not read production data or write production cloud resources.

## Scope

This subproject covers private order attachments first. It creates reusable
interfaces for future public assets, but it does not migrate avatars, product
images, demand attachments, or dispute evidence until their domain access
rules are implemented.

It does not alter application authentication, PostgreSQL data migration,
payment behavior, DNS, or production deployment. `PAYMENT_PROVIDER=mock`
remains required.

## Chosen Approach

Use a provider interface with two implementations:

- `supabase` remains the transition provider so existing behavior keeps
  working before the final cutover.
- `cos` signs uploads and downloads with Tencent COS, but only after the
  server has performed the same order-participant and attachment ownership
  checks it performs today.

The application selects a provider through `STORAGE_PROVIDER`. The selection
is server-only. Browser code receives only short-lived signed URLs or upload
tokens and never receives Tencent Cloud credentials.

The alternative of a one-time COS copy script is rejected because it would
leave newly uploaded objects and authorized downloads dependent on Supabase.
The alternative of making the COS bucket public is rejected because order
attachments, deliveries, and disputes are private records.

## Storage Boundary

Create a narrow `StorageProvider` interface:

```ts
type CreateUploadRequest = {
  bucket: string;
  contentType?: string | null;
  key: string;
};

type StorageProvider = {
  createSignedDownloadUrl(input: { bucket: string; expiresIn: number; key: string }): Promise<string>;
  createSignedUploadRequest(input: CreateUploadRequest & { expiresIn: number }): Promise<{ token?: string; url?: string }>;
  headObject(input: { bucket: string; key: string }): Promise<{ contentLength: number; etag?: string }>;
  listObjects(input: { bucket: string; prefix?: string }): AsyncIterable<{ key: string; size: number; etag?: string }>;
};
```

The initial COS provider will support the operations required for private
order files. Object keys continue to use existing values such as
`orders/{orderId}/{uuid}-{fileName}`. The `order-files` logical bucket maps to
`TENCENTCLOUD_COS_PRIVATE_BUCKET`; no database rewrite is required during the
first cutover.

The COS signer uses `cos-nodejs-sdk-v5` on the server. Its credentials come
only from `TENCENTCLOUD_COS_SECRET_ID` and `TENCENTCLOUD_COS_SECRET_KEY` at
runtime, are rejected when missing, and are never logged.

## Application Flow

1. The existing order domain service validates that the actor participates in
   the order and that the order is not frozen.
2. The service creates the existing stable storage key.
3. The selected provider returns a short-lived upload request. COS upload
   requests expire after `TENCENTCLOUD_COS_UPLOAD_EXPIRES_SECONDS`, defaulting
   to 600 seconds.
4. Before generating a download URL, the service verifies both the actor's
   order membership and the `order_attachments` row matching the order and
   storage key.
5. The selected provider returns a short-lived download URL. COS download
   URLs expire after `TENCENTCLOUD_COS_DOWNLOAD_EXPIRES_SECONDS`, defaulting
   to 300 seconds.

No fallback from `cos` to `supabase` is allowed. A COS configuration or API
failure is surfaced as an upload/download error so a partial migration cannot
silently write files back to the foreign provider.

## Offline Migration Rehearsal

Create a command that accepts only explicit source and target configuration.
It supports three modes:

- `plan`: list source objects and write a sorted JSONL manifest containing
  key, byte count, and source ETag. No target writes occur.
- `copy`: copy only manifest objects that are absent or have a different size
  in COS. It writes a result manifest with per-object status.
- `verify`: compare source and COS object counts, total bytes, keys, and
  sampled SHA-256 values. Any mismatch exits nonzero.

The command requires a file-based source manifest for local tests. A live
Supabase source adapter is added only after a separate user confirmation that
explicitly authorizes production read-only export. The command never deletes
source or target objects. It writes manifests and reports below an explicitly
configured, 0700-owned local reports directory.

The final production sequence remains outside this code change: an initial
read-only copy before maintenance, frozen uploads, a final differential copy,
verification, then application cutover. No command may set production
environment variables or restart PM2.

## Error Handling And Auditability

- Reject an unknown `STORAGE_PROVIDER`, missing COS bucket, missing COS
  credentials, non-positive expiry values, unsafe manifest paths, duplicate
  manifest keys, and source/target key mismatches.
- Manifest records must not contain credentials, signed URLs, email addresses,
  or application tokens.
- Reports include command mode, timestamps, object count, total bytes, sample
  count, mismatch count, and non-secret error codes.
- Verification fails closed: a missing object, changed byte count, changed
  digest, pagination error, or incomplete manifest is a failed rehearsal.

## Testing

Unit tests cover provider selection, COS configuration validation, expiry
defaults, key preservation, no-fallback behavior, and signed request shape.
Migration tests use an in-memory source/target adapter to verify plan, copy,
idempotent rerun, mismatch detection, duplicate rejection, and deterministic
manifest output. Existing order attachment tests must prove that authorization
still occurs before any provider is called.

No test uses real Tencent Cloud credentials or a production endpoint.

## Acceptance Criteria

- With `STORAGE_PROVIDER=supabase`, existing private order attachment behavior
  remains unchanged.
- With `STORAGE_PROVIDER=cos`, upload/download requests are COS-signed and
  use the configured private bucket, stable key, and configured expiry.
- A nonparticipant never receives a signed upload or download request.
- The rehearsal command can produce a deterministic plan, copy an object set,
  rerun without duplicate work, and fail on count, size, key, or SHA-256
  mismatch.
- Production services, production databases, production Supabase Storage, and
  Tencent Cloud credentials are not accessed by this implementation or its
  tests.
