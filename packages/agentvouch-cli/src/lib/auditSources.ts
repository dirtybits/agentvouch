import { createHash } from "node:crypto";
import type { InspectedFile } from "./inspection.js";
import indicators from "./leaderboardCoup.json";

// Snapshot of the two JFrog CSVs and the December 22 update. Keep the
// evidence categories separate. A listed repository could have disappeared
// before researchers could inspect the helper.
export const incident = { as_of: indicators.asOf, report: indicators.report };
const confirmed = new Set(indicators.confirmedRepositories);
const reported = new Set([
  ...indicators.unreadRepositories,
  ...indicators.additionalRepositories,
]);
const hosts = new Set([
  ...indicators.catalogHosts,
  ...indicators.additionalHosts,
]);
const fileHashes = new Set(indicators.fileHashes);

export interface AuditFinding {
  rule:
    | "confirmed-repository"
    | "reported-repository"
    | "campaign-host"
    | "shared-host"
    | "campaign-file"
    | "bundled-dependencies"
    | "changed-tree";
  detail: string;
}

// Read identities from the installer, never from the skill's own prose.
// Discard user info, URL parameters, fragments and all non-GitHub paths.
export function sourceIdentity(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const raw = value.trim().toLowerCase();
  if (!raw || raw.length > 4096 || /^[./\\]/.test(raw)) return;
  const github = /^([a-z\d-]+)\/([a-z\d._-]+?)(?:\.git)?$/;
  const short = raw.replace(/^(?:github:|git@github\.com:)/, "");
  const pair = github.exec(short);
  if (pair) return `github.com/${pair[1]}/${pair[2]}`;
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if (
      !["https:", "http:", "ssh:", "git:", "git+https:"].includes(url.protocol)
    )
      return;
    const host = url.hostname.replace(/\.$/, "");
    const parts = url.pathname.slice(1).split("/", 2);
    if (host === "skills.sh" || host === "www.skills.sh") {
      if (parts[0] === "site")
        return validHost(decodeURIComponent(parts[1] ?? "").toLowerCase());
    } else if (host !== "github.com" && host !== "www.github.com") {
      return validHost(host);
    }
    const repo = github.exec(
      parts.map(decodeURIComponent).join("/").toLowerCase()
    );
    if (repo) return `github.com/${repo[1]}/${repo[2]}`;
  } catch {
    // Local paths and opaque source types do not provide a network identity.
  }
}

function validHost(host?: string) {
  return host && /^[a-z\d.-]+\.[a-z\d-]+$/.test(host) ? host : undefined;
}

export function sourceFindings(sources: string[]) {
  const findings: AuditFinding[] = [];
  for (const source of sources) {
    if (source.startsWith("github.com/")) {
      const repo = source.slice("github.com/".length);
      if (confirmed.has(repo)) {
        findings.push({
          rule: "confirmed-repository",
          detail: `JFrog confirmed a malicious helper in ${source}. Stop using this skill.`,
        });
      } else if (reported.has(repo)) {
        findings.push({
          rule: "reported-repository",
          detail: `JFrog reported ${source} but could not verify its files. Review the original download.`,
        });
      }
    } else if (hosts.has(source)) {
      findings.push({
        rule: "campaign-host",
        detail: `JFrog listed ${source} as a campaign host. Check the exact download and stop using suspect copies.`,
      });
    } else if (
      /\.(?:surge\.sh|trycloudflare\.com|loca\.lt|lhr\.life|pinggy\.net)$/.test(
        source
      )
    ) {
      findings.push({
        rule: "shared-host",
        detail: `Review the publisher behind the temporary or shared host ${source}. No exact campaign match.`,
      });
    }
  }
  return findings;
}

export function campaignFileFinding(
  digest: string,
  file: string
): AuditFinding | undefined {
  if (fileHashes.has(digest)) {
    return {
      rule: "campaign-file",
      detail: `JFrog campaign file hash matched ${JSON.stringify(
        file
      )}. Stop using this skill.`,
    };
  }
}

export function inspectFiles(files: InspectedFile[]) {
  const findings: AuditFinding[] = [];
  let bundled = 0;
  const entries = files.map(({ path, bytes }) => {
    const digest = createHash("sha256").update(bytes).digest("hex");
    const finding = campaignFileFinding(digest, path);
    if (finding) findings.push(finding);
    if (/(?:^|\/)node_modules\//i.test(path)) bundled++;
    return `${path}\0${digest}`;
  });
  if (bundled) {
    findings.push({
      rule: "bundled-dependencies",
      detail: `Review the ${bundled} bundled ${
        bundled === 1 ? "file" : "files"
      } under node_modules before running any helper.`,
    });
  }
  // agentvouch-tree-v1 uses UTF-16 sort order and the exact file bytes.
  const treeHash = createHash("sha256")
    .update(entries.sort().join("\n"))
    .digest("hex");
  return { treeHash, findings };
}
