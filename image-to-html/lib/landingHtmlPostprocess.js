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
