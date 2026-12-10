import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetPending } from "@/lib/durable-pending";
import { asJsonObject, type JsonObject } from "@/lib/json";
import { __resetOperatorCommands, loadOperatorCommands } from "@/lib/operator-config";
import { server } from "@/test/setup";
import { DurableComposer, type DurableComposerProps } from "./durable-composer";

// PHOTOS AND FILES IN A DURABLE AGENT'S COMPOSER (fork, WIRE.md 7.18): picked and uploaded as for a terminal pane,
// shown as chips, and named on the send by upload id.

async function config(): Promise<void> {
  __resetOperatorCommands();
  server.use(
    http.get("/api/config", () =>
      HttpResponse.json({ push: false, vapidPublicKey: "", mux: { name: "durable", capabilities: { sendTurn: true }, unsupportedKeys: [], notes: {} } }),
    ),
  );
  await loadOperatorCommands();
}

function stubs() {
  const sends: JsonObject[] = [];
  let uploads = 0;
  server.use(
    http.post(/\/api\/pane\/[^/]+\/upload$/, () => {
      uploads += 1;
      return HttpResponse.json({ ok: true, path: `/state/uploads/c1-mabc1${String(uploads)}-0123abc${String(uploads)}.png` });
    }),
    http.post<never, JsonObject>("/api/send", async ({ request }) => {
      sends.push(asJsonObject(await request.json()) ?? {});
      return HttpResponse.json({ offers: [], receipt: { outcome: "sent", keys: [], acknowledged: "x" } });
    }),
  );
  return { sends, uploads: () => uploads };
}

function draw() {
  const props: DurableComposerProps = {
    paneId: "c1",
    turnId: "turn-7",
    status: "idle",
    sendProtocol: true,
    locked: false,
    lockedWhy: "",
    offline: false,
    display: { open: false, onToggle: vi.fn() },
    onSent: vi.fn(),
    onReload: vi.fn(),
  };
  const router = createMemoryRouter([{ path: "/", element: <DurableComposer {...props} /> }]);
  const { container } = render(<RouterProvider router={router} />);
  return container;
}

const PNG = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "shot.png", { type: "image/png" });

beforeAll(() => {
  if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};
  if (!URL.createObjectURL) URL.createObjectURL = () => "blob:x";
  if (!URL.revokeObjectURL) URL.revokeObjectURL = () => {};
});
beforeEach(async () => {
  __resetPending();
  await config();
});

describe("DurableComposer — photos and files", () => {
  it("uploads a picked photo, shows it as a chip, and sends it by upload id with the words", async () => {
    const { sends, uploads } = stubs();
    const container = draw();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /attach/i }));
    const photos = container.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')!;
    await user.upload(photos, PNG());
    await waitFor(() => expect(uploads()).toBe(1));
    const list = await screen.findByLabelText(/attachments/i);
    expect(list.children).toHaveLength(1);
    await user.type(screen.getByPlaceholderText("Message this conversation"), "what is this");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]).toMatchObject({ text: "what is this", attachments: [{ id: "c1-mabc11-0123abc1.png", name: "shot.png" }] });
    await waitFor(() => expect(screen.queryByLabelText(/attachments/i)).toBeNull());
  });

  it("a photo with no words sends its name as the text", async () => {
    const { sends, uploads } = stubs();
    const container = draw();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /attach/i }));
    await user.upload(container.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"]')!, PNG());
    await waitFor(() => expect(uploads()).toBe(1));
    await user.click(await screen.findByRole("button", { name: "Send" }));
    await waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]).toMatchObject({ text: "shot.png", attachments: [{ id: "c1-mabc11-0123abc1.png", name: "shot.png" }] });
  });
});
