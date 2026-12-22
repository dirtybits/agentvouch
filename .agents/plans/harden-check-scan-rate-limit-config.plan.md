---
name: harden-check-scan-rate-limit-config
overview: "Keep /api/check burst caps effective when optional scan-window environment variables are malformed or non-positive."
todos:
  - id: validate-rate-limit-config
    content: Add a local parser that falls back to the documented default for invalid scan-window limits
    status: completed
  - id: test-invalid-rate-limit-config
    content: Add regression coverage for malformed and non-positive scan-window environment values
    status: completed
  - id: verify-check-rate-limit-hardening
    content: Run the targeted API test, formatting, lint, typecheck, diff check, and inspect the focused diff — completed; production build compiled and typechecked but could not prerender `/sitemap.xml` without `DATABASE_URL`
    status: completed
isProject: false
---

# Harden `/api/check` Scan Rate-Limit Configuration

## Goal
Ensure invalid `AI_SCAN_IP_WINDOW_LIMIT` or `AI_SCAN_GLOBAL_WINDOW_LIMIT` values cannot turn `/api/check`'s in-memory burst caps into `NaN` comparisons that never rate-limit requests.

## Scope
- In scope: parsing the two scan-window environment variables in `web/app/api/check/route.ts` and route-level regression coverage.
- Out of scope: changing the documented default limits, durable scan budgets, WAF/edge limits, or scan behavior for valid configuration.

## Files To Change
- `web/app/api/check/route.ts`: use validated scan-window configuration values.
- `web/lib/scanLimits.ts`: parse a positive safe integer or return the caller's default.
- `web/__tests__/api/check-route.test.ts`: cover malformed and non-positive configuration values.

## Implementation Steps
1. Replace direct `Number(...)` initialization with a small local parser that accepts only positive safe integers and returns the existing default otherwise.
2. Preserve the current defaults: 20 requests per client IP and 100 requests globally per ten-minute window.
3. Add parser regressions for malformed, non-positive, fractional, and unsafe-integer values, plus a valid integer control. The parser is exported only to prove the exact function used during module initialization.

> **Implementation note (2026-12-17):** The focused regression calls the shared parser directly instead of resetting the route module and its many mocks. Since both module-level limits are initialized exclusively through this parser, the test proves the fallback behavior without leaking rate-window state across the existing route tests.

## Verification
- `npm test --workspace @agentvouch/web -- __tests__/api/check-route.test.ts --maxWorkers=1 --no-fileParallelism`
- `npm run format:check`
- `npm run lint:web`
- `npm run typecheck`
- `git diff --check`

Acceptance: malformed, zero, negative, fractional, and unsafe-integer values cannot bypass the default burst limits; valid integer configuration remains unchanged.

**Verified 2026-12-17:** targeted and full Vitest suites, Prettier, ESLint, TypeScript, and `git diff --check` passed. The production webpack build compiled and completed TypeScript but exited during `/sitemap.xml` prerender because this checkout has no `web/.env.local` `DATABASE_URL`; this is unrelated to the route change.

## Rollout
No migration or feature-flag rollout is required. The change only restores documented safe defaults when configuration is invalid.

## Rollback
Revert the focused commit to restore the prior direct environment parsing. No data or external state is changed.

## Blockers
None identified as of 2026-12-17. The current implementation was verified to initialize both limits with `Number(...)`; `NaN` causes `count >= limit` to remain false.
