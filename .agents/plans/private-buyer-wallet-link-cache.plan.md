---
name: private-buyer-wallet-link-cache
overview: "Ensure every GET /api/account/wallet-links response is explicitly private and non-cacheable, including disabled-auth and unauthenticated paths."
todos:
  - id: confirm-cache-contract
    content: Confirm the wallet-link route returns account-specific data and compare adjacent buyer routes — completed 2026-12-18
    status: completed
  - id: protect-error-responses
    content: Add the existing PRIVATE_NO_STORE_CACHE_CONTROL header to disabled-auth and unauthenticated wallet-link responses — completed 2026-12-18
    status: completed
  - id: test-cache-headers
    content: Add route-level regressions for Cache-Control on all wallet-link GET response paths — completed 2026-12-18
    status: completed
  - id: verify-change
    content: Run the targeted buyer wallet-link test, formatter, lint, typecheck, diff check, and production webpack build — completed 2026-12-18; GitHub CI and Vercel passed
    status: completed
isProject: false
---

# Protect buyer wallet-link responses from shared caches

## Goal
Ensure `GET /api/account/wallet-links` always sends the repository's private no-store cache policy. The success response already does, but its disabled-auth `503` and unauthenticated `401` branches currently omit the header.

## Scope
- In scope: `web/app/api/account/wallet-links/route.ts` and its route-level Vitest coverage.
- Out of scope: changing buyer-auth flags, Clerk session behavior, wallet-link mutations, database schema, or cache policy values.

## Files To Change
- `web/app/api/account/wallet-links/route.ts`: reuse `PRIVATE_NO_STORE_CACHE_CONTROL` on every GET branch.
- `web/__tests__/api/buyer-wallet-link-routes.test.ts`: assert the header for disabled, unauthenticated, and authenticated listing responses.

## Implementation Steps
1. Preserve existing status codes and response bodies.
2. Attach `{ "Cache-Control": PRIVATE_NO_STORE_CACHE_CONTROL }` to the disabled-auth and unauthenticated `NextResponse.json` calls, matching the current successful listing response.
3. Extend the existing behavior test with all three response paths so a future branch cannot silently remove the policy.

## Verification
- `npm test --workspace @agentvouch/web -- __tests__/api/buyer-wallet-link-routes.test.ts --maxWorkers=1 --no-fileParallelism`
- `npm run format:check`
- `npm run lint:web`
- `npm run typecheck`
- `git diff --check`
- `npm exec --workspace @agentvouch/web -- next build --webpack`

Acceptance: the route preserves its current response payloads/statuses and every GET response contains `Cache-Control: private, no-store, max-age=0`.

**Verification note (2026-12-18):** The targeted route suite passed (7 tests), the full web suite passed (163 files / 1,594 tests), formatting, lint, typecheck, and `git diff --check` passed. `next build --webpack` compiled and type-checked successfully, but the local static export failed at `/sitemap.xml` because this checkout has no `web/.env.local` `DATABASE_URL`; it also emitted the pre-existing `ox` critical-dependency warning. GitHub CI (`test`, `contracts`) and Vercel subsequently passed for this exact PR head, providing the production build verification unavailable in the local checkout.

## Rollout
No migration or feature-flag change. The cache directive applies on the next deploy.

## Rollback
Revert this focused commit. No data or configuration is changed.

## Blockers
Stop if an existing deployment or Next.js cache contract requires a publicly cacheable response; inspection on 2026-12-18 found the adjacent buyer session and access-grant endpoints already use the same private no-store policy.
