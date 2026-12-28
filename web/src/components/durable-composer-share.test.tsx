import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetPending } from "@/lib/durable-pending";
import { asJsonObject, type JsonObject } from "@/lib/json";
import { __resetOperatorCommands, loadOperatorCommands, refreshOperatorConfig } from "@/lib/operator-config";
import { __resetAcceptedShare, acceptShare, shareAccepted } from "@/lib/share-inbox";
import { server } from "@/test/setup";
import { DurableComposer, type DurableComposerProps } from "./durable-composer";

// SHARE TO COLLIE (fork, lib/share-target.ts): a WhatsApp voice note the operator confirmed in the share sheet
// (components/share-sheet.tsx) is taken by the composer as if picked: uploaded, shown as a chip, sent by id.

const UPLOAD = { maxBytes: 10 * 1024 * 1024, imageTypes: ["png"], docTypes: ["pdf"], audioTypes: ["ogg", "opus"], textTypes: ["md"] };

async function config(withUpload: boolean): Promise<void> {
  __resetOperatorCommands();
  const body: JsonObject = {
    push: false,
    vapidPublicKey: "",
    mux: { name: "durable", capabilities: { sendTurn: true }, unsupportedKeys: [], notes: {} },
  };
  if (withUpload) body.upload = UPLOAD;
  server.use(http.get("/api/config", () => HttpResponse.json(body)));
  await loadOperatorCommands();
}

function stubs() {
  const sends: JsonObject[] = [];
  const names: string[] = [];
  server.use(
    http.post(/\/api\/pane\/[^/]+\/upload$/, () => {
      names.push("upload");
      return HttpResponse.json({ ok: true, path: `/state/uploads/c1-mabc1${String(names.length)}-0123abc${String(names.length)}.opus` });
    }),
    http.post<never, JsonObject>("/api/send", async ({ request }) => {
      sends.push(asJsonObject(await request.json()) ?? {});
      return HttpResponse.json({ offers: [], receipt: { outcome: "sent", keys: [], acknowledged: "x" } });
    }),
  );
  return { sends, names };
}

/** A voice note the operator confirmed with Attach. */
function acceptedVoiceNote(text = ""): void {
  const voice = new File([new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 2])], "PTT-20261228-WA0003.opus", { type: "audio/ogg" });
  acceptShare({ files: [voice], text, dropped: 0 });
}

const BASE_PROPS: DurableComposerProps = {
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

function draw(over: Partial<DurableComposerProps> = {}) {
  const router = createMemoryRouter([{ path: "/", element: <DurableComposer {...BASE_PROPS} {...over} /> }]);
  return render(<RouterProvider router={router} />);
}

/** The composer behind a lock the test lifts, without remounting it. */
function drawLocked(): () => void {
  let unlock = () => {};
  function Harness() {
    const [locked, setLocked] = useState(true);
    unlock = () => setLocked(false);
    return <DurableComposer {...BASE_PROPS} locked={locked} lockedWhy={locked ? "read-only" : ""} />;
  }
  render(<RouterProvider router={createMemoryRouter([{ path: "/", element: <Harness /> }])} />);
  return () => act(() => unlock());
}

beforeAll(() => {
  if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};
  if (!URL.createObjectURL) URL.createObjectURL = () => "blob:x";
  if (!URL.revokeObjectURL) URL.revokeObjectURL = () => {};
});
beforeEach(() => {
  __resetPending();
  __resetAcceptedShare();
});
afterEach(() => vi.unstubAllGlobals());

describe("DurableComposer — a share the operator confirmed", () => {
  it("takes a shared voice note as a chip and sends it by upload id", async () => {
    await config(true);
    acceptedVoiceNote();
    const { sends, names } = stubs();
    draw();
    await waitFor(() => expect(names).toEqual(["upload"]));
    expect((await screen.findByLabelText(/attachments/i)).children).toHaveLength(1);
    expect(shareAccepted()).toBe(false);
    await userEvent.setup().click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]).toMatchObject({ attachments: [{ id: "c1-mabc11-0123abc1.opus", name: "PTT-20261228-WA0003.opus" }] });
  });

  it("puts shared words after the draft's own", async () => {
    await config(true);
    stubs();
    draw();
    const field = screen.getByPlaceholderText("Message this conversation");
    await userEvent.setup().type(field, "see this");
    act(() => acceptedVoiceNote("from Anna"));
    await waitFor(() => expect(field).toHaveValue("see this\nfrom Anna"));
  });

  it("takes nothing that was not confirmed", async () => {
    await config(true);
    const { names } = stubs();
    draw();
    await new Promise((r) => setTimeout(r, 50));
    expect(names).toEqual([]);
  });

  it("waits while the composer is locked, and takes it once unlocked", async () => {
    await config(true);
    acceptedVoiceNote();
    const { names } = stubs();
    const unlock = drawLocked();
    await new Promise((r) => setTimeout(r, 50));
    expect(names).toEqual([]);
    expect(shareAccepted()).toBe(true);
    unlock();
    await waitFor(() => expect(names).toHaveLength(1));
  });

  it("waits for the host's upload list, and takes it once the list arrives", async () => {
    await config(false);
    acceptedVoiceNote();
    const { names } = stubs();
    draw();
    await new Promise((r) => setTimeout(r, 50));
    expect(names).toEqual([]);
    const body: JsonObject = { push: false, vapidPublicKey: "", upload: UPLOAD, mux: { name: "durable", capabilities: { sendTurn: true }, unsupportedKeys: [], notes: {} } };
    server.use(http.get("/api/config", () => HttpResponse.json(body)));
    await act(() => refreshOperatorConfig());
    await waitFor(() => expect(names).toHaveLength(1));
  });
});
