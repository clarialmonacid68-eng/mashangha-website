"use client";

import { useState } from "react";

type UploadResponse = {
  upload?: {
    bucket: string;
    headers: Record<string, string>;
    storagePath: string;
    url: string;
  };
  error?: string;
};

/**
 * Uploads to the server-authorized, short-lived provider URL. After a
 * successful upload the hidden inputs retain metadata and the object key only.
 */
export function OrderFileUpload({ orderId }: { orderId: string }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [type, setType] = useState("");
  const [size, setSize] = useState(0);

  async function handleChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    setBusy(true);
    setMessage("正在上传…");

    try {
      const signResponse = await fetch("/api/files/sign", {
        body: JSON.stringify({
          contentType: file.type || null,
          fileName: file.name,
          orderId,
          sizeBytes: file.size,
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const signJson = (await signResponse.json()) as UploadResponse;

      if (!signResponse.ok || !signJson.upload) {
        throw new Error(signJson.error ?? "生成上传签名失败");
      }

      const uploadResponse = await fetch(signJson.upload.url, {
        body: file,
        headers: signJson.upload.headers,
        method: "PUT",
      });

      if (!uploadResponse.ok) {
        throw new Error(uploadResponse.statusText || "上传失败");
      }

      setName(file.name);
      setPath(signJson.upload.storagePath);
      setType(file.type || "");
      setSize(file.size);
      setMessage(`已上传：${file.name}`);
    } catch (uploadError) {
      setName("");
      setPath("");
      setType("");
      setSize(0);
      setMessage(
        uploadError instanceof Error ? uploadError.message : "上传失败",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="file-upload-field">
      <input disabled={busy} onChange={handleChange} type="file" />
      {message ? <p className="auth-message">{message}</p> : null}
      <input name="attachmentName" type="hidden" value={name} readOnly />
      <input name="attachmentPath" type="hidden" value={path} readOnly />
      <input name="attachmentType" type="hidden" value={type} readOnly />
      <input
        name="attachmentSize"
        type="hidden"
        value={String(size)}
        readOnly
      />
    </div>
  );
}
