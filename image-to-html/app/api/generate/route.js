import { streamEmailHtml } from "@/lib/gemini";
import { CLIENTS } from "@/lib/clients";
import { saveAssets } from "@/lib/storage";

// 10MB raw; base64 inflates ~33%, keeping the request under Gemini's 20MB inline-data cap
const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_ASSET_COUNT = 50;
// Combined raw bytes across the screenshot + all assets. Base64 inflates ~33%,
// and Gemini hard-caps inline-data payloads at ~20MB, so raw bytes must stay
// under ~15MB — 14MB leaves headroom for the request's text parts.
const MAX_TOTAL_BYTES = 14 * 1024 * 1024;

export async function POST(request) {
  if (!process.env.GEMINI_API_KEY) {
    return Response.json(
      { error: "Server is missing GEMINI_API_KEY. Add it to .env.local and restart the dev server." },
      { status: 500 }
    );
  }

  const formData = await request.formData();
  const file = formData.get("image");
  if (!file || typeof file === "string") {
    return Response.json({ error: "No image uploaded." }, { status: 400 });
  }
  if (!ALLOWED_TYPES.includes(file.type)) {
    return Response.json(
      { error: `Unsupported file type: ${file.type || "unknown"}. Use PNG, JPEG, WebP, or GIF.` },
      { status: 400 }
    );
  }
  if (file.size > MAX_BYTES) {
    return Response.json({ error: "Image is larger than 10MB." }, { status: 400 });
  }

  const assetFiles = formData.getAll("assets").filter((a) => typeof a !== "string");
  if (assetFiles.length > MAX_ASSET_COUNT) {
    return Response.json(
      { error: `Too many asset images (max ${MAX_ASSET_COUNT}).` },
      { status: 400 }
    );
  }
  for (const asset of assetFiles) {
    if (!ALLOWED_TYPES.includes(asset.type)) {
      return Response.json(
        { error: `Unsupported asset file type: ${asset.type || "unknown"}. Use PNG, JPEG, WebP, or GIF.` },
        { status: 400 }
      );
    }
    if (asset.size > MAX_BYTES) {
      return Response.json({ error: `Asset "${asset.name}" is larger than 10MB.` }, { status: 400 });
    }
  }
  const totalBytes = file.size + assetFiles.reduce((sum, a) => sum + a.size, 0);
  if (totalBytes > MAX_TOTAL_BYTES) {
    return Response.json(
      { error: "Combined size of the screenshot and asset images is too large (max 14MB total)." },
      { status: 400 }
    );
  }

  const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");
  const clientId = formData.get("client");
  const isKnownClient = typeof clientId === "string" && clientId !== "none" && CLIENTS[clientId];

  const assetBuffers = await Promise.all(
    assetFiles.map(async (asset) => ({
      buffer: Buffer.from(await asset.arrayBuffer()),
      mimeType: asset.type,
    }))
  );
  const assets = await saveAssets(
    assetBuffers.map((a) => ({ ...a, data: a.buffer.toString("base64") }))
  );

  let geminiStream;
  try {
    geminiStream = await streamEmailHtml({
      data: base64,
      mimeType: file.type,
      fragment: Boolean(isKnownClient),
      assets,
    });
  } catch (err) {
    return Response.json({ error: err?.message || "Gemini request failed." }, { status: 502 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      try {
        for await (const chunk of geminiStream) {
          const text = chunk.text;
          if (text) controller.enqueue(encoder.encode(text));
        }
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
