import { createHash } from "crypto";
import path from "path";
import { get, put } from "@vercel/blob";
import {
  MAX_SKILL_CONTENT_BYTES,
  MAX_SKILL_FILE_BYTES,
  MAX_SKILL_TREE_BYTES,
  MAX_SKILL_TREE_FILES,
  MIRROR_MAX_SKILL_TREE_BYTES,
  MIRROR_MAX_SKILL_TREE_FILES,
} from "@/lib/skillDraft";

export type TreeCaps = { maxFiles: number; maxBytes: number };

/** Limits for new uploads (author publish and new versions). */
const UPLOAD_CAPS: TreeCaps = {
  maxFiles: MAX_SKILL_TREE_FILES,
  maxBytes: MAX_SKILL_TREE_BYTES,
};

export type SkillStorageBackend = "blob" | "inline";

export interface SkillTreeInputFile {
  path: string;
  content: string | Uint8Array | Buffer;
}

export interface SkillFileManifestEntry {
  path: string;
  size: number;
  sha256: string;
  contentType: string;
  executable: boolean;
}

export interface SkillFileWithBytes {
  path: string;
  bytes: Buffer;
  contentType: string;
  executable?: boolean;
}

export interface SkillTreeStoreResult {
  backend: SkillStorageBackend;
  treeHash: string;
  manifest: SkillFileManifestEntry[];
  hasExecutable: boolean;
  archiveBytes: Buffer;
  filesWithBytes: SkillFileWithBytes[];
}

export interface StoredSkillVersionRef extends Record<string, unknown> {
  content: string;
  files: SkillFileManifestEntry[] | null;
  tree_hash: string | null;
  storage_backend: string | null;
}

const TAR_BLOCK_SIZE = 512;
const ZIP_UTF8_FLAG = 0x0800;
const ZIP_STORE_METHOD = 0;
const ZIP_DOS_EPOCH_DATE = (1 << 5) | 1;
const BLOB_ARCHIVE_PREFIX = "skills";
const EXECUTABLE_EXTENSIONS = new Set([
  ".bat",
  ".bash",
  ".c",
  ".cc",
  ".cmd",
  ".cjs",
  ".cpp",
  ".cs",
  ".go",
  ".h",
  ".hpp",
  ".java",
  ".js",
  ".jsx",
  ".kt",
  ".mjs",
  ".php",
  ".pl",
  ".ps1",
  ".py",
  ".rb",
  ".rs",
  ".sh",
  ".swift",
  ".ts",
  ".tsx",
  ".zsh",
]);

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function toBuffer(content: string | Uint8Array | Buffer): Buffer {
  if (Buffer.isBuffer(content)) return content;
  if (typeof content === "string") return Buffer.from(content, "utf8");
  return Buffer.from(content);
}

export function getBlobArchivePath(treeHash: string): string {
  return `${BLOB_ARCHIVE_PREFIX}/${treeHash}.tar`;
}

const TREE_HASH_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Return a stored tree hash only when it is safe to send as response metadata.
 *
 * Storage derives normal tree hashes from `computeTreeHash`, but archive routes
 * also read legacy or otherwise corrupted rows. Do not interpolate an arbitrary
 * stored value into a response header or filename.
 */
export function getValidStoredTreeHash(
  treeHash: string | null | undefined
): string | null {
  return treeHash && TREE_HASH_PATTERN.test(treeHash) ? treeHash : null;
}

const SANITIZE_MAX_FILENAME_LENGTH = 120;

/**
 * Produce a filename-safe, header-safe value from a skill file path segment.
 *
 * Skill file paths are author-controlled at upload, and the file name is
 * interpolated into the `Content-Disposition: filename` response header by the
 * raw-content route. WHATWG `Response`/`Headers` reject CR, LF and NUL (the
 * raw bytes that terminate a header line), and they also reject bytes above 0xFF
 * (non-ASCII), either throwing (unhandled -> HTTP 500) or, on tolerant
 * WHATWG runtimes, allowing raw header injection. This helper strips anything
 * that could break the header value (CR/LF/NUL, quote and backslash that can
 * terminate the quoted filename, and control bytes > 0x7F) and caps length.
 * It is intentionally conservative: legitimate printable names (including
 * non-ASCII that would survive on some runtimes) are normalized by removing
 * only the unsafe characters.
 */
export function sanitizeFilename(filePath: string): string {
  if (!filePath) return "SKILL.md";
  const base = filePath.split("/").at(-1) ?? "";
  let out = "";
  for (let i = 0; i < base.length; i += 1) {
    const cp = base.codePointAt(i) ?? 0;
    const len = cp > 0xffff ? 2 : 1;
    const ch = base.slice(i, i + len);
    // A double quote would terminate the quoted filename value in
    // Content-Disposition: filename="..."; a backslash is the escape
    // character in the RFC 7231 quoted-string grammar. Both can be used to
    // escape or inject the header value, so drop them.
    if (ch === '"' || ch === "\\") continue;
    // Node's WHATWG Headers (and tolerant WHATWG runtimes) reject C0/C1
    // control bytes, DEL (0x7F), and any code point that encodes to bytes
    // above 0xFF (non-ASCII). Keep only printable ASCII (except the dropped
    // quote/backslash) and Latin-1 (0xA0-0xFF), which headers accept safely.
    // (Apostrophe is intentionally kept: it is a normal, legitimate filename
    // character and is not an escape/terminator char in the header value.)
    const printable = (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff);
    if (!printable) continue;
    out += ch;
  }
  return out.trim().slice(0, SANITIZE_MAX_FILENAME_LENGTH) || "SKILL.md";
}

export function normalizeSkillPath(input: string): string {
  const raw = input.replace(/\\/g, "/").trim();
  if (!raw) throw new Error("File path is required");
  if (raw.startsWith("/") || /^[a-zA-Z]:\//.test(raw)) {
    throw new Error(
      `Invalid skill file path "${input}": absolute paths are not allowed`
    );
  }

  const parts = raw.split("/");
  if (parts.some((part) => part === ".." || part === "" || part === ".")) {
    throw new Error(
      `Invalid skill file path "${input}": path traversal is not allowed`
    );
  }

  const normalized = path.posix.normalize(raw);
  if (
    normalized === "." ||
    normalized.startsWith("../") ||
    normalized.includes("/../")
  ) {
    throw new Error(
      `Invalid skill file path "${input}": path traversal is not allowed`
    );
  }
  return normalized;
}

export function contentTypeForPath(filePath: string): string {
  const ext = path.posix.extname(filePath).toLowerCase();
  if (filePath === "SKILL.md" || ext === ".md")
    return "text/markdown; charset=utf-8";
  if ([".json", ".map"].includes(ext)) return "application/json; charset=utf-8";
  if ([".txt", ".log", ".env", ".csv"].includes(ext))
    return "text/plain; charset=utf-8";
  if ([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx"].includes(ext)) {
    return "text/plain; charset=utf-8";
  }
  if ([".sh", ".bash", ".zsh", ".py", ".rb", ".rs", ".go"].includes(ext)) {
    return "text/plain; charset=utf-8";
  }
  if ([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"].includes(ext)) {
    return "application/octet-stream";
  }
  return "application/octet-stream";
}

function isExecutablePath(filePath: string, content: Buffer): boolean {
  const ext = path.posix.extname(filePath).toLowerCase();
  return (
    filePath.startsWith("scripts/") ||
    EXECUTABLE_EXTENSIONS.has(ext) ||
    content.subarray(0, 2).toString("utf8") === "#!"
  );
}

export function normalizeSkillTreeFiles(
  files: SkillTreeInputFile[],
  caps: TreeCaps = UPLOAD_CAPS
): Array<SkillTreeInputFile & { path: string; bytes: Buffer }> {
  if (files.length === 0) {
    throw new Error("Skill tree must include SKILL.md");
  }
  if (files.length > caps.maxFiles) {
    throw new Error(
      `Skill tree has ${files.length} files, exceeds cap of ${caps.maxFiles}`
    );
  }

  const seen = new Set<string>();
  let totalBytes = 0;
  const normalized = files.map((file) => {
    const filePath = normalizeSkillPath(file.path);
    if (seen.has(filePath))
      throw new Error(`Duplicate skill file path "${filePath}"`);
    seen.add(filePath);

    const bytes = toBuffer(file.content);
    const fileCap =
      filePath === "SKILL.md" ? MAX_SKILL_CONTENT_BYTES : MAX_SKILL_FILE_BYTES;
    if (bytes.byteLength > fileCap) {
      throw new Error(
        `File "${filePath}" is ${bytes.byteLength} bytes, exceeds cap of ${fileCap} bytes`
      );
    }
    totalBytes += bytes.byteLength;
    if (totalBytes > caps.maxBytes) {
      throw new Error(
        `Skill tree is ${totalBytes} bytes, exceeds cap of ${caps.maxBytes} bytes`
      );
    }
    return { ...file, path: filePath, bytes };
  });

  if (!seen.has("SKILL.md")) {
    throw new Error("Skill tree must include exactly one top-level SKILL.md");
  }

  return normalized.sort((a, b) => a.path.localeCompare(b.path));
}

export function buildSkillManifest(
  files: Array<{ path: string; bytes: Buffer }>
): SkillFileManifestEntry[] {
  return files.map((file) => ({
    path: file.path,
    size: file.bytes.byteLength,
    sha256: sha256(file.bytes),
    contentType: contentTypeForPath(file.path),
    executable: isExecutablePath(file.path, file.bytes),
  }));
}

/**
 * Pairs where one path is also a folder of another path, for example "docs"
 * and "docs/a.md". Such a tree cannot be written to a file system
 * (docs/SKILL_TREE_HASH.md, path rules).
 */
export function findTreePathConflicts(
  paths: readonly string[]
): Array<{ path: string; folderOf: string }> {
  const seen = new Set(paths);
  const conflicts: Array<{ path: string; folderOf: string }> = [];
  for (const filePath of seen) {
    const parts = filePath.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      const prefix = parts.slice(0, index).join("/");
      if (seen.has(prefix)) {
        conflicts.push({ path: prefix, folderOf: filePath });
      }
    }
  }
  return conflicts;
}

export function assertNoTreePathConflicts(paths: readonly string[]): void {
  const [conflict] = findTreePathConflicts(paths);
  if (conflict) {
    throw new Error(
      `Skill tree path "${conflict.path}" is both a file and a folder (${conflict.folderOf})`
    );
  }
}

export function computeTreeHash(
  filesOrManifest: Array<{ path: string; bytes?: Buffer; sha256?: string }>
): string {
  const entries = filesOrManifest
    .map((file) => {
      const digest = file.sha256 ?? (file.bytes ? sha256(file.bytes) : null);
      if (!digest) throw new Error(`Missing digest for "${file.path}"`);
      return `${file.path}\0${digest}`;
    })
    .sort();
  return createHash("sha256").update(entries.join("\n")).digest("hex");
}

function writeOctal(
  target: Buffer,
  offset: number,
  length: number,
  value: number
) {
  const octal = value.toString(8).padStart(length - 1, "0");
  target.write(octal.slice(-length + 1), offset, length - 1, "ascii");
  target[offset + length - 1] = 0;
}

function splitTarName(filePath: string): { name: string; prefix: string } {
  const pathBytes = Buffer.byteLength(filePath);
  if (pathBytes <= 100) return { name: filePath, prefix: "" };

  const parts = filePath.split("/");
  for (let i = 1; i < parts.length; i += 1) {
    const prefix = parts.slice(0, i).join("/");
    const name = parts.slice(i).join("/");
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(name) <= 100) {
      return { name, prefix };
    }
  }
  throw new Error(`File path "${filePath}" is too long for tar storage`);
}

export function buildTarArchive(
  files: Array<{ path: string; bytes: Buffer }>
): Buffer {
  const chunks: Buffer[] = [];
  for (const file of files) {
    const { name, prefix } = splitTarName(file.path);
    const header = Buffer.alloc(TAR_BLOCK_SIZE);
    header.write(name, 0, 100, "utf8");
    writeOctal(header, 100, 8, 0o644);
    writeOctal(header, 108, 8, 0);
    writeOctal(header, 116, 8, 0);
    writeOctal(header, 124, 12, file.bytes.byteLength);
    writeOctal(header, 136, 12, 0);
    header.fill(" ", 148, 156);
    header.write("0", 156, 1, "ascii");
    header.write("ustar", 257, 6, "ascii");
    header.write("00", 263, 2, "ascii");
    header.write(prefix, 345, 155, "utf8");
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    header.write(checksum.toString(8).padStart(6, "0"), 148, 6, "ascii");
    header[154] = 0;
    header[155] = 0x20;
    chunks.push(header, file.bytes);
    const padding =
      (TAR_BLOCK_SIZE - (file.bytes.byteLength % TAR_BLOCK_SIZE)) %
      TAR_BLOCK_SIZE;
    if (padding) chunks.push(Buffer.alloc(padding));
  }
  chunks.push(Buffer.alloc(TAR_BLOCK_SIZE * 2));
  return Buffer.concat(chunks);
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < table.length; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[i] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildZipArchive(
  files: Array<{ path: string; bytes: Buffer }>
): Buffer {
  const chunks: Buffer[] = [];
  const centralDirectory: Buffer[] = [];
  let offset = 0;

  for (const file of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    const name = Buffer.from(file.path, "utf8");
    const size = file.bytes.byteLength;
    const digest = crc32(file.bytes);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(ZIP_UTF8_FLAG, 6);
    localHeader.writeUInt16LE(ZIP_STORE_METHOD, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(ZIP_DOS_EPOCH_DATE, 12);
    localHeader.writeUInt32LE(digest, 14);
    localHeader.writeUInt32LE(size, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(name.byteLength, 26);
    localHeader.writeUInt16LE(0, 28);

    chunks.push(localHeader, name, file.bytes);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x0314, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(ZIP_UTF8_FLAG, 8);
    centralHeader.writeUInt16LE(ZIP_STORE_METHOD, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(ZIP_DOS_EPOCH_DATE, 14);
    centralHeader.writeUInt32LE(digest, 16);
    centralHeader.writeUInt32LE(size, 20);
    centralHeader.writeUInt32LE(size, 24);
    centralHeader.writeUInt16LE(name.byteLength, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralDirectory.push(centralHeader, name);

    offset += localHeader.byteLength + name.byteLength + size;
  }

  const centralDirectoryOffset = offset;
  const centralDirectoryBytes = Buffer.concat(centralDirectory);
  const endOfCentralDirectory = Buffer.alloc(22);
  endOfCentralDirectory.writeUInt32LE(0x06054b50, 0);
  endOfCentralDirectory.writeUInt16LE(0, 4);
  endOfCentralDirectory.writeUInt16LE(0, 6);
  endOfCentralDirectory.writeUInt16LE(files.length, 8);
  endOfCentralDirectory.writeUInt16LE(files.length, 10);
  endOfCentralDirectory.writeUInt32LE(centralDirectoryBytes.byteLength, 12);
  endOfCentralDirectory.writeUInt32LE(centralDirectoryOffset, 16);
  endOfCentralDirectory.writeUInt16LE(0, 20);

  chunks.push(centralDirectoryBytes, endOfCentralDirectory);
  return Buffer.concat(chunks);
}

function readString(block: Buffer, offset: number, length: number): string {
  const slice = block.subarray(offset, offset + length);
  const zero = slice.indexOf(0);
  return slice.subarray(0, zero >= 0 ? zero : undefined).toString("utf8");
}

function readOctal(block: Buffer, offset: number, length: number): number {
  const raw = readString(block, offset, length).trim();
  if (!raw) return 0;
  if (!/^[0-7]+$/.test(raw)) throw new Error("Invalid tar size header");
  return parseInt(raw, 8);
}

function isZeroBlock(block: Buffer): boolean {
  return block.every((byte) => byte === 0);
}

export function ingestTarArchive(
  bytes: Buffer,
  caps: TreeCaps = UPLOAD_CAPS
): SkillTreeInputFile[] {
  const files: SkillTreeInputFile[] = [];
  let offset = 0;
  let totalBytes = 0;

  while (offset + TAR_BLOCK_SIZE <= bytes.byteLength) {
    const header = bytes.subarray(offset, offset + TAR_BLOCK_SIZE);
    offset += TAR_BLOCK_SIZE;
    if (isZeroBlock(header)) break;

    const typeflag = readString(header, 156, 1) || "0";
    if (typeflag !== "0") {
      throw new Error("Tar archive contains a non-regular file entry");
    }

    const name = readString(header, 0, 100);
    const prefix = readString(header, 345, 155);
    const filePath = normalizeSkillPath(prefix ? `${prefix}/${name}` : name);
    const size = readOctal(header, 124, 12);
    if (size > MAX_SKILL_FILE_BYTES && filePath !== "SKILL.md") {
      throw new Error(
        `File "${filePath}" is ${size} bytes, exceeds cap of ${MAX_SKILL_FILE_BYTES} bytes`
      );
    }
    if (filePath === "SKILL.md" && size > MAX_SKILL_CONTENT_BYTES) {
      throw new Error(
        `File "SKILL.md" is ${size} bytes, exceeds cap of ${MAX_SKILL_CONTENT_BYTES} bytes`
      );
    }
    totalBytes += size;
    if (files.length + 1 > caps.maxFiles) {
      throw new Error(`Skill tree exceeds cap of ${caps.maxFiles} files`);
    }
    if (totalBytes > caps.maxBytes) {
      throw new Error(
        `Skill tree is ${totalBytes} bytes, exceeds cap of ${caps.maxBytes} bytes`
      );
    }
    if (offset + size > bytes.byteLength) {
      throw new Error("Tar archive is truncated");
    }

    files.push({
      path: filePath,
      content: bytes.subarray(offset, offset + size),
    });
    offset += size;
    offset += (TAR_BLOCK_SIZE - (size % TAR_BLOCK_SIZE)) % TAR_BLOCK_SIZE;
  }

  return files;
}

export function prepareSkillTree(
  files: SkillTreeInputFile[],
  caps?: TreeCaps
): SkillTreeStoreResult {
  const normalized = normalizeSkillTreeFiles(files, caps);
  const manifest = buildSkillManifest(normalized);
  const treeHash = computeTreeHash(manifest);
  const archiveBytes = buildTarArchive(normalized);
  const contentTypeByPath = new Map(
    manifest.map((file) => [file.path, file.contentType])
  );
  return {
    backend: "blob",
    treeHash,
    manifest,
    hasExecutable: manifest.some((file) => file.executable),
    archiveBytes,
    filesWithBytes: normalized.map((file) => ({
      path: file.path,
      bytes: file.bytes,
      contentType:
        contentTypeByPath.get(file.path) ?? contentTypeForPath(file.path),
      executable: isExecutablePath(file.path, file.bytes),
    })),
  };
}

export async function putSkillTree(
  files: SkillTreeInputFile[],
  caps?: TreeCaps
): Promise<SkillTreeStoreResult> {
  const tree = prepareSkillTree(files, caps);
  assertNoTreePathConflicts(tree.manifest.map((file) => file.path));
  await put(getBlobArchivePath(tree.treeHash), tree.archiveBytes, {
    access: "private",
    allowOverwrite: true,
    contentType: "application/x-tar",
  });
  return tree;
}

/** Mirror-scoped wrappers that apply raised caps for syncing external repos. */
const MIRROR_CAPS: TreeCaps = {
  maxFiles: MIRROR_MAX_SKILL_TREE_FILES,
  maxBytes: MIRROR_MAX_SKILL_TREE_BYTES,
};

/**
 * Stored trees were checked when they were written, against the upload limits
 * or the larger mirror limits. Read them with the larger limits, so a mirrored
 * tree above the upload limits stays readable by /raw?path= and /zip.
 */
export const STORED_TREE_READ_CAPS: TreeCaps = MIRROR_CAPS;

export function prepareSkillTreeForMirror(
  files: SkillTreeInputFile[]
): SkillTreeStoreResult {
  const tree = prepareSkillTree(files, MIRROR_CAPS);
  assertNoTreePathConflicts(tree.manifest.map((file) => file.path));
  return tree;
}

export async function putSkillTreeForMirror(
  files: SkillTreeInputFile[]
): Promise<SkillTreeStoreResult> {
  return putSkillTree(files, MIRROR_CAPS);
}

/** Persist a previously prepared tree to blob storage (avoids double prepare). */
export async function writePreparedTreeToBlob(
  tree: SkillTreeStoreResult
): Promise<void> {
  await put(getBlobArchivePath(tree.treeHash), tree.archiveBytes, {
    access: "private",
    allowOverwrite: true,
    contentType: "application/x-tar",
  });
}

async function readStream(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

export async function buildArchiveForVersion(
  version: StoredSkillVersionRef
): Promise<Buffer> {
  if (version.storage_backend === "blob" && version.tree_hash) {
    const blob = await get(getBlobArchivePath(version.tree_hash), {
      access: "private",
    });
    if (!blob || blob.statusCode === 304 || !blob.stream) {
      throw new Error("Stored skill archive was not found");
    }
    return readStream(blob.stream);
  }

  const tree = prepareSkillTree([
    { path: "SKILL.md", content: version.content },
  ]);
  return tree.archiveBytes;
}

export async function getFilesForVersion(
  version: StoredSkillVersionRef
): Promise<SkillFileWithBytes[]> {
  if (version.storage_backend !== "blob") {
    return [
      {
        path: "SKILL.md",
        bytes: Buffer.from(version.content, "utf8"),
        contentType: "text/markdown; charset=utf-8",
        executable: false,
      },
    ];
  }

  const archive = await buildArchiveForVersion(version);
  const files = normalizeSkillTreeFiles(
    ingestTarArchive(archive, STORED_TREE_READ_CAPS),
    STORED_TREE_READ_CAPS
  );
  return files.map((file) => ({
    path: file.path,
    bytes: file.bytes,
    contentType: contentTypeForPath(file.path),
    executable: isExecutablePath(file.path, file.bytes),
  }));
}

export async function buildZipForVersion(
  version: StoredSkillVersionRef
): Promise<Buffer> {
  const files = await getFilesForVersion(version);
  return buildZipArchive(files);
}

export async function getFileForVersion(
  version: StoredSkillVersionRef,
  requestedPath: string
): Promise<{ path: string; bytes: Buffer; contentType: string }> {
  const filePath = normalizeSkillPath(requestedPath || "SKILL.md");
  if (filePath === "SKILL.md" && version.storage_backend !== "blob") {
    return {
      path: filePath,
      bytes: Buffer.from(version.content, "utf8"),
      contentType: "text/markdown; charset=utf-8",
    };
  }

  const archive = await buildArchiveForVersion(version);
  const files = normalizeSkillTreeFiles(
    ingestTarArchive(archive, STORED_TREE_READ_CAPS),
    STORED_TREE_READ_CAPS
  );
  const match = files.find((file) => file.path === filePath);
  if (!match) throw new Error(`Skill file not found: ${filePath}`);
  return {
    path: filePath,
    bytes: match.bytes,
    contentType: contentTypeForPath(filePath),
  };
}
