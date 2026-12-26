import { NextResponse, type NextRequest } from "next/server";
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { verifyActiveDeviceSession } from "@/lib/modules/attendance/server";
import { isSelfServiceProfileEnabled } from "@/lib/platform/features";
import { isR2Configured, resolveStorageUrl, uploadBufferToStorage } from "@/lib/platform/r2";

const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * POST /api/v1/profile/upload-avatar
 * Uploads a staff member's proposed profile picture (stored as requestedAvatarUrl
 * on their HR review request — does not take effect until HR approves).
 */
export async function POST(request: NextRequest) {
  if (!(await isSelfServiceProfileEnabled())) {
    return NextResponse.json(
      { ok: false, error: "FEATURE_DISABLED", message: "Self-service profile updates are not enabled." },
      { status: 404 },
    );
  }

  const authHeader = request.headers.get("authorization");
  const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const verification = await verifyActiveDeviceSession(bearerToken);

  if (!verification.ok) {
    return NextResponse.json(
      {
        ok: false,
        error: verification.error === "DEVICE_REVOKED" ? "DEVICE_REVOKED" : "UNAUTHORIZED",
        message: verification.message,
      },
      { status: 401 },
    );
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    if (!file) {
      return NextResponse.json({ ok: false, message: "No photo provided." }, { status: 400 });
    }

    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      return NextResponse.json(
        { ok: false, message: "Please choose a JPG, PNG, or WebP photo." },
        { status: 400 },
      );
    }

    if (file.size > MAX_AVATAR_BYTES) {
      return NextResponse.json(
        { ok: false, message: "Photo must be 5 MB or smaller." },
        { status: 400 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const fileName = `${verification.payload.employeeId}-${Date.now()}-${randomUUID().slice(0, 8)}.${ext}`;

    if (isR2Configured()) {
      const storageResult = await uploadBufferToStorage({
        key: `employees/avatars/${fileName}`,
        buffer,
        contentType: file.type,
      });
      if (storageResult) {
        const previewUrl = await resolveStorageUrl(storageResult.publicUrl, storageResult.fileKey);
        return NextResponse.json({
          ok: true,
          publicUrl: storageResult.publicUrl,
          previewUrl,
        });
      }
    }

    if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
      return NextResponse.json(
        { ok: false, message: "Storage is not configured on this server." },
        { status: 500 },
      );
    }

    const uploadDir = join(process.cwd(), "public", "uploads", "avatars");
    await mkdir(uploadDir, { recursive: true });
    await writeFile(join(uploadDir, fileName), buffer);

    return NextResponse.json({
      ok: true,
      publicUrl: `/uploads/avatars/${fileName}`,
    });
  } catch (err) {
    console.error("Mobile avatar upload error:", err);
    return NextResponse.json(
      { ok: false, message: "Could not upload photo. Please try again." },
      { status: 500 },
    );
  }
}
