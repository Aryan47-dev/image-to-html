/**
 * Fixes common Gemini output issues that break browser preview/rendering.
 */
export function postprocessLandingHtml(html) {
  let out = html;

  // Invalid units (e.g. 0.95srem) break CSS parsing in strict parsers
  out = out.replace(/(\d+(?:\.\d+)?)srem/gi, "$1rem");

  // Malformed data:image/svg+xml in CSS url() — invalid and breaks declarations
  out = out.replace(/url\s*\(\s*['"]?data:image\/svg[^)]*\)/gi, "none");

  // Inline style backgrounds with broken svg data URIs
  out = out.replace(
    /background:\s*[^;]*data:image\/svg[^;]*;/gi,
    "background: linear-gradient(135deg, #e67e22 0%, #c0392b 100%);"
  );

  // Strip stray markdown fences if model added them mid-stream
  out = out.replace(/^\s*```(?:html)?\s*\n?/i, "").replace(/\n?```\s*$/i, "");

  return out;
}

export function isCompleteHtmlDocument(html) {
  const trimmed = html.trim();
  return /<!DOCTYPE\s+html/i.test(trimmed) && /<\/html>\s*$/i.test(trimmed);
}

/** Strip markdown fences around model JSON/text. */
export function stripModelFences(text) {
  if (typeof text !== "string") return "";
  return text
    .replace(/^\s*```(?:json|html)?\s*\n?/i, "")
    .replace(/\n?```\s*$/i, "")
    .trim();
}

/**
 * Stitch shell + section fragments + scripts into one HTML document.
 */
export function assembleLandingDocument({ shell, sections, scripts }) {
  let open = stripModelFences(shell || "");
  open = open.replace(/<\/body>\s*<\/html>\s*$/i, "").trim();
  if (!/<body[^>]*>/i.test(open)) {
    open = `${open}\n<body>`;
  }

  const body = (sections || [])
    .map((s) => stripModelFences(s))
    .filter(Boolean)
    .join("\n\n");

  let js = stripModelFences(scripts || "");
  if (js && !/<script/i.test(js)) {
    js = `<script>\n${js}\n</script>`;
  }

  return `${open}\n${body}\n${js}\n</body>\n</html>\n`;
}

/**
 * Parse Pass-1 audit JSON. Returns object or null.
 */
export function parseAuditJson(raw) {
  const cleaned = stripModelFences(raw);
  if (!cleaned) return null;
  try {
    const parsed = JSON.parse(cleaned);
    if (!parsed || typeof parsed !== "object") return null;
    if (!Array.isArray(parsed.sections)) return null;
    return parsed;
  } catch {
    // Try to extract first {...} block if model added noise
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start === -1 || end <= start) return null;
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1));
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.sections)) return null;
      return parsed;
    } catch {
      return null;
    }
  }
}
