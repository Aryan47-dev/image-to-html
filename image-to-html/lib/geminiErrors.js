// @google/genai's ApiError carries a reliable numeric `.status` (verified
// against node_modules/@google/genai/dist/node/index.mjs) for both the
// streaming-chunk error path and the non-streaming HTTP error path — prefer
// that, and only fall back to parsing `.message` as JSON defensively.
export function extractApiStatus(err) {
  if (typeof err?.status === "number") return err.status;
  const body = unwrapErrorBody(err);
  return typeof body?.code === "number" ? body.code : null;
}

function tryParseJson(str) {
  if (typeof str !== "string") return null;
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

// The SDK sometimes wraps the real Google API error body as a JSON *string*
// nested inside `.error.message` of an outer error object, rather than a
// single flat JSON body — e.g. {"error":{"message":"{\"error\":{...real
// body with details/quotaId...}}","code":429}}. Unwrap as many levels as
// needed (each level's `.message` re-parsed) to reach the innermost body.
function unwrapErrorBody(err) {
  let body = tryParseJson(err?.message)?.error ?? null;
  for (let i = 0; i < 3 && typeof body?.message === "string"; i++) {
    const nested = tryParseJson(body.message)?.error;
    if (!nested) break;
    body = nested;
  }
  return body;
}

// 429s can mean two very different things: a short-lived burst limit (worth
// retrying in seconds) or a free-tier quota that's fully exhausted for the
// day (retrying won't help until it resets). Distinguish using the
// QuotaFailure detail Gemini includes in the (possibly nested) error body.
function extractQuotaId(err) {
  const details = unwrapErrorBody(err)?.details;
  if (!Array.isArray(details)) return null;
  for (const d of details) {
    const violation = d?.violations?.[0];
    if (violation?.quotaId) return violation.quotaId;
  }
  return null;
}

export function isDailyQuotaExhausted(err) {
  return extractApiStatus(err) === 429 && /perday/i.test(extractQuotaId(err) || "");
}

const FRIENDLY_BY_STATUS = {
  429: "Gemini is rate-limiting requests right now. Please wait a moment and try again.",
  500: "Gemini had an internal error generating the HTML. Please try again.",
  502: "Gemini is temporarily unreachable. Please try again in a moment.",
  503: "Gemini is currently experiencing high demand. Please try again in a moment.",
  504: "Gemini took too long to respond. Please try again.",
};

// Server code can throw an Error with `.friendly = true` (our own
// already-human-readable validation messages) to bypass status mapping.
export function friendlyMessage(err) {
  if (err?.friendly) return err.message;
  if (err?.name === "TimeoutError") return "The request to Gemini timed out. Please try again.";
  const status = extractApiStatus(err);
  if (status === 429) {
    if (isDailyQuotaExhausted(err)) {
      return "You've used up today's free-tier Gemini API quota for this model. It resets daily — try again later, or enable billing on your Google AI Studio project for a higher limit.";
    }
    return FRIENDLY_BY_STATUS[429];
  }
  if (status && FRIENDLY_BY_STATUS[status]) return FRIENDLY_BY_STATUS[status];
  if (status) return `Gemini request failed (status ${status}). Please try again.`;
  return "Something went wrong generating the HTML. Please try again.";
}
