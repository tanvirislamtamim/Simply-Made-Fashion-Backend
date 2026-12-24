import { env, isImgbbConfigured } from "../config/env";
import { AppError } from "../middleware/errorHandler";

interface ImgbbResponse {
  success?: boolean;
  data?: {
    url?: string;
    display_url?: string;
    delete_url?: string;
  };
  error?: {
    message?: string;
  };
}

export async function uploadImageToImgbb(
  buffer: Buffer,
  filename?: string,
): Promise<{ url: string; deleteUrl?: string }> {
  if (!isImgbbConfigured) {
    throw new AppError(
      503,
      "IMGBB_NOT_CONFIGURED",
      "imgBB is not configured. Add IMGBB_API_KEY to apps/api/.env.",
    );
  }

  const form = new URLSearchParams();
  form.append("key", env.IMGBB_API_KEY!);
  form.append("image", buffer.toString("base64"));
  if (filename) {
    form.append("name", filename.replace(/\.[^.]+$/, "").slice(0, 60));
  }

  const response = await fetch("https://api.imgbb.com/1/upload", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });

  const payload = (await response.json().catch(() => null)) as ImgbbResponse | null;

  if (!response.ok || !payload?.success || !payload.data) {
    throw new AppError(
      502,
      "IMGBB_UPLOAD_FAILED",
      payload?.error?.message ?? "imgBB image upload failed.",
    );
  }

  const url = payload.data.display_url || payload.data.url;
  if (!url) {
    throw new AppError(502, "IMGBB_UPLOAD_FAILED", "imgBB did not return an image URL.");
  }

  return {
    url,
    deleteUrl: payload.data.delete_url,
  };
}
