import { streamEmailHtml } from "@/lib/gemini";
import { CLIENTS } from "@/lib/clients";
import { withRetry, withTimeout } from "@/lib/retry";
import { friendlyMessage } from "@/lib/geminiErrors";
import { logGeneration } from "@/lib/logger";
import { sanitizeCss } from "@/lib/emailCss";

// 10MB raw; base64 inflates ~33%, keeping the request under Gemini's 20MB inline-data cap
const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_IMAGE_URLS = 200;
const MAX_URL_LENGTH = 2000;
const MAX_CSS_CHARS = 80000;
// Large/complex screenshots (tall, many image regions to describe) can
// legitimately take Gemini well over 20s to produce a first token, especially
// under the kind of load that also produces 503s.
const FIRST_CHUNK_TIMEOUT_MS = 60000;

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

  let imageUrls = [];
  const imageUrlsRaw = formData.get("imageUrls");
  if (typeof imageUrlsRaw === "string" && imageUrlsRaw.trim()) {
    try {
      imageUrls = JSON.parse(imageUrlsRaw);
    } catch {
      return Response.json({ error: "imageUrls must be a JSON array of strings." }, { status: 400 });
    }
    if (!Array.isArray(imageUrls)) {
      return Response.json({ error: "imageUrls must be a JSON array of strings." }, { status: 400 });
    }
    if (imageUrls.length > MAX_IMAGE_URLS) {
      return Response.json({ error: `Too many image URLs (max ${MAX_IMAGE_URLS}).` }, { status: 400 });
    }
    for (const url of imageUrls) {
      if (typeof url !== "string" || !url.trim() || url.length > MAX_URL_LENGTH || !/^https?:\/\//i.test(url)) {
        return Response.json({ error: `Invalid image URL: "${String(url).slice(0, 100)}"` }, { status: 400 });
      }
    }
  }

  const cssRaw = formData.get("css");
  const css =
    typeof cssRaw === "string" && cssRaw.trim()
      ? sanitizeCss(cssRaw).slice(0, MAX_CSS_CHARS)
      : "";

  const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");
  const clientId = formData.get("client");
  const isKnownClient = typeof clientId === "string" && clientId !== "none" && CLIENTS[clientId];

  const t0 = Date.now();
  const metrics = {
    imageUrlCount: imageUrls.length,
    cssChars: css.length,
    rawBytesTotal: file.size,
    retryCount: 0,
  };

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (evt) => controller.enqueue(encoder.encode(JSON.stringify(evt) + "\n"));
      try {
        const genStart = Date.now();
        const { iterator, first } = await withRetry(
          () => startLayoutStream({ data: base64, mimeType: file.type, fragment: Boolean(isKnownClient), imageUrls, css }),
          { onRetry: () => { metrics.retryCount += 1; } }
        );
        send({ type: "status", stage: "generating_layout", message: "Generating layout…" });

        let rawHtml = "";
        if (first?.value?.text) {
          rawHtml += first.value.text;
          send({ type: "html_chunk", text: first.value.text });
        }
        if (!first?.done) {
          for await (const chunk of iteratorToAsyncGenerator(iterator)) {
            if (chunk.text) {
              rawHtml += chunk.text;
              send({ type: "html_chunk", text: chunk.text });
            }
          }
        }
        metrics.generationMs = Date.now() - genStart;

        if (!/<[a-z][\s\S]*>/i.test(rawHtml)) {
          const e = new Error(rawHtml.trim() ? "Gemini did not return HTML." : "Gemini returned an empty response. Try again.");
          e.friendly = true;
          throw e;
        }

        send({ type: "status", stage: "completed" });
        controller.close();
      } catch (err) {
        metrics.error = err?.message;
        send({ type: "error", message: friendlyMessage(err) });
        controller.close();
      } finally {
        metrics.totalMs = Date.now() - t0;
        logGeneration(metrics);
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

async function startLayoutStream({ data, mimeType, fragment, imageUrls, css }) {
  const geminiStream = await withTimeout(
    streamEmailHtml({ data, mimeType, fragment, imageUrls, css }),
    FIRST_CHUNK_TIMEOUT_MS,
    "layout stream start"
  );
  const iterator = geminiStream[Symbol.asyncIterator]();
  const first = await withTimeout(iterator.next(), FIRST_CHUNK_TIMEOUT_MS, "layout first chunk");
  return { iterator, first };
}

async function* iteratorToAsyncGenerator(iterator) {
  for (;;) {
    const { value, done } = await iterator.next();
    if (done) return;
    yield value;
  }
}
