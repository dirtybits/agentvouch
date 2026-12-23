import { NextRequest, NextResponse } from "next/server";
import { getSkillArchiveResponse } from "@/lib/skillArchiveResponse";
import { getErrorMessage } from "@/lib/errors";

const VERSION_PATTERN = /^[1-9][0-9]{0,8}$/;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; version: string }> }
) {
  try {
    const { id, version } = await params;
    if (!VERSION_PATTERN.test(version)) {
      return NextResponse.json(
        { error: "Version must be a positive integer" },
        { status: 400 }
      );
    }

    return await getSkillArchiveResponse(request, id, Number(version));
  } catch (error: unknown) {
    console.error(
      "GET /api/skills/[id]/versions/[version]/archive error:",
      error
    );
    return NextResponse.json(
      { error: getErrorMessage(error, "Internal server error") },
      { status: 500 }
    );
  }
}
