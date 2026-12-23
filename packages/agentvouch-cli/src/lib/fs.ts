import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import {
  type SkillTreeInputFile,
  writeSkillFilesToDirectory,
} from "./archive.js";
import { CliError } from "./errors.js";
import { inspectSkill } from "./inspection.js";
import { treeHashFromFiles } from "./integrity.js";
import {
  type InstalledSkillMetadata,
  getInstallMetadataPath,
  readInstalledSkillMetadata,
  writeInstalledSkillMetadata,
} from "./metadata.js";

async function statIfPresent(filename: string) {
  try {
    return await lstat(filename);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function assertUnchanged(
  filename: string,
  previous: Awaited<ReturnType<typeof statIfPresent>>
) {
  const current = await statIfPresent(filename);
  if (
    current?.dev !== previous?.dev ||
    current?.ino !== previous?.ino ||
    current?.mtimeMs !== previous?.mtimeMs ||
    current?.ctimeMs !== previous?.ctimeMs
  ) {
    throw new CliError(
      `The install target changed during the download. Check ${filename} before retrying.`
    );
  }
}

async function checkExistingTree(folder: string, expected: string | null) {
  if (expected === null) {
    if ((await readdir(folder)).length === 0) return;
  } else {
    const tree = await inspectSkill(folder, "install");
    if (tree.isDirectory && treeHashFromFiles(tree.files) === expected) return;
  }
  throw new CliError(
    "The skill folder contains local changes. Save your work and install to a new folder."
  );
}

/** Check the destination before a download can trigger a purchase. */
export async function prepareInstall(
  output: string,
  skillId: string,
  tree: boolean,
  force = false
) {
  const metadataPath = getInstallMetadataPath(output);
  const existing = await statIfPresent(output);
  const sidecar = await statIfPresent(metadataPath);
  if (!force && (existing || sidecar)) {
    throw new CliError(
      `Refusing to overwrite ${
        existing ? output : metadataPath
      }. Re-run with --force to replace it.`
    );
  }
  if (sidecar && (!sidecar.isFile() || sidecar.nlink !== 1)) {
    throw new CliError(
      `Expected a regular metadata file without links at ${metadataPath}.`
    );
  }
  let previousHash: string | null = null;
  if (existing) {
    if (
      tree
        ? !existing.isDirectory()
        : !existing.isFile() || existing.nlink !== 1
    ) {
      throw new CliError(
        `Expected a ${
          tree ? "folder" : "regular file"
        } without links at ${output}.`
      );
    }
    if (tree && (await readdir(output)).length) {
      const previous = await readInstalledSkillMetadata(output);
      if (
        previous?.skill_id !== skillId ||
        previous.installed_format !== "tree" ||
        previous.source !== "repo" ||
        !previous.tree_hash
      ) {
        throw new CliError(
          "Cannot verify the existing folder for this skill. Install to a new folder."
        );
      }
      previousHash = previous.tree_hash;
      await checkExistingTree(output, previousHash);
    }
  }

  return async function writeInstall(
    content: SkillTreeInputFile[] | Buffer,
    metadata: InstalledSkillMetadata
  ) {
    const parent = path.dirname(output);
    await mkdir(parent, { recursive: true });
    const staging = await mkdtemp(path.join(parent, ".agentvouch-install-"));
    const next = path.join(staging, "new");
    const backup = path.join(staging, "previous");
    let movedPrevious = false;
    let movedNext = false;
    let keepBackup = false;
    try {
      if (Array.isArray(content)) {
        await writeSkillFilesToDirectory(next, content);
        const staged = await inspectSkill(next, "install");
        if (treeHashFromFiles(staged.files) !== metadata.tree_hash) {
          throw new CliError(
            "The staged files do not match the verified skill. Check the file system's path rules."
          );
        }
      } else {
        await writeFile(next, content, { flag: "wx" });
      }
      const stagedMetadata = await writeInstalledSkillMetadata(next, metadata);
      await assertUnchanged(output, existing);
      await assertUnchanged(metadataPath, sidecar);
      if (existing) {
        await rename(output, backup);
        movedPrevious = true;
        // A nested edit during the download need not change the root's mtime.
        if (tree) await checkExistingTree(backup, previousHash);
      }
      await rename(next, output);
      movedNext = true;
      await rename(stagedMetadata, metadataPath);
    } catch (error) {
      try {
        if (movedNext) await rename(output, next);
        if (movedPrevious) await rename(backup, output);
      } catch {
        keepBackup = true;
        throw new CliError(
          `Could not restore the previous install. Recovery files remain at ${staging}.`
        );
      }
      throw error;
    } finally {
      if (!keepBackup) await rm(staging, { recursive: true, force: true });
    }
  };
}
