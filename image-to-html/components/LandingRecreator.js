"use client";

import { useEffect, useRef, useState } from "react";
import {
  isCompleteHtmlDocument,
  postprocessLandingHtml,
} from "@/lib/landingHtmlPostprocess";
import { compressImageIfNeeded } from "@/lib/compressImage";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

function stripFences(s) {
  return s.replace(/^\s*```(?:html)?\s*\n?/i, "").replace(/\n?```\s*$/, "");
}

const STAGE_LABELS = {
  uploading: "Uploading…",
  analyzing_design: "Analyzing design…",
  building_shell: "Building page shell…",
  building_section: "Building section…",
  building_scripts: "Adding interactivity…",
  building_page: "Building page…",
  polishing: "Polishing to match screenshot…",
  generating_layout: "Generating layout…",
  completed: "Completed",
};

export default function LandingRecreator() {
  const [file, setFile] = useState(null);
  const [imageUrl, setImageUrl] = useState(null);
  const [codeHtml, setCodeHtml] = useState("");
  const [previewHtml, setPreviewHtml] = useState("");
  const [status, setStatus] = useState("idle");
  const [stage, setStage] = useState("idle");
  const [stageMessage, setStageMessage] = useState("");
  const [error, setError] = useState("");
  const [view, setView] = useState("preview");
  const [copied, setCopied] = useState(false);
  const [dragging, setDragging] = useState(false);

  const abortRef = useRef(null);
  const rawRef = useRef("");
  const fileInputRef = useRef(null);
  const codeRef = useRef(null);
  const previewKeyRef = useRef(0);

  function commitHtml(raw) {
    const processed = postprocessLandingHtml(stripFences(raw));
    setCodeHtml(processed);
    setPreviewHtml(processed);
    previewKeyRef.current += 1;
    return processed;
  }

  async function handleFile(next) {
    if (!next) return;
    if (!ALLOWED_TYPES.includes(next.type)) {
      setError(`Unsupported file type: ${next.type || "unknown"}. Use PNG, JPEG, WebP, or GIF.`);
      setStatus("error");
      return;
    }
    abortRef.current?.abort();
    setError("");
    try {
      const { file: ready, compressed } = await compressImageIfNeeded(next, MAX_BYTES);
      setFile(ready);
      setImageUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(ready);
      });
      setCodeHtml("");
      setPreviewHtml("");
      rawRef.current = "";
      setStatus("idle");
      if (compressed) {
        setError("");
      }
    } catch (err) {
      setError(err.message || "Image is larger than 10MB.");
      setStatus("error");
    }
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
    };
  }, []);

  useEffect(() => {
    if (status === "streaming" && view === "code" && codeRef.current) {
      codeRef.current.scrollTop = codeRef.current.scrollHeight;
    }
  }, [codeHtml, status, view]);

  async function generate() {
    if (!file) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus("streaming");
    setStage("uploading");
    setStageMessage("Uploading…");
    setError("");
    setCodeHtml("");
    setPreviewHtml("");
    rawRef.current = "";

    try {
      const fd = new FormData();
      fd.append("image", file);
      const res = await fetch("/api/generate-landing", {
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
          setStageMessage(evt.message || "");
        } else if (evt.type === "audit") {
          // Audit received — keep analyzing/building UX; no UI dump needed
        } else if (evt.type === "html_chunk") {
          rawRef.current += evt.text;
          setCodeHtml(stripFences(rawRef.current));
        } else if (evt.type === "html_final") {
          rawRef.current = evt.text;
          commitHtml(rawRef.current);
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
        const stripped = stripFences(rawRef.current);
        if (!isCompleteHtmlDocument(stripped) && !/<!DOCTYPE\s+html/i.test(stripped.trim())) {
          throw new Error(
            stripped.trim()
              ? `The model did not return HTML: "${stripped.trim().slice(0, 200)}"`
              : "The model returned an empty response. Try again."
          );
        }
        commitHtml(rawRef.current);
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
    if (rawRef.current) {
      commitHtml(rawRef.current);
      setStatus("done");
    } else {
      setStatus("idle");
    }
  }

  async function copy() {
    const text = previewHtml || codeHtml;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  function download() {
    const text = previewHtml || codeHtml;
    const blob = new Blob([text], { type: "text/html" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "landing.html";
    a.click();
    URL.revokeObjectURL(url);
  }

  const streaming = status === "streaming";
  const hasOutput = codeHtml.length > 0;
  const previewReady = previewHtml.length > 0;
  const showCompare = Boolean(imageUrl && previewReady && view === "preview");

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
              alt="Uploaded landing page screenshot"
              className="max-h-64 rounded-md border border-gray-200 shadow-sm dark:border-gray-700"
            />
            <p className="text-sm text-gray-500">
              {file?.name} — click, drop, or paste to replace
            </p>
          </div>
        ) : (
          <div className="py-8">
            <p className="font-medium">Drop a landing page screenshot here</p>
            <p className="mt-1 text-sm text-gray-500">
              or click to browse, or paste from clipboard — PNG, JPEG, WebP, GIF (large files are compressed automatically)
            </p>
          </div>
        )}
      </div>

      <div className="flex items-center gap-3">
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
            {stageMessage || STAGE_LABELS[stage] || "Generating…"}
          </span>
        )}
      </div>

      {error && (
        <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200">
          {error}
        </div>
      )}

      {streaming && !hasOutput && (
        <div className="flex items-center gap-3 rounded-xl border border-gray-200 bg-gray-50 px-4 py-8 text-sm text-gray-500 dark:border-gray-800 dark:bg-gray-900">
          <span className="h-2 w-2 animate-pulse rounded-full bg-blue-500" />
          {stageMessage || STAGE_LABELS[stage] || "Generating…"}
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
            previewReady ? (
              showCompare ? (
                <div className="grid h-[70vh] grid-cols-1 lg:grid-cols-2">
                  <div className="flex flex-col border-b border-gray-200 lg:border-b-0 lg:border-r dark:border-gray-800">
                    <div className="border-b border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-medium uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-gray-900">
                      Screenshot
                    </div>
                    <div className="flex-1 overflow-auto bg-gray-100 p-3 dark:bg-gray-950">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={imageUrl}
                        alt="Source screenshot"
                        className="mx-auto w-full max-w-full object-contain"
                      />
                    </div>
                  </div>
                  <div className="flex flex-col">
                    <div className="border-b border-gray-200 bg-gray-50 px-3 py-1.5 text-xs font-medium uppercase tracking-wide text-gray-500 dark:border-gray-800 dark:bg-gray-900">
                      Preview
                    </div>
                    <iframe
                      key={previewKeyRef.current}
                      sandbox="allow-scripts allow-same-origin"
                      srcDoc={previewHtml}
                      title="Landing page preview"
                      className="min-h-0 flex-1 w-full bg-white"
                    />
                  </div>
                </div>
              ) : (
                <iframe
                  key={previewKeyRef.current}
                  sandbox="allow-scripts allow-same-origin"
                  srcDoc={previewHtml}
                  title="Landing page preview"
                  className="h-[70vh] w-full bg-white"
                />
              )
            ) : (
              <div className="flex h-[70vh] flex-col items-center justify-center gap-3 bg-gray-50 text-gray-500 dark:bg-gray-900">
                <span className="h-2 w-2 animate-pulse rounded-full bg-blue-500" />
                <p className="text-sm">
                  {stageMessage || STAGE_LABELS[stage] || "Building preview… switch to Code to watch the HTML stream."}
                </p>
              </div>
            )
          ) : (
            <pre
              ref={codeRef}
              className="h-[70vh] overflow-auto bg-gray-950 p-4 text-xs leading-relaxed text-gray-100"
            >
              <code>{codeHtml}</code>
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
