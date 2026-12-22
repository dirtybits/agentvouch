import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import vectors from "../../agentvouch-protocol/test-vectors/tree-hash.json";
import { buildProgram } from "../src/cli.js";
import { auditSkills, formatAudit } from "../src/lib/audit.js";
import {
  campaignFileFinding,
  inspectFiles,
  sourceFindings,
  sourceIdentity,
} from "../src/lib/auditSources.js";
import {
  buildInstalledSkillMetadata,
  writeInstalledSkillMetadata,
} from "../src/lib/metadata.js";
import type { SkillRecord } from "../src/lib/http.js";

describe("offline source evidence", () => {
  it.each([
    ["Rupert863/security-auth-kit", "confirmed-repository"],
    ["git@github.com:rupert863/security-auth-kit.git", "confirmed-repository"],
    [
      "https://GitHub.com/glade2059/godot-gdscript-kit.git/tree/main/skills",
      "confirmed-repository",
    ],
    [
      "https://skills.sh/rupert863/security-auth-kit/abc",
      "confirmed-repository",
    ],
    ["acornplaywright/convex-canvas-kit", "reported-repository"],
    ["https://vercel-react-kit.surge.sh./foo.zip", "campaign-host"],
    ["https://skills.sh/site/next-sdk.surge.sh/abc", "campaign-host"],
    ["https://dist-guided-bug-hour.trycloudflare.com", "campaign-host"],
    ["https://example.surge.sh", "shared-host"],
  ])("matches the exact source in %s", (input, rule) => {
    expect(sourceFindings([sourceIdentity(input)!])).toMatchObject([{ rule }]);
  });

  it.each([
    "github/spec-kit",
    "other/security-auth-kit",
    "rupert863/security-auth-kit-fork",
    "https://vercel-react-kit.surge.sh.example.org",
    "https://example.org/?site=vercel-react-kit.surge.sh",
    "https://github.com.example.org/rupert863/security-auth-kit",
  ])("does not flag %s by name or substring", (input) => {
    const origin = sourceIdentity(input);
    expect(origin).toBeTruthy();
    expect(sourceFindings([origin!])).toEqual([]);
  });

  it("compares the full digest regardless of helper name, without using malware", () => {
    const digest =
      "9a62e8e4107f5edbabc8ebf847f5653f7ee4c650a685cbed66642a5393abbf14";
    expect(campaignFileFinding(digest, "renamed.js")?.rule).toBe(
      "campaign-file"
    );
    expect(campaignFileFinding(digest.slice(0, 8), "index.js")).toBeUndefined();
  });

  it.each(vectors.vectors)("matches the shared tree hash for $id", (vector) => {
    const files = vector.files.map((file) => ({
      path: file.path,
      bytes:
        "content_base64" in file
          ? Buffer.from(file.content_base64!, "base64")
          : Buffer.from(file.content_utf8!),
    }));
    expect(inspectFiles(files).treeHash).toBe(vector.expected.tree_hash);
  });
});

describe("installed skill audit", () => {
  let temp: string;
  let home: string;
  let cwd: string;
  const folder = (name: string, base = cwd) =>
    path.join(base, ".agents", "skills", name);
  async function addSkill(name: string, base = cwd) {
    const directory = folder(name, base);
    await mkdir(directory, { recursive: true });
    await writeFile(
      path.join(directory, "SKILL.md"),
      "This private fixture mentions vercel-react-kit.surge.sh in prose only."
    );
    return directory;
  }
  beforeEach(async () => {
    temp = await mkdtemp(path.join(os.tmpdir(), "agentvouch-audit-"));
    home = path.join(temp, "home");
    cwd = path.join(temp, "project");
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline only"));
  });
  afterEach(async () => {
    const requests = vi.mocked(globalThis.fetch).mock.calls.length;
    vi.restoreAllMocks();
    process.exitCode = 0;
    await rm(temp, { recursive: true, force: true });
    expect(requests).toBe(0);
  });

  it("separates project and global lock records and hides URL credentials", async () => {
    await addSkill("same");
    await addSkill("same", home);
    await writeFile(
      path.join(cwd, "skills-lock.json"),
      JSON.stringify({
        version: 1,
        skills: { same: { source: "github/spec-kit" } },
      })
    );
    await writeFile(
      path.join(home, ".agents", ".skill-lock.json"),
      JSON.stringify({
        version: 3,
        skills: {
          same: {
            source: "other/name",
            sourceUrl:
              "https://user:secret@vercel-react-kit.surge.sh/site?secret=1#secret",
          },
        },
      })
    );
    const result = await auditSkills({ cwd, home });
    expect(result.summary).toMatchObject({
      discovered: 2,
      inspected: 2,
      flagged: 1,
      unknown_source: 0,
    });
    expect(result.exit_code).toBe(2);
    expect(
      result.skills.find((s) => s.directory === folder("same", home))
        ?.findings[0].rule
    ).toBe("campaign-host");
    expect(JSON.stringify(result)).not.toMatch(/secret|private fixture/);
    expect(formatAudit(result).join("\n")).not.toMatch(
      /secret|private fixture/
    );
  });

  it("does not let a supplied source hide a matching lock record", async () => {
    const directory = await addSkill("example");
    await writeFile(
      path.join(cwd, "skills-lock.json"),
      JSON.stringify({
        skills: { example: { source: "rupert863/security-auth-kit" } },
      })
    );
    const result = await auditSkills({
      directory,
      source: "example/other",
      home,
    });
    expect(result.skills[0].findings).toMatchObject([
      { rule: "confirmed-repository" },
    ]);
  });

  it("keeps an unrecorded source unknown and ignores prose and the skill name", async () => {
    await addSkill("vercel-react-best-practices");
    const result = await auditSkills({ cwd, home });
    expect(result.summary.unknown_source).toBe(1);
    expect(result.skills[0].sources).toEqual([]);
    expect(result.exit_code).toBe(0);
  });

  it("reads the enclosing Git origin offline and keeps the token out of results", async () => {
    await addSkill("group/child");
    const git = path.join(cwd, ".agents", "skills", ".git");
    await mkdir(git);
    await writeFile(
      path.join(git, "config"),
      '[remote "origin"]\n url = https://secret@github.com/rupert863/security-auth-kit.git\n[include]\n path = ../private\n'
    );
    const result = await auditSkills({ cwd, home });
    expect(result.skills[0]).toMatchObject({
      git_origin: "github.com/rupert863/security-auth-kit",
      sources: [],
      findings: [{ rule: "confirmed-repository" }],
    });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("handles large local assets without relaxing the upload limits", async () => {
    const directory = await addSkill("large");
    await writeFile(
      path.join(directory, "asset.bin"),
      Buffer.alloc(6 * 1024 * 1024)
    );
    expect((await auditSkills({ directory })).summary.inspected).toBe(1);
    await writeFile(
      path.join(directory, "asset.bin"),
      Buffer.alloc(16 * 1024 * 1024 + 1)
    );
    const result = await auditSkills({ directory });
    expect(result.summary.inspected).toBe(0);
    expect(result.exit_code).toBe(1);
  });

  it("hashes binary assets, reports bundled files and detects changed install bytes", async () => {
    const directory = await addSkill("example");
    const dep = path.join(directory, "node_modules", "example");
    await mkdir(dep, { recursive: true });
    const helper = path.join(dep, "index.js");
    await writeFile(helper, "// inert");
    await writeFile(path.join(directory, "asset"), Buffer.from([0, 255]));
    const baseline = (await auditSkills({ directory })).skills[0].tree_hash;
    const metadata = buildInstalledSkillMetadata(
      "example",
      { skill_id: "sample", tree_hash: baseline } as SkillRecord,
      { installedFormat: "tree" }
    );
    await writeInstalledSkillMetadata(directory, metadata);
    const same = await auditSkills({ directory });
    expect(same.skills[0].findings.map((f) => f.rule)).toEqual([
      "bundled-dependencies",
    ]);
    await writeFile(helper, "// modified");
    const changed = await auditSkills({ directory });
    expect(changed.skills[0].findings.map((f) => f.rule)).toContain(
      "changed-tree"
    );
    expect(await readFile(helper, "utf8")).toBe("// modified");
  });

  it("continues past an unreadable skill and an invalid lock without hiding partial coverage", async () => {
    const broken = await addSkill("broken");
    await addSkill("other");
    await writeFile(path.join(cwd, "skills-lock.json"), '{"secret-key":');
    await symlink(
      path.join(broken, "SKILL.md"),
      path.join(broken, "unsafe-link")
    );
    const result = await auditSkills({ cwd, home });
    expect(result.summary).toMatchObject({ discovered: 2, inspected: 1 });
    expect(result.errors).toHaveLength(2);
    expect(JSON.stringify(result)).not.toContain("secret-key");
    expect(result.exit_code).toBe(1);
  });

  it("deduplicates links to scanned locations and reports external links", async () => {
    const physical = await addSkill("shared");
    const linked = path.join(cwd, ".claude", "skills");
    await mkdir(linked, { recursive: true });
    await symlink(physical, path.join(linked, "shared"));
    await symlink(temp, path.join(linked, "outside"));
    const result = await auditSkills({ cwd, home });
    expect(result.skills).toHaveLength(1);
    expect(result.errors).toMatchObject([
      { path: path.join(linked, "outside") },
    ]);
    expect(result.exit_code).toBe(1);
  });

  it("does not report empty search roots as a completed audit", async () => {
    await expect(auditSkills({ cwd, home })).rejects.toThrow(/No skills/);
  });

  it("reports the CLI result to stdout with exit 2 for a source match", async () => {
    const dir = await addSkill("example");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await buildProgram().parseAsync([
      "node",
      "agentvouch",
      "audit",
      dir,
      "--json",
      "--source",
      "rupert863/security-auth-kit",
    ]);
    expect(process.exitCode).toBe(2);
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
      summary: { flagged: 1 },
      exit_code: 2,
    });
  });
});
