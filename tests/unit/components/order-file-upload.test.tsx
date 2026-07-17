import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { OrderFileUpload } from "@/components/workspace/order-file-upload";

const authClientMocks = vi.hoisted(() => ({
  createClient: vi.fn(),
}));

vi.mock("@/lib/auth/client", () => ({
  createClient: authClientMocks.createClient,
}));

afterEach(() => {
  cleanup();
  authClientMocks.createClient.mockReset();
  vi.unstubAllGlobals();
});

describe("OrderFileUpload", () => {
  it("uploads a COS-signed URL with PUT and preserves the returned storage path", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            upload: {
              kind: "url",
              storagePath: "orders/order-1/file.pdf",
              uploadUrl: "https://cos.example/upload",
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    render(<OrderFileUpload orderId="order-1" />);

    fireEvent.change(screen.getByLabelText("附件"), {
      target: {
        files: [
          new File(["contents"], "file.pdf", { type: "application/pdf" }),
        ],
      },
    });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "https://cos.example/upload",
        expect.objectContaining({ method: "PUT" }),
      );
    });

    expect(authClientMocks.createClient).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue("orders/order-1/file.pdf")).toBeInTheDocument();
  });
});
