import { lstat, opendir, readlink } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import {
  incident,
  inspectFiles,
  sourceFindings,
  sourceIdentity,
  type AuditFinding,
} from "./auditSources.js";
import { CliError, getErrorMessage } from "./errors.js";
import { inspectSkill, readRegularFile } from "./inspection.js";
import {
  getInstallMetadataPath,
  isInstalledSkillMetadata,
} from "./metadata.js";

const AGENT_DIRS = [".agents", ".claude", ".codex", ".cursor"];
const MAX_DISCOVERY_ENTRIES = 25_000;
const MAX_DISCOVERY_DEPTH = 12;

interface AuditEntry {
  directory: string;
  sources: string[];
  git_origin: string | null;
  tree_hash: string | null;
  installed_tree_hash: string | null;
  findings: AuditFinding[];
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

async function exists(file: string) {
  try {
    await lstat(file);
    return true;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

// Project skills-lock.json and global .agents/.skill-lock.json both key
// entries by skill name. A lock records origin claims, never ownership.
async function readSources(lockFile: string) {
  const sources = new Map<string, string[]>();
  if (!(await exists(lockFile))) return sources;
  const bytes = await readRegularFile(lockFile, 2 * 1024 * 1024);
  let skills;
  try {
    skills = JSON.parse(bytes.toString("utf8"))?.skills;
  } catch {
    throw new CliError("Invalid skill lock JSON.");
  }
  if (!skills || typeof skills !== "object" || Array.isArray(skills)) {
    throw new CliError("Missing skills object in the lock file.");
  }
  for (const [name, entry] of Object.entries(skills)) {
    if (!entry || typeof entry !== "object") continue;
    const fields = entry as Record<string, unknown>;
    const identities = [fields.sourceUrl, fields.source].map(sourceIdentity);
    sources.set(
      name,
      identities.filter((s): s is string => Boolean(s))
    );
  }
  return sources;
}

function lockFor(directory: string, home: string) {
  // An explicit target may be either the skills directory or one skill in it.
  const collection =
    path.basename(directory) === "skills" ? directory : path.dirname(directory);
  const agent = path.dirname(collection);
  if (
    path.basename(collection) === "skills" &&
    AGENT_DIRS.includes(path.basename(agent))
  ) {
    const base = path.dirname(agent);
    return base === home
      ? path.join(home, ".agents", ".skill-lock.json")
      : path.join(base, "skills-lock.json");
  }
  return path.join(directory, "skills-lock.json");
}

// Read only the standard origin URL field. Never invoke Git, load include
// files, follow a gitdir pointer or echo the config (which may hold secrets).
async function gitOrigin(directory: string) {
  const git = path.join(directory, ".git");
  if (!(await exists(git)) || !(await lstat(git)).isDirectory()) return;
  const config = path.join(git, "config");
  if (!(await exists(config))) return;
  const data = await readRegularFile(config, 256 * 1024);
  let inOrigin = false;
  for (const line of data.toString("utf8").split(/\r?\n/)) {
    if (line.trimStart().startsWith("[")) {
      inOrigin = /^\s*\[remote\s+"origin"\]\s*$/i.test(line);
    } else if (inOrigin) {
      const match = /^\s*url\s*=\s*(.*)$/i.exec(line);
      if (match) return sourceIdentity(match[1].trim().replace(/^"|"$/g, ""));
    }
  }
}

// A sidecar is only a local comparison point. It may have changed too.
async function installedTreeHash(directory: string) {
  const sidecar = getInstallMetadataPath(directory);
  if (!(await exists(sidecar))) return null;
  const data = await readRegularFile(sidecar, 64 * 1024);
  let record: unknown;
  try {
    record = JSON.parse(data.toString("utf8"));
  } catch {
    throw new CliError("Invalid AgentVouch install metadata JSON.");
  }
  if (!isInstalledSkillMetadata(record))
    throw new CliError("Invalid AgentVouch install metadata.");
  if (record.installed_format !== "tree" || !record.tree_hash) return null;
  if (!/^[a-f0-9]{64}$/.test(record.tree_hash))
    throw new CliError("Invalid installed tree hash.");
  return record.tree_hash;
}

export async function auditSkills(
  options: {
    directory?: string;
    source?: string;
    cwd?: string;
    home?: string;
  } = {}
) {
  const home = path.resolve(options.home ?? homedir());
  const cwd = path.resolve(options.cwd ?? process.cwd());
  const explicit = options.directory
    ? path.resolve(cwd, options.directory)
    : null;
  const source = sourceIdentity(options.source);
  if (options.source !== undefined && (!source || !explicit)) {
    throw new CliError(
      "Use --source with a single skill directory and a repository or source URL."
    );
  }
  const roots = explicit
    ? [explicit]
    : [...new Set([cwd, home])].flatMap((base) =>
        AGENT_DIRS.map((agent) => path.join(base, agent, "skills"))
      );
  const skills: AuditEntry[] = [];
  const errors: Array<{ path: string; message: string }> = [];
  const locks = new Map<string, Map<string, string[]>>();
  const links = new Map<string, string>();
  const visited = new Set<string>();
  let entries = 0;

  async function inspect(
    directory: string,
    lock: Map<string, string[]>,
    origin?: string
  ) {
    const sources = new Set(lock.get(path.basename(directory)));
    if (source) sources.add(source);
    const result: AuditEntry = {
      directory,
      sources: [...sources],
      git_origin: origin ?? null,
      tree_hash: null,
      installed_tree_hash: null,
      findings: sourceFindings([
        ...sources,
        ...(origin && !sources.has(origin) ? [origin] : []),
      ]),
    };
    skills.push(result);
    const { files } = await inspectSkill(directory, "audit");
    const local = inspectFiles(files);
    result.tree_hash = local.treeHash;
    result.findings.push(...local.findings);
    result.installed_tree_hash = await installedTreeHash(directory);
    if (
      result.installed_tree_hash &&
      result.tree_hash !== result.installed_tree_hash
    ) {
      result.findings.push({
        rule: "changed-tree",
        detail:
          "Files differ from the AgentVouch install record. Review the changes before use.",
      });
    }
  }

  async function visit(
    directory: string,
    lock: Map<string, string[]>,
    depth: number,
    inheritedOrigin?: string
  ) {
    if (visited.has(directory)) return;
    try {
      const info = await lstat(directory);
      if (info.isSymbolicLink()) {
        links.set(
          directory,
          path.resolve(path.dirname(directory), await readlink(directory))
        );
        return;
      }
      if (!info.isDirectory())
        throw new CliError("Expected a skill directory.");
      if (depth > MAX_DISCOVERY_DEPTH)
        throw new CliError("Skill search depth exceeded.");
      visited.add(directory);
      let origin = inheritedOrigin;
      try {
        origin = (await gitOrigin(directory)) ?? inheritedOrigin;
      } catch (error) {
        errors.push({ path: directory, message: getErrorMessage(error) });
      }
      if (await exists(path.join(directory, "SKILL.md"))) {
        await inspect(directory, lock, origin);
        return;
      }
      if (source)
        throw new CliError(
          "--source requires a single skill directory with SKILL.md."
        );
      for await (const entry of await opendir(directory)) {
        if (++entries > MAX_DISCOVERY_ENTRIES)
          throw new CliError("Skill search entry limit exceeded.");
        if (entry.name === ".git" || entry.name === "node_modules") continue;
        if (entry.isDirectory() || entry.isSymbolicLink()) {
          await visit(
            path.join(directory, entry.name),
            lock,
            depth + 1,
            origin
          );
        }
      }
    } catch (error) {
      errors.push({ path: directory, message: getErrorMessage(error) });
    }
  }

  for (const root of roots) {
    const lockFile = lockFor(root, home);
    try {
      if (!explicit && !(await exists(root))) continue;
      if ((await lstat(root)).isSymbolicLink()) {
        await visit(root, new Map(), 0);
        continue;
      }
      if (!locks.has(lockFile)) {
        try {
          locks.set(lockFile, await readSources(lockFile));
        } catch (error) {
          errors.push({ path: lockFile, message: getErrorMessage(error) });
          locks.set(lockFile, new Map());
        }
      }
      await visit(root, locks.get(lockFile)!, 0);
    } catch (error) {
      errors.push({ path: root, message: getErrorMessage(error) });
    }
  }
  for (const [link, destination] of links) {
    if (!visited.has(destination))
      errors.push({
        path: link,
        message: "Link skipped. Audit its target separately.",
      });
  }
  skills.sort((a, b) => a.directory.localeCompare(b.directory));
  if (!skills.length && !errors.length)
    throw new CliError(
      "No skills found. Specify a directory containing installed skills."
    );
  const flagged = skills.filter((skill) => skill.findings.length > 0).length;
  const unknown = skills.filter(
    (skill) => skill.sources.length === 0 && !skill.git_origin
  ).length;
  return {
    incident,
    skills,
    errors,
    summary: {
      discovered: skills.length,
      inspected: skills.filter((skill) => skill.tree_hash).length,
      flagged,
      unknown_source: unknown,
    },
    exit_code: errors.length ? 1 : flagged ? 2 : 0,
    disclaimer:
      "Local evidence only. An unknown source or no matches cannot establish safety. A match does not prove execution.",
  };
}

export function formatAudit(result: Awaited<ReturnType<typeof auditSkills>>) {
  const { summary } = result;
  return [
    `Inspected ${summary.inspected}/${summary.discovered} skills offline. Flagged ${summary.flagged}. Unknown source for ${summary.unknown_source}.`,
    ...result.skills
      .filter((skill) => skill.findings.length)
      .flatMap((skill) => [
        JSON.stringify(skill.directory),
        ...skill.findings.map((finding) => `  - ${finding.detail}`),
      ]),
    ...result.errors.map(
      (error) =>
        `Incomplete: ${JSON.stringify(error.path)} — ${JSON.stringify(
          error.message
        )}`
    ),
    `Indicators as of ${incident.as_of}: ${incident.report}`,
    result.disclaimer,
  ];
}
