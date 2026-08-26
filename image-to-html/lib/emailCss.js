const MAX_CSS_CHARS = 80000;

export function sanitizeCss(input) {
  if (typeof input !== "string") return "";
  let css = input.replace(/\0/g, "").slice(0, MAX_CSS_CHARS);
  css = css.replace(/<\/style/gi, "");
  css = css.replace(/<script[\s\S]*?>/gi, "");
  css = css.replace(/expression\s*\(/gi, "invalid(");
  css = css.replace(/javascript\s*:/gi, "");
  css = css.replace(/@import\b[^;]*;?/gi, "");
  css = css.replace(/behavior\s*:/gi, "");
  css = css.replace(/-moz-binding\s*:/gi, "");
  return css.trim();
}

export function injectCssIntoHtml(html, css) {
  const clean = sanitizeCss(css);
  if (!clean || typeof html !== "string" || !html) return html;
  const block = `\n/* supplied design CSS */\n${clean}\n`;
  const lastStyleClose = html.lastIndexOf("</style>");
  if (lastStyleClose !== -1) {
    return html.slice(0, lastStyleClose) + block + html.slice(lastStyleClose);
  }
  const headClose = html.search(/<\/head>/i);
  if (headClose !== -1) {
    return `${html.slice(0, headClose)}<style>\n${clean}\n</style>\n${html.slice(headClose)}`;
  }
  return html;
}
