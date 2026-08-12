import { auditLandingScreenshot, streamLandingHtml } from "@/lib/geminiLanding";
import { withRetry, withTimeout } from "@/lib/retry";
import { friendlyMessage } from "@/lib/geminiErrors";
import { logGeneration } from "@/lib/logger";
import { parseAuditJson } from "@/lib/landingHtmlPostprocess";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const AUDIT_TIMEOUT_MS = 45000;
const FIRST_CHUNK_TIMEOUT_MS = 60000;

function isValidLandingHtml(rawHtml) {
  const trimmed = rawHtml.trim();
  return /<!DOCTYPE\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed);
}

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

  const base64 = Buffer.from(await file.arrayBuffer()).toString("base64");
  const mimeType = file.type;

  const t0 = Date.now();
  const metrics = {
    rawBytesTotal: file.size,
    retryCount: 0,
    auditOk: false,
  };

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (evt) => controller.enqueue(encoder.encode(JSON.stringify(evt) + "\n"));
      try {
        // Pass 1 — design audit
        send({ type: "status", stage: "analyzing_design", message: "Analyzing design…" });
        let audit = null;
        try {
          const auditRaw = await withRetry(
            () =>
              withTimeout(
                auditLandingScreenshot({ data: base64, mimeType }),
                AUDIT_TIMEOUT_MS,
                "design audit"
              ),
            { onRetry: () => { metrics.retryCount += 1; } }
          );
          audit = parseAuditJson(auditRaw);
          metrics.auditOk = Boolean(audit);
          if (audit) {
            send({ type: "audit", audit });
          }
        } catch (auditErr) {
          // Fall through to Pass 2 without audit
          metrics.auditError = auditErr?.message;
          metrics.auditOk = false;
        }

        // Pass 2 — HTML build
        send({ type: "status", stage: "building_page", message: "Building page…" });
        const genStart = Date.now();
        const { iterator, first } = await withRetry(
          () => startLandingStream({ data: base64, mimeType, audit }),
          { onRetry: () => { metrics.retryCount += 1; } }
        );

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

        if (!isValidLandingHtml(rawHtml)) {
          const e = new Error(
            rawHtml.trim()
              ? "Gemini did not return a complete HTML document."
              : "Gemini returned an empty response. Try again."
          );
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
        logGeneration(metrics, "generate-landing");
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

async function startLandingStream({ data, mimeType, audit }) {
  const geminiStream = await withTimeout(
    streamLandingHtml({ data, mimeType, audit }),
    FIRST_CHUNK_TIMEOUT_MS,
    "landing stream start"
  );
  const iterator = geminiStream[Symbol.asyncIterator]();
  const first = await withTimeout(iterator.next(), FIRST_CHUNK_TIMEOUT_MS, "landing first chunk");
  return { iterator, first };
}

async function* iteratorToAsyncGenerator(iterator) {
  for (;;) {
    const { value, done } = await iterator.next();
    if (done) return;
    yield value;
  }
}
