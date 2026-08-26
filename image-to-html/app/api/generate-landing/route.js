import {
  auditLandingScreenshot,
  generateLandingSection,
  generateLandingShell,
  generateLandingScripts,
  polishLandingHtml,
  streamLandingHtml,
} from "@/lib/geminiLanding";
import { withRetry, withTimeout } from "@/lib/retry";
import { friendlyMessage } from "@/lib/geminiErrors";
import { logGeneration } from "@/lib/logger";
import { assembleLandingDocument, parseAuditJson } from "@/lib/landingHtmlPostprocess";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const AUDIT_TIMEOUT_MS = 45000;
const SECTION_TIMEOUT_MS = 45000;
const POLISH_TIMEOUT_MS = 60000;
const FIRST_CHUNK_TIMEOUT_MS = 60000;

function isValidLandingHtml(rawHtml) {
  const trimmed = rawHtml.trim();
  return /<!DOCTYPE\s+html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed);
}

function callLabel(section) {
  const id = section?.id || "section";
  const headline = section?.copy?.headline;
  if (headline) return `Building ${id}…`;
  return `Building ${id}…`;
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
    sectionCount: 0,
    polished: false,
  };

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (evt) => controller.enqueue(encoder.encode(JSON.stringify(evt) + "\n"));
      try {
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
          if (audit) send({ type: "audit", audit });
        } catch (auditErr) {
          metrics.auditError = auditErr?.message;
          metrics.auditOk = false;
        }

        const genStart = Date.now();
        let rawHtml = "";

        if (audit?.sections?.length) {
          rawHtml = await buildBySections({
            data: base64,
            mimeType,
            audit,
            send,
            metrics,
          });
          send({ type: "html_final", text: rawHtml });
        } else {
          send({ type: "status", stage: "building_page", message: "Building page…" });
          rawHtml = await collectStream({ data: base64, mimeType, audit, send, metrics });
        }

        if (!isValidLandingHtml(rawHtml)) {
          const e = new Error(
            rawHtml.trim()
              ? "Gemini did not return a complete HTML document."
              : "Gemini returned an empty response. Try again."
          );
          e.friendly = true;
          throw e;
        }

        send({ type: "status", stage: "polishing", message: "Polishing to match screenshot…" });
        try {
          const polished = await withRetry(
            () =>
              withTimeout(
                polishLandingHtml({ data: base64, mimeType, html: rawHtml }),
                POLISH_TIMEOUT_MS,
                "polish"
              ),
            { onRetry: () => { metrics.retryCount += 1; } }
          );
          if (isValidLandingHtml(polished)) {
            rawHtml = polished;
            metrics.polished = true;
            send({ type: "html_final", text: polished });
          }
        } catch (polishErr) {
          metrics.polishError = polishErr?.message;
          // Keep unpolished HTML
        }

        metrics.generationMs = Date.now() - genStart;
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

async function buildBySections({ data, mimeType, audit, send, metrics }) {
  const sections = audit.sections;
  metrics.sectionCount = sections.length;

  send({ type: "status", stage: "building_shell", message: "Building page shell…" });
  const shell = await withRetry(
    () => withTimeout(generateLandingShell({ audit }), SECTION_TIMEOUT_MS, "shell"),
    { onRetry: () => { metrics.retryCount += 1; } }
  );
  send({ type: "html_chunk", text: shell.endsWith("\n") ? shell : `${shell}\n` });

  const fragments = [];
  for (let i = 0; i < sections.length; i++) {
    const section = sections[i];
    send({
      type: "status",
      stage: "building_section",
      message: callLabel(section),
    });
    const fragment = await withRetry(
      () =>
        withTimeout(
          generateLandingSection({
            data,
            mimeType,
            audit,
            section,
            index: i,
            total: sections.length,
          }),
          SECTION_TIMEOUT_MS,
          `section ${section.id || i}`
        ),
      { onRetry: () => { metrics.retryCount += 1; } }
    );
    fragments.push(fragment);
    send({ type: "html_chunk", text: `\n${fragment}\n` });
  }

  send({ type: "status", stage: "building_scripts", message: "Adding interactivity…" });
  let scripts = "";
  try {
    scripts = await withRetry(
      () => withTimeout(generateLandingScripts({ audit }), SECTION_TIMEOUT_MS, "scripts"),
      { onRetry: () => { metrics.retryCount += 1; } }
    );
    if (scripts) send({ type: "html_chunk", text: `\n${scripts}\n` });
  } catch (scriptErr) {
    metrics.scriptError = scriptErr?.message;
  }

  return assembleLandingDocument({ shell, sections: fragments, scripts });
}

async function collectStream({ data, mimeType, audit, send, metrics }) {
  const { iterator, first } = await withRetry(
    () => startLandingStream({ data, mimeType, audit }),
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
  return rawHtml;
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
