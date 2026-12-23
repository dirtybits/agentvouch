import { NextRequest, NextResponse } from "next/server";
import { getSkillArchiveResponse } from "@/lib/skillArchiveResponse";
import { getErrorMessage } from "@/lib/errors";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    return await getSkillArchiveResponse(request, id);
  } catch (error: unknown) {
    console.error("GET /api/skills/[id]/archive error:", error);
    return NextResponse.json(
      { error: getErrorMessage(error, "Internal server error") },
      { status: 500 }
    );
  }
}
