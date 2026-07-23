import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

const UPLOADS_DIR = path.join(process.cwd(), "public", "uploads");

const EXT_BY_MIME = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

// Persists uploaded asset files to public/uploads and returns their root-relative
// URLs alongside the base64 data already needed for the Gemini request, so the
// file bytes aren't read from disk a second time.
export async function saveAssets(assets) {
  await mkdir(UPLOADS_DIR, { recursive: true });

  return Promise.all(
    assets.map(async ({ buffer, data, mimeType }) => {
      const ext = EXT_BY_MIME[mimeType] || "bin";
      const name = `${randomUUID()}.${ext}`;
      await writeFile(path.join(UPLOADS_DIR, name), buffer);
      return { url: `/uploads/${name}`, mimeType, data };
    })
  );
}
