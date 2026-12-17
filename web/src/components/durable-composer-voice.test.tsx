import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetPending } from "@/lib/durable-pending";
import { asJsonObject, type JsonObject } from "@/lib/json";
import { __resetOperatorCommands, loadOperatorCommands } from "@/lib/operator-config";
import { clearStatus } from "@/lib/status";
import { __resetHandsFree, setHandsFreeEnabled } from "@/lib/stt";
import { server } from "@/test/setup";
import { FakeMediaRecorder, installFakeMediaRecorder, uninstallFakeMediaRecorder } from "@/test/media-recorder";
import { DurableComposer, type DurableComposerProps } from "./durable-composer";

// VOICE IN A DURABLE AGENT'S COMPOSER (fork): the terminal composer's microphone, the same recorder and takeover,
// and a transcript that goes out through the durable send.

async function config(stt: boolean): Promise<void> {
  __resetOperatorCommands();
  const body: JsonObject = { push: false, vapidPublicKey: "", mux: { name: "durable", capabilities: { sendTurn: true }, unsupportedKeys: [], notes: {} } };
  if (stt) body.stt = { provider: "openai-compatible", available: true };
  server.use(http.get("/api/config", () => HttpResponse.json(body)));
  await loadOperatorCommands();
}

function sends(): JsonObject[] {
  const seen: JsonObject[] = [];
  server.use(
    http.post<never, JsonObject>(/\/api\/pane\/[^/]+\/send$/, async ({ request }) => {
      seen.push(asJsonObject(await request.json()) ?? {});
      return HttpResponse.json({ ok: true, outcome: "ok" });
    }),
  );
  return seen;
}

function draw() {
  const props: DurableComposerProps = {
    paneId: "c1",
    turnId: "turn-7",
    status: "idle",
    locked: false,
    lockedWhy: "",
    offline: false,
    display: { open: false, onToggle: vi.fn() },
    onSent: vi.fn(),
    onReload: vi.fn(),
  };
  const router = createMemoryRouter([{ path: "/", element: <DurableComposer {...props} /> }]);
  render(<RouterProvider router={router} />);
}

const field = () => screen.getByPlaceholderText("Message this conversation");
const mic = () => screen.findByRole("button", { name: /record a voice message/i });

async function record(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await mic());
  await waitFor(() => expect(FakeMediaRecorder.instances).toHaveLength(1));
  return FakeMediaRecorder.instances[0]!;
}

beforeAll(() => {
  if (!Element.prototype.scrollTo) Element.prototype.scrollTo = () => {};
});
beforeEach(() => {
  clearStatus();
  __resetPending();
  __resetHandsFree();
  installFakeMediaRecorder();
});
afterEach(() => {
  uninstallFakeMediaRecorder();
  __resetHandsFree();
  __resetOperatorCommands();
});

describe("DurableComposer — the microphone", () => {
  it("is not drawn when the bridge has no speech provider: the empty field keeps Send", async () => {
    await config(false);
    draw();
    expect(await screen.findByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /record a voice message/i })).toBeNull();
  });

  it("is the primary button while the field is empty, and Send takes its place once there is a draft", async () => {
    await config(true);
    draw();
    expect(await mic()).toBeInTheDocument();
    const user = userEvent.setup();
    await user.type(field(), "hello");
    expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument();
    // A second microphone stands beside Send, for dictating into the draft.
    expect(screen.getByRole("button", { name: /record a voice message/i })).toBeInTheDocument();
  });

  it("puts a finished transcript in the draft, and sends nothing", async () => {
    await config(true);
    const seen = sends();
    server.use(http.post("/api/stt", () => HttpResponse.json({ ok: true, text: "check the logs" })));
    draw();
    const user = userEvent.setup();
    const recorder = await record(user);
    act(() => recorder.finish());
    await waitFor(() => expect(field()).toHaveValue("check the logs"));
    expect(seen).toEqual([]);
  });

  it("with hands-free on, sends the transcript at once through the durable send", async () => {
    await config(true);
    setHandsFreeEnabled(true);
    const seen = sends();
    server.use(http.post("/api/stt", () => HttpResponse.json({ ok: true, text: "check the logs" })));
    draw();
    const user = userEvent.setup();
    const recorder = await record(user);
    act(() => recorder.finish());
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toMatchObject({ text: "check the logs", turnId: "turn-7" });
    expect(field()).toHaveValue("");
  });
});
