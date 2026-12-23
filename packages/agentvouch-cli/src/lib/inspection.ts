import { isUtf8 } from "node:buffer";
import { constants } from "node:fs";
import { lstat, open, opendir } from "node:fs/promises";
import path from "node:path";
import { DOWNLOAD_TREE_CAPS } from "./archive.js";
import { CliError } from "./errors.js";

// Limit reads during traversal. Offline audits can cover larger installations
// without increasing the /api/check upload limits.
const MIB = 1024 * 1024;
const LIMITS = {
  check: { files: 200, bytes: 5 * MIB, file: MIB, entries: 1024 },
  install: {
    files: DOWNLOAD_TREE_CAPS.maxFiles,
    bytes: DOWNLOAD_TREE_CAPS.maxBytes,
    file: MIB,
    entries: 8192,
  },
  audit: { files: 4096, bytes: 32 * MIB, file: 16 * MIB, entries: 8192 },
};
const MAX_DEPTH = 64;

export interface InspectedFile {
  path: string;
  bytes: Buffer;
}

/** Never import a package, run a helper or read a link target. */
export async function readRegularFile(
  filename: string,
  maxBytes: number
): Promise<Buffer> {
  const info = await lstat(filename);
  if (!info.isFile() || info.nlink !== 1) {
    throw new CliError(
      `Expected a regular file without links: ${JSON.stringify(filename)}.`
    );
  }
  const handle = await open(
    filename,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const current = await handle.stat();
    if (
      !current.isFile() ||
      current.dev !== info.dev ||
      current.ino !== info.ino
    ) {
      throw new CliError("The file changed during inspection.");
    }
    if (current.size > maxBytes) {
      throw new CliError(
        `${JSON.stringify(
          filename
        )} exceeds the inspection limit of ${maxBytes} bytes.`
      );
    }
    const bytes = Buffer.alloc(current.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(
        bytes,
        offset,
        bytes.length - offset
      );
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== current.size)
      throw new CliError("The file changed during inspection.");
    return bytes.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

/** Inspect the files that arrived, including bundled node_modules. The
 * exclusions used to prepare a new publication do not apply here. */
export async function inspectSkill(
  target: string,
  mode: keyof typeof LIMITS = "check"
) {
  const limits = LIMITS[mode];
  const root = path.resolve(target);
  const info = await lstat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") {
      throw new CliError(
        `No file or folder at ${JSON.stringify(
          target
        )}. Use --skill <id> to check a registry skill.`
      );
    }
    throw error;
  });
  const files: InspectedFile[] = [];
  let totalBytes = 0;
  let entries = 0;

  async function addFile(absolute: string, name: string) {
    if (files.length >= limits.files)
      throw new CliError(`Skill exceeds ${limits.files} files.`);
    const cap =
      mode !== "audit" && name === "SKILL.md" ? 256 * 1024 : limits.file;
    const bytes = await readRegularFile(
      absolute,
      Math.min(cap, limits.bytes - totalBytes)
    );
    totalBytes += bytes.length;
    files.push({ path: name, bytes });
  }

  async function visit(directory: string, prefix: string, depth: number) {
    if (depth > MAX_DEPTH)
      throw new CliError("Skill directory is too deep to inspect.");
    for await (const entry of await opendir(directory)) {
      if (++entries > limits.entries)
        throw new CliError("Too many entries in the skill directory.");
      const name = prefix + entry.name;
      if (entry.name.toLowerCase() === ".git") {
        if (mode === "audit" && depth === 0 && entry.isDirectory()) continue;
        throw new CliError(
          "Git metadata found. Stage only the skill files before inspection."
        );
      }
      if (
        name.includes("\\") ||
        name !== name.trim() ||
        /^[a-z]:\//i.test(name)
      ) {
        throw new CliError(`Invalid skill path ${JSON.stringify(name)}.`);
      }
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(absolute, name + "/", depth + 1);
      } else {
        await addFile(absolute, name);
      }
    }
  }
  if (info.isDirectory()) {
    await visit(root, "", 0);
    if (!files.some((file) => file.path === "SKILL.md")) {
      throw new CliError("Skill tree must include a top-level SKILL.md.");
    }
  } else {
    await addFile(root, "SKILL.md");
  }
  return { files, isDirectory: info.isDirectory() };
}

export function fileForScan(file: InspectedFile) {
  if (!isUtf8(file.bytes) || file.bytes.includes(0)) {
    throw new CliError(
      `${JSON.stringify(
        file.path
      )} is not UTF-8 text. Cannot submit a partial skill for scanning.`
    );
  }
  return { path: file.path, content: file.bytes.toString("utf8") };
}
