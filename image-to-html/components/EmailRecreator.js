"use client";

import { useEffect, useRef, useState } from "react";
import { CLIENTS, CLIENT_OPTIONS } from "@/lib/clients";
import { injectCssIntoHtml } from "@/lib/emailCss";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

function stripFences(s) {
  return s.replace(/^\s*```(?:html)?\s*\n?/i, "").replace(/\n?```\s*$/, "");
}

function composeHtml(fragment, clientId, css) {
  const cfg = CLIENTS[clientId];
  const html = cfg ? cfg.header + fragment + cfg.footer : fragment;
  return injectCssIntoHtml(html, css);
}

function parseImageUrls(text) {
  return text
    .split("\n")
    .map((s) => s.trim())
    .filter(Boolean);
}

const STAGE_LABELS = {
  uploading: "Uploading…",
  generating_layout: "Generating layout…",
  completed: "Completed",
};

export default function EmailRecreator() {
  const [file, setFile] = useState(null);
  const [imageUrl, setImageUrl] = useState(null);
  const [imageUrlsText, setImageUrlsText] = useState("");
  const [cssText, setCssText] = useState("");
  const [html, setHtml] = useState("");
  const [status, setStatus] = useState("idle"); // idle | streaming | done | error
  const [stage, setStage] = useState("idle");
  const [error, setError] = useState("");
  const [view, setView] = useState("preview");
  const [copied, setCopied] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [client, setClient] = useState("none");

  const abortRef = useRef(null);
  const rawRef = useRef("");
  const fileInputRef = useRef(null);
  const codeRef = useRef(null);
  const activeClientRef = useRef("none");
  const activeCssRef = useRef("");

  function handleFile(next) {
    if (!next) return;
    if (!ALLOWED_TYPES.includes(next.type)) {
      setError(`Unsupported file type: ${next.type || "unknown"}. Use PNG, JPEG, WebP, or GIF.`);
      setStatus("error");
      return;
    }
    if (next.size > MAX_BYTES) {
      setError("Image is larger than 10MB.");
      setStatus("error");
      return;
    }
    abortRef.current?.abort();
    setFile(next);
    setImageUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(next);
    });
    setHtml("");
    rawRef.current = "";
    setError("");
    setStatus("idle");
  }

  useEffect(() => {
    function onPaste(e) {
      const tag = e.target?.tagName;
      if (tag === "TEXTAREA" || tag === "INPUT") return;
      const item = [...(e.clipboardData?.items || [])].find((i) => i.kind === "image");
      if (item) handleFile(item.getAsFile());
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      setImageUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    };
  }, []);

  useEffect(() => {
    if (status === "streaming" && view === "code" && codeRef.current) {
      codeRef.current.scrollTop = codeRef.current.scrollHeight;
    }
  }, [html, status, view]);

  async function generate() {
    if (!file) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    activeClientRef.current = client;
    activeCssRef.current = cssText;
    setStatus("streaming");
    setStage("uploading");
    setError("");
    setHtml("");
    rawRef.current = "";

    try {
      const fd = new FormData();
      fd.append("image", file);
      fd.append("client", client);
      fd.append("imageUrls", JSON.stringify(parseImageUrls(imageUrlsText)));
      if (cssText.trim()) fd.append("css", cssText);
      const res = await fetch("/api/generate", {
        method: "POST",
        body: fd,
        signal: controller.signal,
      });

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error || `Request failed (${res.status})`);
      }

      let sawFinal = false;
      const handleEvent = (evt) => {
        if (evt.type === "status") {
          setStage(evt.stage);
        } else if (evt.type === "html_chunk") {
          rawRef.current += evt.text;
          setHtml(composeHtml(stripFences(rawRef.current), activeClientRef.current, activeCssRef.current));
        } else if (evt.type === "html_final") {
          rawRef.current = evt.text;
          setHtml(composeHtml(stripFences(rawRef.current), activeClientRef.current, activeCssRef.current));
          sawFinal = true;
        } else if (evt.type === "error") {
          throw new Error(evt.message);
        }
      };

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (line.trim()) handleEvent(JSON.parse(line));
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) handleEvent(JSON.parse(buffer));

      if (!sawFinal) {
        const finalHtml = stripFences(rawRef.current);
        if (!/<[a-z][\s\S]*>/i.test(finalHtml)) {
          throw new Error(
            finalHtml.trim()
              ? `The model did not return HTML: "${finalHtml.trim().slice(0, 200)}"`
              : "The model returned an empty response. Try again."
          );
        }
      }
      setStatus("done");
      setStage("completed");
    } catch (err) {
      if (err.name === "AbortError") return;
      setError(err.message);
      setStatus("error");
    }
  }

  function stop() {
    abortRef.current?.abort();
    setStatus(rawRef.current ? "done" : "idle");
  }

  async function copy() {
    await navigator.clipboard.writeText(html);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  function download() {
    const blob = new Blob([html], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "email.html";
    a.click();
    URL.revokeObjectURL(url);
  }

  const streaming = status === "streaming";
  const hasOutput = html.length > 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-stretch">
        <div
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDragEnter={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleFile(e.dataTransfer.files?.[0]);
          }}
          className={`min-w-0 flex-1 cursor-pointer rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
            dragging
              ? "border-blue-500 bg-blue-500/10"
              : "border-gray-300 hover:border-gray-400 dark:border-gray-700 dark:hover:border-gray-500"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => handleFile(e.target.files?.[0])}
          />
          {imageUrl ? (
            <div className="flex flex-col items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={imageUrl}
                alt="Uploaded email screenshot"
                className="max-h-64 rounded-md border border-gray-200 shadow-sm dark:border-gray-700"
              />
              <p className="text-sm text-gray-500">
                {file?.name} — click, drop, or paste to replace
              </p>
            </div>
          ) : (
            <div className="py-8">
              <p className="font-medium">Drop an email screenshot here</p>
              <p className="mt-1 text-sm text-gray-500">
                or click to browse, or paste from clipboard — PNG, JPEG, WebP, GIF up to 10MB
              </p>
            </div>
          )}
        </div>

        <div
          className="flex w-full shrink-0 flex-col sm:w-56"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <label htmlFor="figma-css" className="mb-1.5 text-sm font-medium text-gray-700 dark:text-gray-300">
            Figma CSS
          </label>
          <textarea
            id="figma-css"
            value={cssText}
            onChange={(e) => setCssText(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onPaste={(e) => e.stopPropagation()}
            placeholder="Paste CSS copied from Figma"
            rows={8}
            className="h-full min-h-[10.5rem] w-full resize-y rounded-xl border border-gray-300 bg-white px-3 py-2 font-mono text-xs leading-relaxed dark:border-gray-700 dark:bg-gray-900"
          />
          <p className="mt-1 text-xs text-gray-500">
            {cssText.trim()
              ? `${cssText.length.toLocaleString()} chars — applied on generate`
              : "Optional — colors, type, and spacing from Inspect"}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <textarea
          value={imageUrlsText}
          onChange={(e) => setImageUrlsText(e.target.value)}
          placeholder="Optional: paste image URLs here, one per line, in the same top-to-bottom order they appear in the screenshot"
          rows={4}
          className="w-full resize-y rounded-xl border border-gray-300 bg-white px-3 py-2.5 text-sm dark:border-gray-700 dark:bg-gray-900"
        />
        <p className="text-xs text-gray-500">
          {parseImageUrls(imageUrlsText).length} URL{parseImageUrls(imageUrlsText).length === 1 ? "" : "s"} — assigned in order to detected images; any leftover image position falls back to a placeholder
        </p>
      </div>

      <div className="flex items-center gap-3">
        <select
          value={client}
          onChange={(e) => setClient(e.target.value)}
          disabled={streaming}
          className="rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-700 dark:bg-gray-900"
        >
          {CLIENT_OPTIONS.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.name}
            </option>
          ))}
        </select>
        {streaming ? (
          <button
            onClick={stop}
            className="rounded-lg bg-red-600 px-5 py-2.5 font-medium text-white hover:bg-red-700"
          >
            Stop
          </button>
        ) : (
          <button
            onClick={generate}
            disabled={!file}
            className="rounded-lg bg-blue-600 px-5 py-2.5 font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {status === "done" || status === "error" ? "Regenerate" : "Generate HTML"}
          </button>
        )}
        {streaming && (
          <span className="flex items-center gap-2 text-sm text-gray-500">
            <span className="h-2 w-2 animate-pulse rounded-full bg-blue-500" />
            {STAGE_LABELS[stage] ?? "Generating…"}
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200">
          {error}
        </div>
      )}

      {hasOutput && (
        <div className="overflow-hidden rounded-xl border border-gray-200 dark:border-gray-800">
          <div className="flex items-center justify-between border-b border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-800 dark:bg-gray-900">
            <div className="flex gap-1">
              {["preview", "code"].map((v) => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium capitalize ${
                    view === v
                      ? "bg-white shadow-sm dark:bg-gray-700"
                      : "text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                onClick={copy}
                className="rounded-md px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                {copied ? "Copied!" : "Copy"}
              </button>
              <button
                onClick={download}
                className="rounded-md px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                Download
              </button>
            </div>
          </div>
          {view === "preview" ? (
            <iframe
              sandbox=""
              srcDoc={html}
              title="Email preview"
              className="h-[70vh] w-full bg-white"
            />
          ) : (
            <pre
              ref={codeRef}
              className="h-[70vh] overflow-auto bg-gray-950 p-4 text-xs leading-relaxed text-gray-100"
            >
              <code>{html}</code>
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
