import { GoogleGenAI } from "@google/genai";
import { stripModelFences } from "@/lib/landingHtmlPostprocess";

const MODEL = () => process.env.GEMINI_MODEL || "gemini-3.5-flash";

function model() {
  return MODEL();
}

function client() {
  return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
}

function responseText(response) {
  if (typeof response?.text === "string" && response.text) return response.text;
  const parts = response?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts.map((p) => p.text || "").join("");
}

export const AUDIT_SYSTEM_PROMPT = `You are a senior product designer auditing a landing page screenshot.
You will be given ONLY an image. Derive everything from what you see — never invent sections that are not visible.
This works for ANY landing page (SaaS, e-commerce, telecom, course, waitlist, B2B). Never reuse a previous brand or layout.

Return ONLY valid JSON (no markdown fences, no commentary) with this exact shape:
{
  "brand": { "name": "string", "tone": "string" },
  "tokens": {
    "primary": "#hex",
    "secondary": "#hex",
    "accent": "#hex",
    "surfaces": ["#hex", "..."],
    "fontHeading": "Google Font family name",
    "fontBody": "Google Font family name",
    "radius": "e.g. 12px or 16px",
    "shadow": "e.g. soft elevated"
  },
  "sections": [
    {
      "id": "nav|hero|stats|features|pricing|lifestyle|process|testimonials|faq|cta|footer|other",
      "layout": "single-column|n-column-grid|card-row|split-left-right|carousel|accordion|tabs|masonry|sticky-nav|other",
      "columns": 0,
      "itemCount": 0,
      "background": "white|tinted|dark|gradient|photo|peach|light-blue|navy",
      "copy": {
        "headline": "exact visible text or empty",
        "subhead": "exact visible text or empty",
        "cta": "exact button text or empty",
        "items": ["exact labels/stats/plan names/FAQ questions as visible"]
      },
      "images": [
        { "role": "hero-bg|card|portrait|illustration", "keywords": "search keywords for stock photo", "aspect": "16/9|4/3|1/1|3/4" }
      ],
      "interactive": ["multi-step-form|tabs|toggle|accordion|carousel|hamburger|sticky-nav|duration-selector"]
    }
  ]
}

Rules:
- List sections top-to-bottom in visual order. Do not invent sections.
- Transcribe ALL visible copy exactly.
- Count repeating cards / icons / FAQ rows into itemCount.
- For photos, set keywords that describe the subject in the screenshot.
- Sample colors from the image; do not default to generic purple/indigo.
- Output JSON only.`;

const IMAGE_RULES = `## Images (mandatory)
Every photo/illustration slot MUST be a real <img>, never a gray/empty div.
Use this URL pattern (keywords URL-encoded, dimensions from aspect):
https://loremflickr.com/1600/900/{keywords}
Examples: 16/9 → 1600/900, 1/1 → 800/800, 4/3 → 1200/900, 3/4 → 900/1200.
Add class="w-full h-full object-cover" (hero backgrounds: absolute inset-0).
alt text from the keywords. Only skip <img> if the audit image keywords are empty.`;

export const SHELL_SYSTEM_PROMPT = `You write the HTML document shell for a landing page. No sections, no page content.
Return ONLY from <!DOCTYPE html> through the opening <body> tag (do not close body/html, do not add sections).

Required in <head>:
- charset, viewport, title from brand.name
- Google Fonts link for fontHeading and fontBody
- <script src="https://cdn.tailwindcss.com"></script>
- tailwind.config = { theme: { extend: { colors: { primary, secondary, accent }, fontFamily, borderRadius } } } from tokens
- <style>:root { --primary; --secondary; --accent; --radius; } plus html,body { overflow-x: hidden }

No markdown. No commentary.`;

export const SECTION_SYSTEM_PROMPT = `You write ONE landing-page section as HTML, matching a screenshot + a design-audit JSON for that section only.

Return ONLY the section markup (e.g. <header>…</header> or <section>…</section> or <footer>…</footer>).
No <!DOCTYPE>, no <html>, no <head>, no <body>, no <script>, no markdown.

Use Tailwind utility classes. Use CSS variables --primary --secondary --accent --radius when helpful.
Match layout, columns, itemCount, background, and copy from the section JSON exactly.
Do not invent extra blocks. Do not omit visible items.

${IMAGE_RULES}

No emoji icons — inline SVG stroke icons only.
Forms: real labeled inputs; do not add a submit handler (scripts come later).
Accessible markup. Valid HTML.`;

export const SCRIPTS_SYSTEM_PROMPT = `You write a single vanilla JS <script> block for a landing page given the audit's interactive features.
Return ONLY <script>…</script> (no other tags, no markdown).
Implement only what the audit lists: hamburger, accordion (aria-expanded), tabs/toggles, carousel, multi-step form, duration selector, sticky nav.
Forms: preventDefault + console.log stub and a TODO comment for the real endpoint.
No frameworks, no external libraries.`;

export const POLISH_SYSTEM_PROMPT = `You are a front-end engineer polishing a landing page to match a screenshot.
You receive the screenshot and a complete HTML document. Return the FULL corrected HTML document only
(starting with <!DOCTYPE html>, ending with </html>). No markdown, no commentary.

Keep Tailwind CDN, Google Fonts, and vanilla JS. Do not drop sections.
Fix: spacing, type hierarchy, section background tints, overlapping stats if the screenshot shows it,
split FAQ if the screenshot shows heading+accordion, exact visible copy, broken CSS.
Every photo slot must remain a real <img> (loremflickr or unsplash) with object-cover — no gray boxes.
No data:image/svg+xml. No invented CSS units. Same page for ANY brand — match THIS screenshot only.`;

export const FALLBACK_BUILD_SYSTEM_PROMPT = `You are a front-end engineer who converts a landing page screenshot into a single production HTML file.
Derive structure and copy only from the image. Use Tailwind CDN (https://cdn.tailwindcss.com), Google Fonts if needed,
loremflickr images for photo slots (https://loremflickr.com/1600/900/keywords), vanilla JS for interactivity.
Return ONLY <!DOCTYPE html>…</html>. No markdown. No emoji icons. No data:image/svg+xml. Full-bleed hero, exact visible copy, mobile-responsive.`;

export async function auditLandingScreenshot({ data, mimeType }) {
  const response = await client().models.generateContent({
    model: model(),
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { data, mimeType } },
          { text: "Audit this landing page screenshot and return ONLY the JSON design system object." },
        ],
      },
    ],
    config: {
      systemInstruction: AUDIT_SYSTEM_PROMPT,
      temperature: 0.1,
      responseMimeType: "application/json",
    },
  });
  return responseText(response);
}

export async function generateLandingShell({ audit }) {
  const response = await client().models.generateContent({
    model: model(),
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Write the HTML shell (DOCTYPE through opening <body>) for this design system:\n${JSON.stringify(audit)}`,
          },
        ],
      },
    ],
    config: {
      systemInstruction: SHELL_SYSTEM_PROMPT,
      temperature: 0.1,
    },
  });
  return stripModelFences(responseText(response));
}

export async function generateLandingSection({ data, mimeType, audit, section, index, total }) {
  const response = await client().models.generateContent({
    model: model(),
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { data, mimeType } },
          {
            text: `Design tokens: ${JSON.stringify(audit.tokens || {})}
Section ${index + 1} of ${total} (id=${section.id}):
${JSON.stringify(section)}
Write ONLY this section's HTML, matching the screenshot.`,
          },
        ],
      },
    ],
    config: {
      systemInstruction: SECTION_SYSTEM_PROMPT,
      temperature: 0.2,
    },
  });
  return stripModelFences(responseText(response));
}

export async function generateLandingScripts({ audit }) {
  const interactive = (audit.sections || []).flatMap((s) => s.interactive || []);
  const response = await client().models.generateContent({
    model: model(),
    contents: [
      {
        role: "user",
        parts: [
          {
            text: `Interactive features from the audit: ${JSON.stringify(interactive)}
Full section ids: ${(audit.sections || []).map((s) => s.id).join(", ")}
Write the page <script> block.`,
          },
        ],
      },
    ],
    config: {
      systemInstruction: SCRIPTS_SYSTEM_PROMPT,
      temperature: 0.2,
    },
  });
  return stripModelFences(responseText(response));
}

export async function polishLandingHtml({ data, mimeType, html }) {
  const response = await client().models.generateContent({
    model: model(),
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { data, mimeType } },
          {
            text: `Polish this HTML so it matches the screenshot. Return the complete HTML file only.\n\n${html}`,
          },
        ],
      },
    ],
    config: {
      systemInstruction: POLISH_SYSTEM_PROMPT,
      temperature: 0.15,
    },
  });
  return stripModelFences(responseText(response));
}

/** Fallback: one-shot full document when audit is missing. */
export function streamLandingHtml({ data, mimeType, audit = null }) {
  const ai = client();
  const parts = [{ inlineData: { data, mimeType } }];
  if (audit && Array.isArray(audit.sections)) {
    parts.push({
      text: `Design system audit JSON:\n${JSON.stringify(audit)}\nBuild a single self-contained HTML file.`,
    });
  } else {
    parts.push({
      text: "Recreate this landing page as a single self-contained HTML file using Tailwind CDN and loremflickr for photos.",
    });
  }

  return ai.models.generateContentStream({
    model: model(),
    contents: [{ role: "user", parts }],
    config: {
      systemInstruction: FALLBACK_BUILD_SYSTEM_PROMPT,
      temperature: 0.2,
    },
  });
}
