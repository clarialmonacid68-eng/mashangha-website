import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ManagedFileDownload } from "@/components/workspace/managed-file-download";

describe("ManagedFileDownload", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requests a server-authorized URL before navigating", async () => {
    const locationAssign = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, assign: locationAssign },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue({ url: "https://signed.example/object" }),
        ok: true,
      }),
    );

    try {
      render(
        <ManagedFileDownload
          fileName="brief.pdf"
          kind="demand_attachment"
          resourceId="demand-1"
          storagePath="demands/demand-1/brief.pdf"
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "下载 brief.pdf" }));

      await waitFor(() => {
        expect(fetch).toHaveBeenCalledWith(
          "/api/files/download",
          expect.objectContaining({ method: "POST" }),
        );
        expect(locationAssign).toHaveBeenCalledWith("https://signed.example/object");
      });
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    }
  });

  it("keeps the browser in place when authorization fails", async () => {
    const locationAssign = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, assign: locationAssign },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        json: vi.fn().mockResolvedValue({ error: "无权访问" }),
        ok: false,
      }),
    );

    try {
      render(
        <ManagedFileDownload
          fileName="evidence.png"
          kind="dispute_evidence"
          resourceId="dispute-1"
          storagePath="disputes/dispute-1/evidence.png"
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "下载 evidence.png" }));

      await waitFor(() => {
        expect(screen.getByText("无权访问")).toBeInTheDocument();
      });
      expect(locationAssign).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    }
  });
});
