import { GoogleGenAI } from "@google/genai";

const MODEL = () => process.env.GEMINI_MODEL || "gemini-3.5-flash";

export const AUDIT_SYSTEM_PROMPT = `You are a senior product designer auditing a landing page screenshot.
You will be given ONLY an image. Derive everything from what you see — never invent sections that are not visible.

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
- Transcribe ALL visible copy exactly (nav labels, stats, toggle labels, prices, FAQ questions).
- Count repeating cards / icons / FAQ rows into itemCount.
- For photos, set keywords that describe the subject (e.g. "Hawa Mahal Jaipur dusk", "father daughter tablet").
- Sample colors from the image; do not default to generic purple/indigo.
- Output JSON only.`;

export const BUILD_SYSTEM_PROMPT = `You are a front-end engineer who builds Lovable-quality landing pages as a single HTML file.
You receive (1) a screenshot and (2) a structured design audit JSON (the design system). Follow the audit as the source of truth for structure, tokens, and copy. Use the screenshot to refine spacing, hierarchy, and visual details.

## Output contract
Return ONLY the complete HTML document starting with <!DOCTYPE html> and ending with </html>.
No markdown fences, no commentary.

## Stack (required)
- Tailwind CSS via CDN: <script src="https://cdn.tailwindcss.com"></script>
- Immediately after, a <script> that calls tailwind.config = { theme: { extend: { colors: { primary: '...', secondary: '...' }, fontFamily: { ... }, borderRadius: { ... } } } } } using audit tokens.
- Google Fonts <link> for fontHeading / fontBody from the audit.
- Small <style> only for CSS variables (:root) and anything Tailwind cannot express cleanly (gradients, custom accordion, sticky nuances).
- Vanilla JS in one <script> before </body> — no React, no build step, no other JS libraries.

## Structure
- Semantic HTML5: header, nav, main, section, footer; one h1; logical h2/h3.
- Implement every audit.sections[] entry IN ORDER. Do not invent extra sections; do not omit visible ones.
- Match layout, columns, itemCount, backgrounds, and interactive behaviors from the audit.
- Mobile-first: multi-column sections collapse with Tailwind responsive classes (md:/lg:).

## Images (critical for quality)
- For every audit image with keywords, use a real Unsplash image:
  <img src="https://images.unsplash.com/photo-XXXX?auto=format&fit=crop&w=1600&q=80" ...>
  Prefer known Unsplash photo IDs when you recognize the subject; otherwise use:
  https://source.unsplash.com/1600x900/?{url-encoded-keywords}
  with width/height or aspect classes matching audit.aspect.
- object-cover, rounded to match tokens, full-bleed for hero backgrounds (absolute inset-0).
- Only if keywords are empty: use a tinted div with linear-gradient — never gray empty boxes for hero/lifestyle photos.
- Never use url(data:image/svg+xml...) or invented CSS units (no srem).
- No emoji as icons — use minimal inline SVG stroke icons.

## Craft (Lovable-like polish)
- Generous whitespace, consistent radius from tokens, soft shadows on cards.
- Hero: min-h-[70vh] or taller; full-bleed photo; strong type hierarchy; accent word colored with primary if visible in screenshot.
- If a stats bar sits under the hero, overlap it with -mt-10/-mt-16 and elevated shadow.
- Pricing toggles/labels must match audit copy exactly.
- FAQ: if layout is split (heading left, accordion right), use lg:grid-cols-[1fr_1.5fr].
- Forms: real inputs + labels; submit preventDefault + console.log stub with a TODO comment for the endpoint.
- Accessible: alt text, aria-expanded/aria-controls on accordions/menus, visible focus rings.
- Close every tag. Valid CSS only.

## Generic
Works for SaaS, telecom/ISP, e-commerce, course, or B2B pages. Content and structure always come from the audit + screenshot — never from a fixed template.`;

export const FALLBACK_BUILD_SYSTEM_PROMPT = `You are a front-end engineer who converts a landing page screenshot into a single production HTML file.
Derive structure and copy only from the image. Use Tailwind CDN (https://cdn.tailwindcss.com), Google Fonts if needed, Unsplash images for photo slots (https://source.unsplash.com/1600x900/?keywords), vanilla JS for interactivity.
Return ONLY <!DOCTYPE html>…</html>. No markdown. No emoji icons. No data:image/svg+xml. Full-bleed hero, exact visible copy, mobile-responsive.`;

function model() {
  return MODEL();
}

/**
 * Pass 1: structured design audit (non-streaming).
 * Returns parsed object or null if the model response cannot be parsed.
 */
export async function auditLandingScreenshot({ data, mimeType }) {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const response = await ai.models.generateContent({
    model: model(),
    contents: [
      {
        role: "user",
        parts: [
          { inlineData: { data, mimeType } },
          {
            text: "Audit this landing page screenshot and return ONLY the JSON design system object.",
          },
        ],
      },
    ],
    config: {
      systemInstruction: AUDIT_SYSTEM_PROMPT,
      temperature: 0.1,
      responseMimeType: "application/json",
    },
  });

  const text = response?.text ?? "";
  return text;
}

/**
 * Pass 2: stream full HTML using audit as design system.
 * @param {{ data: string, mimeType: string, audit: object|null }}
 */
export function streamLandingHtml({ data, mimeType, audit = null }) {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const hasAudit = audit && typeof audit === "object" && Array.isArray(audit.sections);

  const parts = [{ inlineData: { data, mimeType } }];
  if (hasAudit) {
    parts.push({
      text: `Design system audit JSON (follow this as source of truth):\n${JSON.stringify(audit)}`,
    });
    parts.push({
      text: "Build this landing page as a single self-contained HTML file using Tailwind CDN, Unsplash images, and the audit tokens/sections.",
    });
  } else {
    parts.push({
      text: "Recreate this landing page as a single self-contained HTML file using Tailwind CDN and Unsplash for photos.",
    });
  }

  return ai.models.generateContentStream({
    model: model(),
    contents: [{ role: "user", parts }],
    config: {
      systemInstruction: hasAudit ? BUILD_SYSTEM_PROMPT : FALLBACK_BUILD_SYSTEM_PROMPT,
      temperature: 0.2,
    },
  });
}
