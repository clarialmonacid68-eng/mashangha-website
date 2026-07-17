import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OrderFileUpload } from "@/components/workspace/order-file-upload";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("OrderFileUpload", () => {
  it("uploads directly to the provider signed PUT URL", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        json: async () => ({
          upload: {
            bucket: "mshcode-private-123",
            expiresIn: 600,
            headers: { "Content-Type": "application/pdf" },
            storagePath: "orders/order-1/scope.pdf",
            url: "https://signed.example/upload",
          },
        }),
        ok: true,
      })
      .mockResolvedValueOnce({ ok: true, statusText: "OK" });
    vi.stubGlobal("fetch", fetchMock);
    const file = new File(["scope"], "scope.pdf", {
      type: "application/pdf",
    });

    const { container } = render(<OrderFileUpload orderId="order-1" />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]');

    if (!input) {
      throw new Error("file_input_missing");
    }

    fireEvent.change(input, {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenNthCalledWith(
        2,
        "https://signed.example/upload",
        expect.objectContaining({
          body: file,
          headers: { "Content-Type": "application/pdf" },
          method: "PUT",
        }),
      );
    });

    expect(screen.getByDisplayValue("orders/order-1/scope.pdf")).toBeTruthy();
  });
});
