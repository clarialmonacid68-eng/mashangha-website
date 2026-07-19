"use client";

import { useState } from "react";

import type { ManagedObjectKind } from "@/lib/storage/managed-object";

type DownloadResponse = {
  error?: string;
  url?: string;
};

export function ManagedFileDownload({
  fileName,
  kind,
  resourceId,
  storagePath,
}: {
  fileName: string;
  kind: ManagedObjectKind;
  resourceId: string;
  storagePath: string;
}) {
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);

  async function download() {
    setMessage("");
    setPending(true);

    try {
      const response = await fetch("/api/files/download", {
        body: JSON.stringify({ kind, resourceId, storagePath }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const body = (await response.json()) as DownloadResponse;
      if (!response.ok || !body.url) {
        throw new Error(body.error ?? "生成下载链接失败");
      }
      window.location.assign(body.url);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "生成下载链接失败");
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      <button disabled={pending} onClick={download} type="button">
        {pending ? "正在生成下载链接…" : `下载 ${fileName}`}
      </button>
      {message ? <p className="auth-message">{message}</p> : null}
    </div>
  );
}
