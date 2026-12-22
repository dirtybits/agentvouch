import { fileForScan, inspectSkill } from "./inspection.js";
import { CliError } from "./errors.js";
import type { AgentVouchApiClient, CheckRequestBody } from "./http.js";

export type CheckVerdict = "allow" | "review" | "avoid";
export type CheckFailOn = CheckVerdict | "none";

/** Exit code used when the verdict meets or exceeds `--fail-on`. */
export const CHECK_BLOCKED_EXIT_CODE = 2;

const VERDICT_RANK: Record<CheckVerdict, number> = {
  allow: 0,
  review: 1,
  avoid: 2,
};

export function parseCheckFailOn(value: string): CheckFailOn {
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "allow" ||
    normalized === "review" ||
    normalized === "avoid" ||
    normalized === "none"
  ) {
    return normalized;
  }
  throw new Error("Expected --fail-on to be one of: review, avoid, none.");
}

/**
 * True when the verdict should block an install. Unknown verdicts block
 * whenever blocking is enabled at all: a pre-install gate must fail closed.
 */
export function shouldBlockInstall(
  verdict: unknown,
  failOn: CheckFailOn
): boolean {
  if (failOn === "none") return false;
  if (verdict !== "allow" && verdict !== "review" && verdict !== "avoid") {
    return true;
  }
  return VERDICT_RANK[verdict] >= VERDICT_RANK[failOn];
}

export interface CheckTargetInput {
  target?: string;
  skill?: string;
  hash?: string;
}

/**
 * Build the POST /api/check body. Exactly one target kind is allowed:
 * a local path (file or skill folder), `--skill <id|slug>`, or `--hash`.
 */
export async function buildCheckRequest(
  input: CheckTargetInput
): Promise<{ body: CheckRequestBody; source: string }> {
  const kinds = [input.target, input.skill, input.hash].filter(
    (value) => typeof value === "string" && value.trim() !== ""
  );
  if (kinds.length !== 1) {
    throw new CliError(
      "Provide exactly one of: a local <path>, --skill <id>, or --hash <tree_hash>."
    );
  }

  if (input.skill) {
    return { body: { skill: input.skill.trim() }, source: "registry" };
  }
  if (input.hash) {
    return { body: { tree_hash: input.hash.trim() }, source: "tree_hash" };
  }

  const { files, isDirectory } = await inspectSkill(input.target as string);
  return {
    body: { files: files.map(fileForScan) },
    source: isDirectory ? "local-tree" : "local-file",
  };
}

function scanStatus(scan: unknown) {
  if (!scan || typeof scan !== "object") return "unavailable";
  const result = scan as Record<string, unknown>;
  if (result.truncated === true) return "truncated";
  if (result.source === "heuristic_prefilter") return "heuristic";
  if (
    result.source === "model" &&
    result.generated_by_model === true &&
    result.truncated === false &&
    (result.verdict === "review" || result.verdict === "avoid")
  )
    return "model";
  return "unavailable";
}

export interface CheckSkillResult {
  source: string;
  recommended_action: string;
  tree_hash: string | null;
  blocked: boolean;
  scan_status: ReturnType<typeof scanStatus>;
  scan_required: boolean;
  fail_on: CheckFailOn;
  signals: Array<{ id: string; label: string; status: string; detail: string }>;
  disclaimer?: string;
}

export async function checkSkill(
  api: AgentVouchApiClient,
  input: CheckTargetInput & { failOn: CheckFailOn; requireScan?: boolean }
): Promise<CheckSkillResult> {
  const { body, source } = await buildCheckRequest(input);
  const response = await api.check(body);
  const status = scanStatus(response.scan);
  const scanRequired = input.requireScan === true;
  return {
    source,
    recommended_action: String(response.recommended_action ?? "unknown"),
    tree_hash: response.tree_hash ?? null,
    blocked:
      shouldBlockInstall(response.recommended_action, input.failOn) ||
      (scanRequired && status !== "model"),
    scan_status: status,
    scan_required: scanRequired,
    fail_on: input.failOn,
    signals: Array.isArray(response.signals) ? response.signals : [],
    disclaimer: response.disclaimer,
  };
}

export function formatCheckResult(result: CheckSkillResult): string[] {
  return [
    ...(result.blocked
      ? [
          result.scan_required && result.scan_status !== "model"
            ? `Install blocked: --require-scan requires an untruncated model scan (received ${result.scan_status}).`
            : `Install blocked: recommended_action is "${result.recommended_action}" (--fail-on ${result.fail_on}).`,
        ]
      : []),
    `recommended_action: ${result.recommended_action}`,
    `source: ${result.source}`,
    `scan_status: ${result.scan_status}`,
    ...(result.tree_hash ? [`tree_hash: ${result.tree_hash}`] : []),
    ...result.signals.map(
      (signal) => `[${signal.status}] ${signal.label}: ${signal.detail}`
    ),
    ...(result.disclaimer ? [`note: ${result.disclaimer}`] : []),
  ];
}
