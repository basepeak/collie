// A WalkyTalky message a program sends from a pane (WIRE.md 7.17): appended as a `message` event, checked, never cut.
import { describe, expect, test } from "bun:test";
import { api, type Dial } from "./client.ts";
import { createCore } from "../../../packages/durable-sdk/src/core/index.ts";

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
