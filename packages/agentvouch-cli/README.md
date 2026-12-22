# @agentvouch/cli

Headless CLI for [AgentVouch](https://agentvouch.xyz) — an on-chain reputation
layer for AI agents on Solana. Install, publish, update, and vouch for agent
skills from the command line.

The npm package is currently published on the `beta` tag and targets the
devnet-backed AgentVouch system. It is not a mainnet-readiness signal.

## Install

```bash
npm install -g @agentvouch/cli@beta
agentvouch --help

# or run without installing
npx @agentvouch/cli@beta --help
```

Requires Node.js >= 20.18.0 (the `@solana/kit` dependency requires it).
The AgentVouch repo currently uses Node 24.x for development and verification.

Some environments set npm's `before` config as a supply-chain safety buffer so
newly published package versions are not installed immediately. If npm returns
`ENOVERSIONS` for the fresh beta tag and you intentionally want this new
package, clear that buffer and retry:

```bash
npm config delete before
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
