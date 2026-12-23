---
name: sanitize-archive-download-filenames
overview: "Harden ZIP and TAR download response headers against malformed stored tree hashes without changing the agentvouch-tree-v1 algorithm or archive bytes."
todos:
  - id: confirm-header-boundary
    content: Confirm the ZIP and TAR routes interpolate stored tree_hash values into response headers — verified 2026-12-08
    status: completed
  - id: harden-archive-headers
    content: Validate the stored tree hash before deriving ZIP/TAR filenames or emitting X-AgentVouch-Tree-Hash — implemented and targeted tests passed 2026-12-08
    status: completed
  - id: add-header-regressions
    content: Add focused ZIP and TAR tests for malformed stored tree hashes and valid hash preservation — completed (3 files, 23 tests) 2026-12-08
    status: completed
  - id: verify-archive-hardening
    content: Run targeted route tests, formatting, lint, typecheck, full web tests, webpack build, and diff checks — completed 2026-12-08; local build lacked DATABASE_URL but the PR Vercel deployment passed
    status: completed
isProject: false
---

# Harden Archive Download Headers

## Goal
Prevent a malformed `skill_versions.tree_hash` value from being interpolated into `Content-Disposition` or `X-AgentVouch-Tree-Hash` response headers. Valid lowercase 64-character tree hashes remain unchanged.

## Scope
- In scope: ZIP and TAR download routes, a narrow shared validation helper, and their route tests.
- Out of scope: changing `agentvouch-tree-v1`, stored database rows, archive bytes, download authorization, or the raw-file route.

## Files To Change
- `web/lib/skillStorage.ts`: expose a validation helper for stored tree hashes used in response headers.
- `web/app/api/skills/[id]/zip/route.ts`: use only a valid tree hash in response headers and filename metadata.
- `web/app/api/skills/[id]/archive/route.ts`: apply the same response-header guard.
- `web/__tests__/api/skills-zip.test.ts`: cover valid and header-hostile stored values.
- `web/__tests__/api/skills-archive.test.ts`: cover valid and header-hostile stored values.
- `web/__tests__/lib/skillStorage.test.ts`: pin the shared stored-tree-hash validation contract.

## Implementation Steps
1. Preserve a tree hash only when it matches the documented `agentvouch-tree-v1` lowercase SHA-256 form (`[0-9a-f]{64}`). Treat missing or malformed values as unavailable for response-header purposes.
2. Keep the archive download and event-recording behavior unchanged. Use the existing fallback filename label when a valid hash is unavailable; omit the integrity header instead of emitting an untrusted value.
3. Assert both archive formats return a normal response for a hostile stored value, never expose line breaks or injected header text, and preserve the expected filename/header for a valid hash.

## Verification
- `npm test --workspace @agentvouch/web -- __tests__/api/skills-zip.test.ts __tests__/api/skills-archive.test.ts --maxWorkers=1 --no-fileParallelism`
- `npm run format:check`
- `npm run lint:web`
- `npm run typecheck`
- `npm test --workspace @agentvouch/web -- --maxWorkers=1 --no-fileParallelism`
- `npm exec --workspace @agentvouch/web -- next build --webpack`
- `git diff --check origin/main...HEAD`

## Rollout
Merge as a normal focused web PR. No schema, protocol, or deployment change is required.

## Rollback
Revert the single PR if it causes an unexpected download-header compatibility problem. Stored versions and archive bytes are untouched.

## Blockers
- 2026-12-08: The local webpack build compiled and completed TypeScript but could not prerender `/sitemap.xml` without `web/.env.local` / `DATABASE_URL`. The pull request's configured Vercel deployment passed, so this does not block the focused change; a database-configured local build remains unverified.
