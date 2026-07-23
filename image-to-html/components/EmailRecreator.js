"use client";

import { useEffect, useRef, useState } from "react";
import { CLIENTS, CLIENT_OPTIONS } from "@/lib/clients";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const MAX_ASSET_COUNT = 50;

function stripFences(s) {
  return s.replace(/^\s*```(?:html)?\s*\n?/i, "").replace(/\n?```\s*$/, "");
}

function composeHtml(fragment, clientId) {
  const cfg = CLIENTS[clientId];
  return cfg ? cfg.header + fragment + cfg.footer : fragment;
}

export default function EmailRecreator() {
  const [file, setFile] = useState(null);
  const [imageUrl, setImageUrl] = useState(null);
  const [assets, setAssets] = useState([]); // [{ id, file, previewUrl }]
  const [html, setHtml] = useState("");
  const [status, setStatus] = useState("idle"); // idle | streaming | done | error
  const [error, setError] = useState("");
  const [view, setView] = useState("preview");
  const [copied, setCopied] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [assetsDragging, setAssetsDragging] = useState(false);
  const [client, setClient] = useState("none");

  const abortRef = useRef(null);
  const rawRef = useRef("");
  const fileInputRef = useRef(null);
  const assetsInputRef = useRef(null);
  const codeRef = useRef(null);
  const activeClientRef = useRef("none");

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

  function handleAssetFiles(fileList) {
    const incoming = [...(fileList || [])];
    if (!incoming.length) return;
    if (assets.length + incoming.length > MAX_ASSET_COUNT) {
      setError(`Too many asset images (max ${MAX_ASSET_COUNT}).`);
      setStatus("error");
      return;
    }
    for (const next of incoming) {
      if (!ALLOWED_TYPES.includes(next.type)) {
        setError(`Unsupported file type: ${next.type || "unknown"}. Use PNG, JPEG, WebP, or GIF.`);
        setStatus("error");
        return;
      }
      if (next.size > MAX_BYTES) {
        setError("Each asset image must be under 10MB.");
        setStatus("error");
        return;
      }
    }
    setAssets((prev) => [
      ...prev,
      ...incoming.map((f) => ({
        id: crypto.randomUUID(),
        file: f,
        previewUrl: URL.createObjectURL(f),
      })),
    ]);
    setError("");
  }

  function removeAsset(id) {
    setAssets((prev) => {
      const target = prev.find((a) => a.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((a) => a.id !== id);
    });
  }

  useEffect(() => {
    function onPaste(e) {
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
      setAssets((prev) => {
        prev.forEach((a) => URL.revokeObjectURL(a.previewUrl));
        return [];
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
    setStatus("streaming");
    setError("");
    setHtml("");
    rawRef.current = "";

    try {
      const fd = new FormData();
      fd.append("image", file);
      fd.append("client", client);
      assets.forEach((a) => fd.append("assets", a.file));
      const res = await fetch("/api/generate", {
        method: "POST",
        body: fd,
        signal: controller.signal,
      });

      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error || `Request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        rawRef.current += decoder.decode(value, { stream: true });
        setHtml(composeHtml(stripFences(rawRef.current), activeClientRef.current));
      }
      rawRef.current += decoder.decode();

      const finalHtml = stripFences(rawRef.current);
      if (!/<[a-z][\s\S]*>/i.test(finalHtml)) {
        throw new Error(
          finalHtml.trim()
            ? `The model did not return HTML: "${finalHtml.trim().slice(0, 200)}"`
            : "The model returned an empty response. Try again."
        );
      }
      setHtml(composeHtml(finalHtml, activeClientRef.current));
      setStatus("done");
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
        className={`cursor-pointer rounded-xl border-2 border-dashed p-6 text-center transition-colors ${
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
        onClick={() => assetsInputRef.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDragEnter={(e) => {
          e.preventDefault();
          setAssetsDragging(true);
        }}
        onDragLeave={() => setAssetsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setAssetsDragging(false);
          handleAssetFiles(e.dataTransfer.files);
        }}
        className={`cursor-pointer rounded-xl border-2 border-dashed p-4 text-center transition-colors ${
          assetsDragging
            ? "border-blue-500 bg-blue-500/10"
            : "border-gray-300 hover:border-gray-400 dark:border-gray-700 dark:hover:border-gray-500"
        }`}
      >
        <input
          ref={assetsInputRef}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={(e) => {
            handleAssetFiles(e.target.files);
            e.target.value = "";
          }}
        />
        {assets.length ? (
          <div className="flex flex-wrap justify-center gap-3">
            {assets.map((a) => (
              <div key={a.id} className="relative" onClick={(e) => e.stopPropagation()}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={a.previewUrl}
                  alt={a.file.name}
                  className="h-16 w-16 rounded-md border border-gray-200 object-cover shadow-sm dark:border-gray-700"
                />
                <button
                  type="button"
                  onClick={() => removeAsset(a.id)}
                  className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-gray-800 text-xs text-white hover:bg-red-600"
                  aria-label={`Remove ${a.file.name}`}
                >
                  ×
                </button>
              </div>
            ))}
            <div className="flex h-16 w-16 items-center justify-center text-xs text-gray-500">
              add more
            </div>
          </div>
        ) : (
          <p className="text-sm text-gray-500">
            Optional: drop or click to add the individual image assets used in the screenshot,
            so they're inserted automatically instead of placeholders
          </p>
        )}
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
            Generating…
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
