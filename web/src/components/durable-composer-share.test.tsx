import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetPending } from "@/lib/durable-pending";
import { asJsonObject, type JsonObject } from "@/lib/json";
import { __resetOperatorCommands, loadOperatorCommands } from "@/lib/operator-config";
import { PENDING_KEY } from "@/lib/share-inbox";
import { storeShare } from "@/lib/share-target";
import { server } from "@/test/setup";
import { DurableComposer, type DurableComposerProps } from "./durable-composer";

// SHARE TO COLLIE (fork, lib/share-target.ts): a WhatsApp voice note shared from the phone's share sheet waits in
// Cache Storage, and the composer that opens next takes it as if picked: uploaded, shown as a chip, sent by id.

const ID = "0123abcd-0123-4abc-8def-0123456789ab";
const UPLOAD = { maxBytes: 10 * 1024 * 1024, imageTypes: ["png"], docTypes: ["pdf"], audioTypes: ["ogg", "opus"], textTypes: ["md"] };

async function config(upload: object | undefined): Promise<void> {
  __resetOperatorCommands();
  server.use(
    http.get("/api/config", () =>
      HttpResponse.json({
        push: false,
        vapidPublicKey: "",
        mux: { name: "durable", capabilities: { sendTurn: true }, unsupportedKeys: [], notes: {} },
        ...(upload ? { upload } : {}),
      }),
    ),
  );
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

/** A Cache Storage holding one share, as the service worker left it. */
async function sharedVoiceNote(text = ""): Promise<void> {
  const map = new Map<string, Response>();
  const cache = {
    put: async (r: Request, res: Response) => void map.set(r.url, res),
    match: async (r: Request) => map.get(r.url)?.clone(),
    delete: async (r: Request) => map.delete(r.url),
    keys: async () => [...map.keys()].map((u) => new Request(u)),
  };
  vi.stubGlobal("caches", { open: async () => cache });
  const voice = new File([new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 2])], "PTT-20261228-WA0003.opus", { type: "audio/ogg" });
  await storeShare(cache, `${location.origin}/`, { files: [voice], text }, Date.now(), ID);
  sessionStorage.setItem(PENDING_KEY, ID);
}

function draw(over: Partial<DurableComposerProps> = {}) {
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
    ...over,
  };
  const router = createMemoryRouter([{ path: "/", element: <DurableComposer {...props} /> }]);
  return render(<RouterProvider router={router} />);
}

beforeAll(() => {
  if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};
  if (!URL.createObjectURL) URL.createObjectURL = () => "blob:x";
  if (!URL.revokeObjectURL) URL.revokeObjectURL = () => {};
});
beforeEach(() => {
  __resetPending();
  sessionStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("DurableComposer — a share from the phone", () => {
  it("takes a shared voice note as a chip and sends it by upload id", async () => {
    await config(UPLOAD);
    await sharedVoiceNote();
    const { sends, names } = stubs();
    draw();
    await waitFor(() => expect(names).toEqual(["upload"]));
    expect((await screen.findByLabelText(/attachments/i)).children).toHaveLength(1);
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(sends).toHaveLength(1));
    expect(sends[0]).toMatchObject({ attachments: [{ id: "c1-mabc11-0123abc1.opus", name: "PTT-20261228-WA0003.opus" }] });
  });

  it("puts shared words into the draft", async () => {
    await config(UPLOAD);
    await sharedVoiceNote("from Anna");
    stubs();
    draw();
    await waitFor(() => expect(screen.getByPlaceholderText("Message this conversation")).toHaveValue("from Anna"));
  });

  it("waits while the composer is locked, and takes it once unlocked", async () => {
    await config(UPLOAD);
    await sharedVoiceNote();
    const { names } = stubs();
    const view = draw({ locked: true, lockedWhy: "read-only" });
    await new Promise((r) => setTimeout(r, 50));
    expect(names).toEqual([]);
    expect(sessionStorage.getItem(PENDING_KEY)).toBe(ID);
    const props: DurableComposerProps = {
      paneId: "c1", turnId: "turn-7", status: "idle", sendProtocol: true, locked: false, lockedWhy: "", offline: false,
      display: { open: false, onToggle: vi.fn() }, onSent: vi.fn(), onReload: vi.fn(),
    };
    view.rerender(<RouterProvider router={createMemoryRouter([{ path: "/", element: <DurableComposer {...props} /> }])} />);
    await waitFor(() => expect(names).toHaveLength(1));
  });

  it("says so when the share never reached the service worker", async () => {
    await config(UPLOAD);
    sessionStorage.setItem(PENDING_KEY, "none");
    stubs();
    const spy = vi.spyOn(await import("@/lib/status"), "setStatus");
    draw();
    await waitFor(() => expect(spy).toHaveBeenCalledWith("The share did not reach Collie. Open Collie once, then share again.", "error"));
  });
});
