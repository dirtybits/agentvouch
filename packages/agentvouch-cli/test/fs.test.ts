import { mkdtemp, readFile, readdir, rename, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { prepareInstall } from "../src/lib/fs.js";
import { treeHashFromFiles } from "../src/lib/integrity.js";
import {
  getInstallMetadataPath,
  type InstalledSkillMetadata,
} from "../src/lib/metadata.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs/promises")>();
  return { ...fs, rename: vi.fn(fs.rename) };
});

it("restores the original folder and metadata if the metadata rename fails", async ({
  onTestFinished,
}) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "agentvouch-rollback-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const target = path.join(dir, "fixture");
  const metadataPath = getInstallMetadataPath(target);

  async function installVersion(version: number) {
    const file = {
      path: "SKILL.md",
      content: Buffer.from(`Version ${version}`),
    };
    const metadata: InstalledSkillMetadata = {
      schema_version: 1,
      installed_with: "agentvouch-cli",
      skill_id: "test-skill",
      source: "repo",
      installed_version: version,
      installed_format: "tree",
      on_chain_address: null,
      skill_slug: "fixture",
      author_pubkey: null,
      installed_at: new Date().toISOString(),
      tree_hash: treeHashFromFiles([{ path: file.path, bytes: file.content }]),
    };
    const writeInstall = await prepareInstall(
      target,
      metadata.skill_id,
      true,
      true
    );
    await writeInstall([file], metadata);
  }

  await installVersion(1);
  const previousMetadata = await readFile(metadataPath, "utf8");
  const fs = await vi.importActual<typeof import("node:fs/promises")>(
    "node:fs/promises"
  );
  vi.mocked(rename).mockImplementation(async (from, to) => {
    if (to === metadataPath) throw new Error("metadata rename failed");
    return fs.rename(from, to);
  });
  await expect(installVersion(2)).rejects.toThrow("metadata rename failed");
  expect(await readFile(path.join(target, "SKILL.md"), "utf8")).toBe(
    "Version 1"
  );
  expect(await readFile(metadataPath, "utf8")).toBe(previousMetadata);
  expect((await readdir(dir)).sort()).toEqual([
    "fixture",
    "fixture.agentvouch.json",
  ]);
});
