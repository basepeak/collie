import { afterEach, describe, expect, test } from "bun:test";

import { DurableMux, MIN_SNAPSHOT_GAP_MS } from "./adapter.ts";
import type { DurableEventSink } from "./events.ts";
import { FakeDurableClock, FakeDurableProgram, type FakeEvent } from "./fixture.ts";
import { parseEvents, type DurableEvent, type DurableMessageEvent } from "./protocol.ts";
import { programMessageId } from "../../walky/program-road.ts";

// A WALKY MESSAGE FROM A DURABLE AGENT (fork, WIRE.md 7.17): a `message` event in a pane's events, handed to the
// bridge by the pane it came from.

const PANE = "conv-01";
const programs: FakeDurableProgram[] = [];

afterEach(async () => {
  for (const program of programs.splice(0)) await program.close();
});

class Sink implements DurableEventSink {
  readonly types: string[] = [];
  apply(_key: string, events: readonly DurableEvent[]): Promise<number> {
    for (const event of events) this.types.push(event.type);
    return Promise.resolve(events.length);
  }
}

async function rig() {
  const program = await FakeDurableProgram.startWire();
  programs.push(program);
  const clock = new FakeDurableClock();
  const sink = new Sink();
  const adapter = new DurableMux(program.wire(), clock, sink);
  const sync = async () => {
    clock.advance(MIN_SNAPSHOT_GAP_MS + 50);
    await adapter.poll();
    return adapter.syncEvents();
  };
  return { program, adapter, sink, sync };
}

const read = (event: FakeEvent): DurableEvent[] => {
  const parsed = parseEvents(JSON.stringify({ epoch: "e1", next: 1, events: [event] }));
  if (!parsed.ok) throw new Error("not read");
  return [...parsed.value.events];
};

describe("the message event", () => {
  test("is read with its fields", () => {
    expect(read({ type: "message", requestId: "req-0001", to: "tk/w2:p1#ab12", body: "done", subject: "tests are green" })).toEqual([
      { type: "message", requestId: "req-0001", to: "tk/w2:p1#ab12", body: "done", subject: "tests are green" },
    ]);
    expect(read({ type: "message", requestId: "req-0002", replyTo: "wt_aaaaaaaaaaa1", body: "ok" })).toEqual([{ type: "message", requestId: "req-0002", replyTo: "wt_aaaaaaaaaaa1", body: "ok" }]);
  });

  test("reads `outside: true` as the flag, and `false` or no flag as none", () => {
    expect(read({ type: "message", requestId: "req-0003", to: "tk/w2:p1", body: "go", outside: true })).toEqual([{ type: "message", requestId: "req-0003", to: "tk/w2:p1", body: "go", outside: true }]);
    const [plain] = read({ type: "message", requestId: "req-0004", to: "tk/w2:p1", body: "go", outside: false });
    expect(plain?.type).toBe("message");
    expect(plain !== undefined && plain.type === "message" ? plain.outside : "not read").toBeUndefined();
  });

  test("is dropped when `outside` is not a flag", () => {
    expect(read({ type: "message", requestId: "req-0005", to: "tk/w2:p1", body: "go", outside: "yes" })).toEqual([]);
    expect(read({ type: "message", requestId: "req-0006", to: "tk/w2:p1", body: "go", outside: 1 })).toEqual([]);
  });

  test("is dropped with no request id, no body, no address and no reply, or a field past its cap", () => {
    expect(read({ type: "message", to: "x/y", body: "b" })).toEqual([]);
    expect(read({ type: "message", requestId: "req-0001", to: "x/y", body: "" })).toEqual([]);
    expect(read({ type: "message", requestId: "req-0001", body: "b" })).toEqual([]);
    expect(read({ type: "message", requestId: "req-0001", to: "x".repeat(257), body: "b" })).toEqual([]);
    expect(read({ type: "message", requestId: "req-0001", to: "x/y", body: "b".repeat(32 * 1024 + 1) })).toEqual([]);
    expect(read({ type: "message", requestId: "req-0001", to: 7, body: "b" })).toEqual([]);
  });
});

describe("onMessage", () => {
  test("tells the pane the message came from, after the sink took the events", async () => {
    const { program, adapter, sink, sync } = await rig();
    const heard: [string, DurableMessageEvent][] = [];
    const stop = adapter.onMessage((paneId, message) => void heard.push([paneId, message]));
    program.appendEvent(PANE, { type: "message", requestId: "req-0001", to: "tk/w2:p1", body: "hello" });
    await sync();
    expect(sink.types).toEqual(["message"]);
    expect(heard).toEqual([[PANE, { type: "message", requestId: "req-0001", to: "tk/w2:p1", body: "hello" }]]);
    stop();
    program.appendEvent(PANE, { type: "message", requestId: "req-0002", to: "tk/w2:p1", body: "again" });
    await sync();
    expect(heard).toHaveLength(1);
  });

  test("a listener that throws never stops the log", async () => {
    const { program, adapter, sink, sync } = await rig();
    adapter.onMessage(() => {
      throw new Error("boom");
    });
    program.appendEvent(PANE, { type: "message", requestId: "req-0001", to: "tk/w2:p1", body: "hello" });
    program.appendEvent(PANE, { type: "state", state: "idle" });
    await sync();
    expect(sink.types).toEqual(["message", "state"]);
  });
});

describe("programMessageId", () => {
  test("is a walky id, the same for the same event, and another for another pane or request", () => {
    const id = programMessageId("assistant", PANE, "req-0001");
    expect(id).toMatch(/^wt_[a-z0-9]{12}$/u);
    expect(programMessageId("assistant", PANE, "req-0001")).toBe(id);
    expect(programMessageId("assistant", "conv-02", "req-0001")).not.toBe(id);
    expect(programMessageId("assistant", PANE, "req-0002")).not.toBe(id);
  });
});
