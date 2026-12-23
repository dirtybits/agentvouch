import { describe, expect, it, vi } from "vitest";
import { get } from "@vercel/blob";
import {
  MAX_SKILL_FILE_BYTES,
  MAX_SKILL_TREE_BYTES,
  MAX_SKILL_TREE_FILES,
  MIRROR_MAX_SKILL_TREE_BYTES,
  MIRROR_MAX_SKILL_TREE_FILES,
} from "@/lib/skillDraft";
import {
  buildTarArchive,
  getFileForVersion,
  getFilesForVersion,
  ingestTarArchive,
} from "@/lib/skillStorage";
import { runStaticChecks } from "@/lib/skillStaticChecks";

vi.mock("@vercel/blob", () => ({ get: vi.fn(), put: vi.fn() }));

function storedArchive(count: number, fileBytes: number) {
  const lastPath = "references/last.md";
  const archive = buildTarArchive([
    { path: "SKILL.md", bytes: Buffer.from("# Example\n") },
    ...Array.from({ length: count - 2 }, (_, index) => ({
      path: `references/file-${index}.txt`,
      bytes: Buffer.alloc(fileBytes),
    })),
    { path: lastPath, bytes: Buffer.from("Review https://last.example.org/") },
  ]);
  vi.mocked(get).mockImplementation(
    async () =>
      ({
        statusCode: 200,
        stream: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(archive);
            controller.close();
          },
        }),
      } as Awaited<ReturnType<typeof get>>)
  );
  return {
    archive,
    lastPath,
    version: {
      content: "# Example\n",
      files: null,
      tree_hash: "a".repeat(64),
      storage_backend: "blob",
    },
  };
}

describe("static checks on stored mirrors", () => {
  it.each([
    ["file count", MAX_SKILL_TREE_FILES + 1, 1],
    [
      "total bytes",
      MAX_SKILL_TREE_BYTES / MAX_SKILL_FILE_BYTES + 2,
      MAX_SKILL_FILE_BYTES,
    ],
  ] as const)(
    "reads the last file beyond the upload limit for %s",
    async (_limit, count, size) => {
      const { archive, lastPath, version } = storedArchive(count, size);
      expect(() => ingestTarArchive(archive)).toThrow(/exceeds cap/);
      const files = await getFilesForVersion(version);
      expect(files).toHaveLength(count);
      expect(runStaticChecks(files).hosts).toContain("last.example.org");
      const last = await getFileForVersion(version, lastPath);
      expect(last.bytes.toString("utf8")).toContain("last.example.org");
    }
  );

  it.each([
    ["file count", MIRROR_MAX_SKILL_TREE_FILES + 1, 1],
    [
      "total bytes",
      MIRROR_MAX_SKILL_TREE_BYTES / MAX_SKILL_FILE_BYTES + 2,
      MAX_SKILL_FILE_BYTES,
    ],
    ["file size", 3, MAX_SKILL_FILE_BYTES + 1],
  ] as const)(
    "rejects a stored tree above the mirror limit for %s",
    async (_limit, count, size) => {
      const { version } = storedArchive(count, size);
      await expect(getFilesForVersion(version)).rejects.toThrow(/exceeds cap/);
    }
  );
});
