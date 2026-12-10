// Photos and files with a send (WIRE.md 7.18, basepeak/collie fork): read whole, an image with its bytes, refused
// whole when one entry does not read, and ignored by a program that does not declare the cap.
import { describe, expect, test } from "bun:test";
import { api, call, type Dial } from "./client.ts";
import { ALL_CAPS, createCore, type SendContext } from "../../../packages/durable-sdk/src/core/index.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

async function sendWith(extra: Record<string, unknown>, attachments = true) {
  const core = createCore({ hostName: "assistant", caps: { ...ALL_CAPS, attachments } });
  const pane = core.workspace("w", { title: "w", cwd: "/srv/ok" }).tab("t", { title: "t" }).pane("p", { title: "p", harness: "pi" });
  core.ready();
  const dial: Dial = { handler: (r) => core.handle(r), version: 1 };
  const seen: SendContext[] = [];
  pane.onSend((_text, o) => void seen.push(o));
  const turnId = (await api.snapshot(dial)).body.panes?.find((p: { id: string }) => p.id === "p")?.turnId;
  const reply = await call(dial, "POST", "/pane/p/send", { requestId: "req-0001", text: "look at this", turnId, ...extra });
  return { reply, seen, hello: (await api.hello(dial)).body };
}

const image = { name: "shot.png", mime: "image/png", size: PNG.byteLength, path: "/state/uploads/p-1.png", data: b64(PNG) };
const pdf = { name: "notes.pdf", mime: "application/pdf", size: 2048, path: "/state/uploads/p-2.pdf" };

describe("attachments on a send", () => {
  test("an image comes with its bytes, a file by its path, and the hello declares the cap", async () => {
    const { reply, seen, hello } = await sendWith({ attachments: [image, pdf] });
    expect(reply.status).toBe(200);
    expect(hello.caps.attachments).toBe(true);
    const got = seen[0]?.attachments ?? [];
    expect(got.map((a) => [a.name, a.mime, a.size, a.path])).toEqual([
      ["shot.png", "image/png", PNG.byteLength, "/state/uploads/p-1.png"],
      ["notes.pdf", "application/pdf", 2048, "/state/uploads/p-2.pdf"],
    ]);
    expect(got[0]?.data).toEqual(PNG);
    expect(got[1]?.data).toBeUndefined();
  });

  test("a list that does not read is a bad request, never a send with a file missing", async () => {
    for (const bad of [[{ ...image, data: "not base64!" }], [{ ...pdf, data: b64(PNG) }], [{ ...image, size: 1 }], [pdf, pdf, pdf, pdf, pdf], "x"]) {
      const { reply, seen } = await sendWith({ attachments: bad });
      expect(reply.status).toBe(400);
      expect(seen).toHaveLength(0);
    }
  });

  test("a program without the cap takes the send and sees no attachments", async () => {
    const { reply, seen, hello } = await sendWith({ attachments: [image] }, false);
    expect(reply.status).toBe(200);
    expect(hello.caps.attachments === true).toBe(false);
    expect(seen[0]?.attachments).toBeUndefined();
  });

  test("no attachments field: the send is as before", async () => {
    const { reply, seen } = await sendWith({});
    expect(reply.status).toBe(200);
    expect(seen[0]?.attachments).toBeUndefined();
  });
});
