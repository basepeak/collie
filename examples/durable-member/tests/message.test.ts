// A WalkyTalky message a program sends from a pane (WIRE.md 7.17): appended as a `message` event, checked, never cut.
import { describe, expect, test } from "bun:test";
import { api, call, type Dial } from "./client.ts";
import { createCore, type SendContext } from "../../../packages/durable-sdk/src/core/index.ts";

function open() {
  const core = createCore({ hostName: "assistant" });
  const pane = core.workspace("w", { title: "w", cwd: "/srv/ok" }).tab("t", { title: "t" }).pane("p", { title: "p", harness: "pi" });
  core.ready();
  const dial: Dial = { handler: (r) => core.handle(r), version: 1 };
  return { pane, dial };
}

describe("a message event", () => {
  test("goes out on the pane's events as it was given", async () => {
    const { pane, dial } = open();
    pane.event({ type: "message", requestId: "msg-0001", to: "tk/w2:p1#ab12", body: "Tests are green.\nYou can merge.", subject: "tests are green" });
    pane.event({ type: "message", requestId: "msg-0002", replyTo: "wt_aaaaaaaaaaa1", body: "ok" });
    const events = (await api.events(dial, "p", 0)).body.events.filter((e: { type: string }) => e.type === "message");
    expect(events).toEqual([
      { type: "message", requestId: "msg-0001", to: "tk/w2:p1#ab12", body: "Tests are green.\nYou can merge.", subject: "tests are green" },
      { type: "message", requestId: "msg-0002", replyTo: "wt_aaaaaaaaaaa1", body: "ok" },
    ]);
  });

  test("carries `outside: true`, and leaves the flag out when it is false", async () => {
    const { pane, dial } = open();
    pane.event({ type: "message", requestId: "msg-0003", to: "tk/w2:p1", body: "please run the tests", outside: true });
    pane.event({ type: "message", requestId: "msg-0004", to: "tk/w2:p1", body: "and again", outside: false });
    const events = (await api.events(dial, "p", 0)).body.events.filter((e: { type: string }) => e.type === "message");
    expect(events).toEqual([
      { type: "message", requestId: "msg-0003", to: "tk/w2:p1", body: "please run the tests", outside: true },
      { type: "message", requestId: "msg-0004", to: "tk/w2:p1", body: "and again" },
    ]);
    expect(() => pane.event({ type: "message", requestId: "msg-0005", to: "x/y", body: "hi", outside: "yes" as unknown as boolean })).toThrow(TypeError);
  });

  test("is refused, not cut: an empty or long body, no address and no reply, a bad request id", () => {
    const { pane } = open();
    expect(() => pane.event({ type: "message", requestId: "msg-0001", to: "x/y", body: "  " })).toThrow(TypeError);
    expect(() => pane.event({ type: "message", requestId: "msg-0001", to: "x/y", body: "é".repeat(4001) })).toThrow(TypeError);
    expect(() => pane.event({ type: "message", requestId: "msg-0001", body: "hi" })).toThrow(TypeError);
    expect(() => pane.event({ type: "message", requestId: "bad id", to: "x/y", body: "hi" })).toThrow();
    expect(() => pane.event({ type: "message", requestId: "msg-0001", to: "x".repeat(257), body: "hi" })).toThrow(TypeError);
    expect(() => pane.event({ type: "message", requestId: "msg-0001", to: "x/y", body: "é".repeat(4000) })).not.toThrow();
  });
});

describe("a send that carries a walky message", () => {
  const walky = { id: "wt_aaaaaaaaaaa1", kind: "agent" as const, from: { address: "tk/w2:p1#ab12", label: "repo#main", harness: "claude" }, replyTo: null, subject: "tests are green", body: "Tests are green." };

  async function sendWith(extra: Record<string, unknown>) {
    const { pane, dial } = open();
    const seen: SendContext[] = [];
    pane.onSend((_text, o) => void seen.push(o));
    const turnId = (await api.snapshot(dial)).body.panes?.find((p: { id: string }) => p.id === "p")?.turnId;
    const reply = await call(dial, "POST", "/pane/p/send", { requestId: "req-0001", text: "[walky-talky wt_aaaaaaaaaaa1] ...", turnId, ...extra });
    return { reply, seen };
  }

  test("hands the message to onSend beside the text", async () => {
    const { reply, seen } = await sendWith({ walky });
    expect(reply.status).toBe(200);
    expect(seen[0]?.walky).toEqual(walky);
  });

  test("leaves out a walky field that does not read, and still takes the send", async () => {
    for (const bad of [{ ...walky, id: "nope" }, { ...walky, kind: "boss" }, { ...walky, body: "x".repeat(4001) }, { ...walky, from: "tk" }, "text"]) {
      const { reply, seen } = await sendWith({ walky: bad });
      expect(reply.status).toBe(200);
      expect(seen[0]?.walky).toBeUndefined();
    }
  });
});
