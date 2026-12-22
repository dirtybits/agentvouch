# Check an external skill before installation

**Installer design, 2026-12-22.** A team can use skills.sh for discovery and
still require approval of the publisher and the exact files. An attacker who
copies a name must start without that approval.

## What exists

The [AgentVouch CLI](../packages/agentvouch-cli/README.md) sends local text,
a registry identifier or a known tree hash to `POST /api/check`. Use the
repository build until the installed CLI lists the flags in `check --help`.

```sh
agentvouch check --skill "$SKILL_UUID" --require-scan --fail-on review --json
```

This policy requires both an `allow` recommendation and an untruncated model
scan. A cached model scan qualifies. A heuristic result does not. The check
cannot guarantee that the model understood every file. The caller must stop
on any nonzero exit, including request errors.

The check does not intercept another installer. The following source
resolution, policy and activation steps are proposed for an installer or CI
integration. They do not change `recommended_action`.

## Resolve the source outside the agent

Use a trusted process. Stage the package outside directories the agent loads.
Keep the approval policy outside the package and the agent's writable workspace.
Do not execute installation scripts, import dependencies or interpret the
instructions in `SKILL.md` during staging.

| Input | Record before opening the skill | When to stop |
| --- | --- | --- |
| skills.sh listing | Resolve the backing GitHub repository or catalog. Record its full origin, skill path and selected version. | The origin differs from the approved source, including after redirects. |
| GitHub repository | Resolve the expected owner and repository, immutable commit and skill subdirectory. | The repository identity, path or approved commit differs. A moving branch alone cannot identify a release. |
| Local directory or archive | Use a team-approved fingerprint or a signed release record obtained separately. Store the local path only on the device. | A copied name, local lock file or unverified author claim is the only evidence. |

For network sources, use an approved fetcher with size limits and no workspace
credentials. Check each redirect and destination against the network policy.
Reject links, special files, duplicate paths and paths that escape the staging
directory. Lock the staged files against modification.

## Check the exact files

1. Compute the [tree hash](SKILL_TREE_HASH.md) over every file path and byte,
   including bundled dependencies. Compare it with the independently approved
   value. A digest from the download host alone cannot establish approval.
2. Check the local files and source against known incident evidence. Record
   skipped files, inaccessible paths, size limits and unsupported formats.
   Incomplete inspection must stop automatic installation.
3. For a registered skill, look up its UUID. Check the registered author
   against the approved publisher. Require the registry and scan result to
   refer to the staged tree hash. A matching hash can appear under multiple
   authors. Never infer ownership from a hash lookup alone.
4. Keep private packages local. For public text packages, upload contents
   only if policy permits. A local content check carries no author identity.
   Do not substitute a caller-supplied wallet, display name or install count.

## Decide before activation

Apply the first matching row. These decisions belong to the installer.

| Evidence | Installer action |
| --- | --- |
| Known malicious file, `avoid`, altered approved files or wrong publisher | Stop. Keep the staged files outside the agent's search path. |
| Missing approval, source change, incomplete inspection, unavailable API, `unknown`, `review` or missing required scan | Pause. Show the source, exact changes and missing evidence for human review. |
| All required checks pass | Verify the staged bytes again. Activate that directory atomically without fetching another copy. |

Record the source, commit if available, relative path, tree hash, check time,
scan version and policy decision. Keep this record outside the package.
Recheck every update and alert on new reports for installed versions.
Never delete a user's skill automatically.

Approval does not grant tool permissions. The host must separately restrict
commands, file access, credentials and network destinations. For example, a
workspace check needs no browser cookies. Apply these restrictions to later
instructions from web pages, issues and tool output too.

## Acceptance cases for an installer

- A skill with the approved name and a different owner stops before activation.
- A changed dependency invalidates approval even if `SKILL.md` is unchanged.
- An author with backing and a missing scan cannot meet the strict CLI policy.
- A package changed after review fails the final comparison. No second download occurs.
- An approved skill cannot grant itself permission to run a script or read a token.

The [JFrog investigation](https://research.jfrog.com/post/leaderboardcoup-skills-sh-campaign-windows-infostealer/)
documents lookalike sources and bundled helpers. The [Vercel bulletin](https://vercel.com/kb/bulletin/security-bulletin-malicious-agent-skills-listed-on-skills-sh)
explains how to check an installation. [Anthropic's guidance](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/enterprise)
covers tool access and review of bundled code.
