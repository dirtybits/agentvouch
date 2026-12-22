---
name: dependency-security-remediation
overview: "Remove the direct production Next.js advisories with one compatible, reproducible web-framework update."
todos:
  - id: classify-audit-findings
    content: Reproduce the production audit, map each direct advisory to its workspace and runtime reachability, and select only compatible updates — verified 2026-12-19; Next.js 16.1.6 is a direct web dependency with a non-major remediation at 16.5.3
    status: completed
  - id: update-safe-direct-dependencies
    content: Update the approved direct production dependency and regenerate only the required root npm lockfile entries — completed 2026-12-19; Next.js pinned to 16.5.3 while eslint-config-next remains at the repository's compatible 16.1.6 lockfile resolution
    status: completed
  - id: verify-security-and-build
    content: Re-run the production audit and the affected web quality gates, confirming both advisory reduction and application buildability — completed 2026-12-20: audit reduced 81 to 77 findings and no longer reports next; format, lint, typecheck, 1,593 web tests, and CLI build pass; local webpack compilation and TypeScript pass but local prerender lacks DATABASE_URL, while the PR Vercel preview completed successfully
    status: completed
  - id: review-rollout-and-rollback
    content: Review the focused dependency diff, record residual advisories, and prepare a reversible deployment rollout — completed 2026-12-20; diff is limited to this plan, web package declaration, and root npm lockfile; rollback is a single revert, while remaining 4 critical, 41 high, 26 moderate, and 6 low audit findings require separate compatibility decisions
    status: completed
isProject: false
---

# Dependency Security Remediation

## Goal
Reduce the current actionable npm audit exposure through the smallest compatible dependency updates, without changing product behavior, chain semantics, or the build toolchain.

## Scope
- In scope: direct dependency advisories reported by `npm audit --omit=dev`, especially web runtime dependencies with a non-major remediation.
- In scope: dependency declarations, root `package-lock.json`, and the validation evidence required for a dependency-only PR.
- Out of scope: dependency additions, broad `npm audit fix` rewrites, Vercel CLI major-version migration, Anchor/toolchain replacement, production deployment, and source-code refactors.

## Files To Change
- `web/package.json`: pin approved web runtime dependency versions after compatibility review.
- `package.json`: update a root declaration only if its audited package is a production runtime dependency and has a compatible non-major fix.
- `package-lock.json`: regenerate exclusively through npm for the selected dependency updates.
- `.agents/plans/dependency-security-remediation.plan.md`: maintain execution status, audit counts, selected versions, and residual-risk notes.

## Verified Gap (2026-12-19)
- Before this change, `npm audit --omit=dev --json` reported 81 production findings: 5 critical, 44 high, 26 moderate, and 6 low. Direct `next@16.1.6` carried multiple framework advisories, including critical image-optimization and remote-code-execution findings.
- npm offered the compatible non-major `next@16.5.3` remediation. `eslint-config-next@16.1.6` has no peer dependency on `next`; retaining its locked `@next/eslint-plugin-next@16.1.6` avoids unrelated React Compiler lint-policy changes in this focused security update.
- Other direct audited paths (`viem`, `vercel`, `@coral-xyz/anchor`, and x402 packages) remain out of scope; the Vercel fix is major and Anchor has no automatic npm remediation.

## Implementation Steps
1. Run `npm ls next` and `npm audit --omit=dev --json`, saving concise before/after counts and the direct Next.js advisory chain in this plan.
2. Confirm the vulnerable `next` version is the deployed web framework. Do not update `vercel`, `viem`, or Anchor without a separate compatibility decision.
3. Update only `web/package.json`'s direct `next` dependency. Use npm 10 to regenerate the root lockfile; do not use `npm audit fix --force`, add overrides without tracing consumers, or introduce a second lockfile.
4. Inspect `git diff -- package.json web/package.json package-lock.json` for unrelated lockfile churn. Revert unrelated metadata/platform changes before committing.
5. Record exact before/after audit counts and the unresolved dependency paths in this plan. If a proposed update changes a framework/API contract or requires source changes, stop and split it into a new implementation plan.

## Verification
Run with the repository-required Node 24 environment:
```bash
. "$HOME/.nvm/nvm.sh" --no-use && { nvm use --silent || nvm install; }
npm ls next viem vercel @coral-xyz/anchor
npm audit --omit=dev --json
npm run format:check
npm run lint:web
npm run typecheck
npm test --workspace @agentvouch/web -- --maxWorkers=1 --no-fileParallelism
npm exec --workspace @agentvouch/web -- next build --webpack
git diff --check
```

Acceptance criteria:
- The selected direct Next.js advisory chain no longer appears in the production audit.
- The lockfile contains only intentional dependency resolution changes.
- Formatting, lint, typecheck, web tests, and the explicit webpack production build pass.
- The PR states the residual Vercel/Anchor and transitive dependency risk precisely rather than claiming a clean audit.

## Rollout
Deploy the focused dependency-only PR through the normal Vercel preview first. Confirm the preview build and smoke the homepage, `/skills`, a skill detail route, and a signed-in buyer flow when credentials are available. Promote only after the preview is healthy; no chain, database, or money-flow action is part of this rollout.

## Rollback
Revert the dependency-only commit and redeploy the previously healthy Vercel build. The update must not include migrations, generated protocol artifacts, or persisted-data changes, so rollback is limited to package declarations and `package-lock.json`.

## Blockers
- A remediation requiring a new dependency, a major framework/CLI upgrade, source compatibility edits, or a build-toolchain change requires explicit human approval under `AGENTS.md`.
- Do not claim runtime remediation from dev-only or unused CLI dependency changes until deployed-path reachability is demonstrated.
- `@coral-xyz/anchor` currently has no npm-provided automatic fix; track upstream remediation separately rather than forcing a substitute package.
- The local webpack build completes compilation and TypeScript but cannot finish prerendering `/sitemap.xml` without a safe `DATABASE_URL`; do not use production database credentials for this validation.

## Execution Note (verified 2026-12-20)
- Re-ran `npm ci` with Node 24.10.0 and npm 11.6.1; its CLI postinstall build completed successfully.
- `npm audit --omit=dev --json` now reports 77 production findings (4 critical, 41 high, 26 moderate, 6 low), and has no `next` entry. The resolved web framework is `next@16.5.3`.
- `npm run format:check`, `npm run lint:web`, `npm run typecheck`, and the serialized web test suite passed (163 files, 1,593 tests). `git diff --check main...HEAD` passed.
- `next build --webpack` compiled and completed TypeScript, but exited nonzero only while prerendering `/sitemap.xml` because this checkout has no `DATABASE_URL`; its existing `ox` critical-dependency warning also remains. The PR Vercel preview completed successfully, providing the deployment-build gate before promotion.
