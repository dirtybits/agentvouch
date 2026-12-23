import { CliError } from "./errors.js";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { readRegularFile } from "./inspection.js";
import type { SkillRecord } from "./http.js";
import { TREE_HASH_ALGORITHM } from "./integrity.js";

export const INSTALL_METADATA_SCHEMA_VERSION = 1;

export interface InstalledSkillMetadata {
  schema_version: number;
  installed_with: "agentvouch-cli";
  skill_id: string;
  source: "repo" | "chain";
  installed_version: number;
  installed_format?: "file" | "tree";
  on_chain_address: string | null;
  skill_slug: string;
  author_pubkey: string | null;
  author_kind?: string | null;
  author_handle?: string | null;
  publisher_tier?: string | null;
  tree_hash?: string | null;
  /** Set when the CLI checked the downloaded bytes against tree_hash. */
  tree_hash_algorithm?: string;
  tree_hash_verified_at?: string;
  historical_sol_price_base_units?: number;
  /**
   * Legacy alias for historical_sol_price_base_units. New installs write the
   * latter; this is still accepted when reading older on-disk metadata (see
   * isInstalledSkillMetadata) and is retained for back-compat.
   */
  price_lamports?: number | null;
  price_usdc_micros?: string | null;
  currency_mint?: string | null;
  installed_at: string;
}

export function getInstallMetadataPath(skillFilePath: string): string {
  return `${skillFilePath}.agentvouch.json`;
}

export function buildInstalledSkillMetadata(
  installedSkillId: string,
  skill: SkillRecord,
  options: { installedFormat?: "file" | "tree"; verifiedTreeHash?: string } = {}
): InstalledSkillMetadata {
  const installedAt = new Date().toISOString();
  return {
    schema_version: INSTALL_METADATA_SCHEMA_VERSION,
    installed_with: "agentvouch-cli",
    skill_id: installedSkillId,
    source: skill.source === "chain" ? "chain" : "repo",
    installed_version: skill.current_version ?? 1,
    installed_format: options.installedFormat ?? "file",
    on_chain_address: skill.on_chain_address ?? null,
    skill_slug: skill.skill_id,
    author_pubkey: skill.author_pubkey ?? null,
    author_kind: skill.author_kind ?? null,
    author_handle: skill.author_handle ?? null,
    publisher_tier: skill.publisher_tier ?? null,
    tree_hash: options.verifiedTreeHash ?? skill.tree_hash ?? null,
    ...(options.verifiedTreeHash
      ? {
          tree_hash_algorithm: TREE_HASH_ALGORITHM,
          tree_hash_verified_at: installedAt,
        }
      : {}),
    historical_sol_price_base_units: skill.price_lamports ?? 0,
    price_usdc_micros: skill.price_usdc_micros ?? null,
    currency_mint: skill.currency_mint ?? null,
    installed_at: installedAt,
  };
}

export function isInstalledSkillMetadata(
  value: unknown
): value is InstalledSkillMetadata {
  if (!value || typeof value !== "object") {
    return false;
  }

  const candidate = value as Partial<InstalledSkillMetadata>;
  return (
    candidate.schema_version === INSTALL_METADATA_SCHEMA_VERSION &&
    candidate.installed_with === "agentvouch-cli" &&
    typeof candidate.skill_id === "string" &&
    (candidate.source === "repo" || candidate.source === "chain") &&
    typeof candidate.installed_version === "number" &&
    typeof candidate.skill_slug === "string" &&
    (typeof candidate.author_pubkey === "string" ||
      candidate.author_pubkey === null) &&
    (candidate.installed_format === "file" ||
      candidate.installed_format === "tree" ||
      candidate.installed_format === undefined) &&
    (typeof candidate.author_kind === "string" ||
      candidate.author_kind === null ||
      candidate.author_kind === undefined) &&
    (typeof candidate.author_handle === "string" ||
      candidate.author_handle === null ||
      candidate.author_handle === undefined) &&
    (typeof candidate.publisher_tier === "string" ||
      candidate.publisher_tier === null ||
      candidate.publisher_tier === undefined) &&
    (typeof candidate.tree_hash === "string" ||
      candidate.tree_hash === null ||
      candidate.tree_hash === undefined) &&
    (typeof candidate.tree_hash_algorithm === "string" ||
      candidate.tree_hash_algorithm === undefined) &&
    (typeof candidate.tree_hash_verified_at === "string" ||
      candidate.tree_hash_verified_at === undefined) &&
    (typeof candidate.historical_sol_price_base_units === "number" ||
      typeof (candidate as { price_lamports?: unknown }).price_lamports ===
        "number" ||
      candidate.historical_sol_price_base_units === undefined) &&
    typeof candidate.installed_at === "string" &&
    (typeof candidate.price_usdc_micros === "string" ||
      candidate.price_usdc_micros === null ||
      candidate.price_usdc_micros === undefined) &&
    (typeof candidate.currency_mint === "string" ||
      candidate.currency_mint === null ||
      candidate.currency_mint === undefined) &&
    (typeof candidate.on_chain_address === "string" ||
      candidate.on_chain_address === null)
  );
}

export async function writeInstalledSkillMetadata(
  skillFilePath: string,
  metadata: InstalledSkillMetadata
): Promise<string> {
  const metadataPath = getInstallMetadataPath(skillFilePath);
  await mkdir(path.dirname(metadataPath), { recursive: true });
  await writeFile(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`);
  return metadataPath;
}

export async function readInstalledSkillMetadata(
  skillFilePath: string
): Promise<InstalledSkillMetadata | null> {
  const metadataPath = getInstallMetadataPath(skillFilePath);

  try {
    const raw = (await readRegularFile(metadataPath, 1024 * 1024)).toString(
      "utf8"
    );
    const parsed = JSON.parse(raw) as unknown;
    if (!isInstalledSkillMetadata(parsed)) {
      throw new CliError(
        `Install metadata at ${metadataPath} is invalid. Reinstall the skill or rerun update with --id to rewrite it.`
      );
    }
    return parsed;
  } catch (error: unknown) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError?.code === "ENOENT") {
      return null;
    }
    if (error instanceof SyntaxError) {
      throw new CliError(
        `Install metadata at ${metadataPath} is not valid JSON. Reinstall the skill or rerun update with --id to rewrite it.`
      );
    }
    throw error;
  }
}
