import { NextRequest, NextResponse } from "next/server";
import {
  getOptionalDownloadAuthPubkey,
  recordInstallAndDownloadEvent,
  resolveSkillAccess,
} from "@/lib/skillRawAccess";
import {
  buildArchiveForVersion,
  getValidStoredTreeHash,
} from "@/lib/skillStorage";

export async function getSkillArchiveResponse(
  request: NextRequest,
  id: string,
  version?: number
) {
  const access = await resolveSkillAccess(request, id, version);
  if (!access.ok) return access.response;

  const { skill } = access;
  const archive = await buildArchiveForVersion(skill);
  await recordInstallAndDownloadEvent(skill.id, {
    kind: "archive",
    request,
    walletPubkey: await getOptionalDownloadAuthPubkey(
      request,
      id,
      skill.evm_listing_id ?? skill.on_chain_address
    ),
    authPresent: Boolean(request.headers.get("x-agentvouch-auth")),
    skillVersionId: skill.version_id,
    skillVersion: skill.version,
  });

  const treeHash = getValidStoredTreeHash(skill.tree_hash);
  const suffix = version === undefined ? "" : `-v${version}`;
  return new NextResponse(new Uint8Array(archive), {
    headers: {
      ...access.headers,
      "Cache-Control": "private, no-store",
      "Content-Type": "application/x-tar",
      "Content-Disposition": `attachment; filename="${id}${suffix}-${
        treeHash ?? "skill"
      }.tar"`,
      ...(treeHash ? { "X-AgentVouch-Tree-Hash": treeHash } : {}),
      ...(version === undefined
        ? {}
        : { "X-AgentVouch-Skill-Version": String(version) }),
    },
  });
}
