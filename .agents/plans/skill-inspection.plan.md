---
name: skill-inspection
overview: "Inspect bundled skill files before installation and audit installed skills without running them."
todos:
  - id: inspect-bundled-files
    content: "Check bundled dependencies, expose incomplete scans and test both CLI policies with inert files."
    status: completed
  - id: design-install-check
    content: "Specify how an installer checks a skills.sh, GitHub or local package before activation."
    status: completed
  - id: audit-installed-skills
    content: "Add and verify a read-only, offline CLI audit with source evidence and actionable findings."
    status: completed
isProject: false
---

# Inspect skill packages

## Goal and scope

Keep unreviewed files visible to the installer. Reuse the CLI for local checks and installed skill audits.
Preserve publishing exclusions, the API trust rules and the scanner verdicts. Do not install, run, remove or modify any untrusted skill.

## Implementation

1. Separate local inspection from publish collection in `packages/agentvouch-cli/src/lib/{archive,inspection,check}.ts`. Test missing scans, bundled helpers and incomplete reads in `test/check.test.ts`.
2. Document the source, version, evidence and permission checks in `docs/SKILL_INSTALL_CHECK.md`. Distinguish current features from integration proposals.
3. Add the offline command in `packages/agentvouch-cli/src/cli.ts` and `src/lib/audit.ts`. Document the behavior in the CLI README. Exercise the command with temporary skill folders in `test/audit.test.ts`.

## Verification and rollout

Use Node 24. Run `npm run test:cli`, `npm run typecheck --workspace @agentvouch/cli`, `npm run build:cli` and `npm run format:check`. Run the built commands against inert fixtures. Verify exit codes, no execution or uploads during audits, and unchanged publish inputs.

Use the normal PR workflow. Revert the CLI change to roll it back. No data migration or package publication is part of this work.

## Decisions and limits

- 2026-12-22. A local check omitted a bundled helper in a three-file example. Keep test cases inert. Do not use live malware or spend model credits.
- 2026-12-22. The product check remains advisory. Clients can require scan evidence without changing the server's trust decision. PRs #274 and #275 cover download verification and web static checks separately.
- 2026-12-22. All 152 CLI tests, type checking, the CLI build and formatting passed. The built command sent all three inert files to a mock API. With `--require-scan` it returned exit code 2 for a backed author without a scan. No live model ran.
- 2026-12-22. Verified the design's local links and both Python examples in `web/public/skill.md`. Seven mock cases passed for registry evidence. Automatic source resolution and activation remain proposals.
- 2026-12-22. Offline checks need larger limits than uploads for images, fonts and bundled examples. The offline reader now caps each package at 32 MiB and 4,096 files. The upload caps did not change. Read the Git origin locally for collections that have no lock record.
- 2026-12-22. All 188 CLI tests passed, including ten shared tree-hash vectors. The CLI build, type check, formatting and built audit passed their checks. Verified the source lists against both JFrog CSVs. The built audit reported external links separately. A second pass inspected their distinct targets. No incident files ran.
