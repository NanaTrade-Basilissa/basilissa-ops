import { NextResponse } from "next/server";
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { requireAnyBranchPermission } from "@/lib/modules/identity/server";
import { isR2Configured, uploadBufferToStorage } from "@/lib/platform/r2";

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);
const MAX_BANNER_BYTES = 5 * 1024 * 1024; // 5 MB

export async function POST(req: Request) {
  try {
    const { scope } = await requireAnyBranchPermission("announcement:write");
    if (scope.kind !== "all") {
      return NextResponse.json(
        { error: "Only company-wide admins can upload urgent banner images." },
        { status: 403 },
      );
    }

    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    if (!file) {
      return NextResponse.json({ error: "No image provided." }, { status: 400 });
    }

    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: "Please upload a JPG, PNG, WebP, or GIF image." },
        { status: 400 },
      );
    }

    if (file.size > MAX_BANNER_BYTES) {
      return NextResponse.json(
        { error: "Banner image must be 5 MB or smaller." },
        { status: 400 },
      );
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);

    const sanitizedBase = file.name
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "-")
      .slice(0, 80);
    const uniqueSuffix = randomUUID().slice(0, 8);
    const fileName = `${Date.now()}-${uniqueSuffix}-${sanitizedBase}`;

    if (isR2Configured()) {
      const key = `announcements/banners/${fileName}`;
      const storageResult = await uploadBufferToStorage({
        key,
        buffer,
        contentType: file.type,
      });

      if (storageResult) {
        return NextResponse.json({
          success: true,
          publicUrl: storageResult.publicUrl,
          fileKey: storageResult.fileKey,
        });
      }
    }

    if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
      return NextResponse.json(
        { error: "Object storage credentials are not configured on this server." },
        { status: 500 },
      );
    }

    const uploadDir = join(process.cwd(), "public", "uploads", "announcements");
    await mkdir(uploadDir, { recursive: true });
    await writeFile(join(uploadDir, fileName), buffer);

    return NextResponse.json({
      success: true,
      publicUrl: `/uploads/announcements/${fileName}`,
      fileKey: `local/announcements/${fileName}`,
    });
  } catch (error) {
    console.error("Announcement banner upload error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Upload failed" },
      { status: 500 },
    );
  }
}
