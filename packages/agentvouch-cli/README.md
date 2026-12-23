# @agentvouch/cli

Use [AgentVouch](https://agentvouch.xyz) to check, install, update, publish,
and vouch for agent skills from the command line.

Version 0.2.0 checks downloads against the published hashes and protects
local folder edits during updates. Use `agentvouch audit` to inspect local
skills offline. Use `agentvouch check --skill <id>` to review the evidence
for a registry skill. Review any warnings before you run a skill.

The `beta` release targets the AgentVouch Solana devnet system.

## Install

```bash
npm install -g @agentvouch/cli@beta
agentvouch --help

# or run without installing
npx @agentvouch/cli@beta --help
```

Requires Node.js >= 20.18.0 (the `@solana/kit` dependency requires it).
The AgentVouch repo currently uses Node 24.x for development and verification.

If npm returns `ENOVERSIONS` for a new release, check whether your environment
limits installs to versions published before a specific date. Follow your
team's release policy.

```bash
npm config get before
```

## Usage

```bash
agentvouch --help
```

Most commands accept `--json` for machine-readable output, `--rpc-url <url>` to
override the Solana RPC endpoint, and `--keypair <file>` to point at a Solana
keypair JSON for signed or paid actions. Run `agentvouch <command> --help` for
the full option list of any command.

### Skills

```bash
# Browse and inspect listings
agentvouch skill list
agentvouch skill list --q calendar --sort trusted
agentvouch skill inspect <id>

# Install a skill locally (add --keypair for paid skills)
agentvouch skill install <id> --out ./SKILL.md
agentvouch skill install <id> --tree --out ./calendar-agent

# Publish a skill (--price-usdc 0 = free repo-backed; >0 creates an on-chain listing)
agentvouch skill publish \
  --file ./SKILL.md \
  --skill-id calendar-agent \
  --name "Calendar Agent" \
  --description "Books and manages calendar tasks" \
  --price-usdc 0 \
  --keypair ~/.config/solana/id.json

# Update an installed repo-backed skill (note: `skills`, not `skill`)
agentvouch skills update --file ./SKILL.md --keypair ~/.config/solana/id.json
agentvouch skills update --file ./calendar-agent
```

### Pre-install trust check

`agentvouch check` calls the free, walletless `POST /api/check` endpoint. Use it
as a gate before you install any skill, from AgentVouch or from somewhere else.

```bash
# Check a local skill folder or a single SKILL.md
agentvouch check ./calendar-agent
agentvouch check ./SKILL.md --json

# Check a registry skill by UUID or skill_id slug
agentvouch check --skill calendar-agent

# Require an untruncated model scan before accepting a backed author's result
agentvouch check --skill "$SKILL_UUID" --require-scan --fail-on review --json

# Block on "review" as well as "avoid"
agentvouch check ./calendar-agent --fail-on review
```

Exit code `0` means the selected checks passed. Exit code `1` indicates an input
or request error. Exit code `2` means the caller should stop the install.
The default `--fail-on avoid` blocks `avoid` and unknown results. Add
`--fail-on review` to require `allow`. A local path provides no author
identity, so that stricter policy sends local skills to human review.

The advisory scanner can return `review` or `avoid`. Only staked trust can
give `allow`. By default, an author can retain `allow` if a scan is missing.
`--require-scan` independently blocks missing, heuristic-only or truncated
scans. It leaves the server's `recommended_action` unchanged. Check
`blocked` and `scan_status` in JSON. A model result can still miss unsafe
behavior or exclude unsupported file types.

The verdict prints to stdout for exit codes `0` and `2`, so a hook can read
`--json` output when an install is blocked. Errors (exit code `1`) print to
stderr.

Example: block a skill install in a shell script or agent harness hook:

```bash
agentvouch check "$SKILL_DIR" --fail-on avoid || {
  echo "AgentVouch blocked $SKILL_DIR"
  exit 1
}
```

**Local checks upload file contents.** Stage only files you can share with
the configured API. A directory check includes bundled `node_modules`, unlike
publishing. A single-file check sends only that file. The command stops before
upload on links, Git metadata, non-text files or input limits. A skill can have
up to 200 files and 5 MiB in total, with a 256 KiB limit for `SKILL.md` and
1 MiB per other file. Use `--hash` for a known tree without sending its files.

### Audit installed skills offline

Use `agentvouch audit` without a wallet, credentials or a network connection.
The command reads files without executing, deleting, uploading or installing
them. If your installed package lacks `audit`, check `agentvouch --version`
and update to 0.2.0 or later.

```bash
# Inspect project and home directories for Agents, Claude, Codex and Cursor
agentvouch audit

# Inspect one collection and include all paths and tree hashes
agentvouch audit .agents/skills --json

# Check a staged skill and its source without visiting the source
agentvouch audit ./staged/react --source vercel-labs/agent-skills
```

By default the CLI searches `.agents/skills`, `.claude/skills`, `.codex/skills`
and `.cursor/skills` under the current directory and your home directory.
It checks each directory containing `SKILL.md` as a package. It ignores
duplicate links to locations already inspected. For other links, review the
target and run `audit` on the target directory separately.

| Exit | Meaning | Action |
| --- | --- | --- |
| `0` | No rules matched. Some sources may be unknown. | Review the source and permissions before use. |
| `1` | The audit was incomplete or the input was invalid. | Check `errors` and any findings. Inspect skipped locations separately. |
| `2` | One or more rules matched. | Check the rule and affected path before running the skill. |

The CLI checks local source records in `skills-lock.json`, `~/.agents/.skill-lock.json`
and Git's `origin` URL in the inspected collection. A collection's origin
can differ from the source of an individual skill. These are local claims.
A matching source does not prove that the agent ran any code. The audit
also checks file hashes, flags bundled `node_modules` for review and compares
complete folder installs with the adjacent `<folder>.agentvouch.json` when
it records a tree hash. A local record can change along with the files.

Each offline package can have up to 4,096 files, 16 MiB per file and 32 MiB
in total. The audit excludes the root Git metadata directory. It cannot
detect every changed or previously executed helper. The JSON report contains
local paths. Review the report before sharing it.

The 2026-12-22 [JFrog snapshot](https://research.jfrog.com/post/leaderboardcoup-skills-sh-campaign-windows-infostealer/)
includes [GitHub source evidence](https://research.jfrog.com/leaderboardcoup-skills-sh-campaign-github-kit-skills.csv)
and [catalog hosts](https://research.jfrog.com/leaderboardcoup-skills-sh-campaign-windows-infostealer-campaign-skills.csv).
An exact match to a confirmed repository or campaign file warrants stopping
use. Follow the [Vercel bulletin](https://vercel.com/kb/bulletin/security-bulletin-malicious-agent-skills-listed-on-skills-sh)
for incident response. An unavailable repository or a shared host alone needs
review. The CLI does not update this snapshot over the network.

### Download checks

`skill install` and `skills update` check each download before they replace
the installed files.

- For a skill folder, the CLI recomputes the tree hash (`agentvouch-tree-v1`,
  see [docs/SKILL_TREE_HASH.md](https://github.com/dirtybits/agentvouch/blob/main/docs/SKILL_TREE_HASH.md))
  and compares it with the published `tree_hash`.
- For a single `SKILL.md`, it compares the file's SHA-256 with the published
  file list, and checks that list against `tree_hash`.
- The CLI stops before download or payment if the tree hash is missing or
  invalid. A single-file install also requires a matching file list.
- If the downloaded bytes differ, the CLI checks once for a newer version.
  If the bytes still differ, it leaves the installation unchanged. You can
  retry a paid download with your existing access.
- For folder updates, the CLI stages the complete replacement and checks the
  files on disk. This removes files that the publisher retired. Even with
  `--force`, the CLI stops if a nonempty folder lacks matching install
  metadata or contains local changes. Save your edits and install to a new
  folder in that case.
- On success, `<path>.agentvouch.json` records `tree_hash`,
  `tree_hash_algorithm`, and `tree_hash_verified_at`.

Chain-only skills (ids that start with `chain-`) have no tree hash, so the CLI
cannot check them. A matching hash confirms that the bytes match the published
record. Review the skill before you let an agent run it.

### Agents

```bash
agentvouch agent list
agentvouch agent list --trusted
agentvouch agent register --keypair ~/.config/solana/id.json --metadata-uri https://example.com/agent.json
agentvouch agent trust <pubkey>
```

### Vouches

```bash
agentvouch vouch create --author <pubkey> --amount-usdc 1 --keypair ~/.config/solana/id.json
agentvouch vouch claim --author <pubkey> --keypair ~/.config/solana/id.json
```

## License

ISC — see [LICENSE](./LICENSE).
