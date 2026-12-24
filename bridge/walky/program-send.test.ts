import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DurableMessageEvent } from "../mux/durable/protocol.ts";
import type { SendResult, WalkyHost, WalkyPane } from "./deliver.ts";
import { pane, roots } from "./deliver.rig.ts";
import { WalkyLog } from "./log.ts";
import { programMessageId, programSendInput } from "./program-road.ts";
import { WalkyService } from "./service.ts";
import { spaceOf } from "./space.ts";

// A DURABLE AGENT'S MESSAGE ACROSS ITS SPACE (fork, WIRE.md 7.17): a `message` event with `outside: true` crosses
// the space border the way `collie walky send --outside` from a terminal pane does, with the same receipt and the
// same header word. Without the flag it is refused as `outside your space`.

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

class Host implements WalkyHost {
  readonly sends: { pane: string; text: string }[] = [];
  constructor(readonly list: WalkyPane[]) {}
  panes(): readonly WalkyPane[] {
    return this.list;
  }
  send(target: WalkyPane, _sendId: string, text: string): Promise<SendResult> {
    this.sends.push({ pane: target.paneId, text });
    return Promise.resolve({ outcome: "sent" });
  }
  sendState(): SendResult | null {
    return { outcome: "sent" };
  }
  cancelHeld(): void {}
}

const ASSISTANT = spaceOf({ memberId: "local", spaceId: "w1", spaceLabel: "assistant" });
const WORK = spaceOf({ memberId: "local", spaceId: "w2", spaceLabel: "work" });

function rig() {
  const root = mkdtempSync(join(tmpdir(), "walky-program-send-"));
  roots.push(root);
  let clock = 1_786_000_000_000;
  const durable = pane("conv-1", { session: "assistant", label: "assistant#main", space: ASSISTANT });
  const worker = pane("w2:p1", { label: "repo#c", instance: "cccc", space: WORK });
  const host = new Host([durable, worker]);
  const service = new WalkyService({
    log: new WalkyLog(join(root, "walky"), () => clock),
    host,
    memberId: null,
    enabled: () => true,
    machine: "desk",
    keyPem: () => null,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  });
  // The bridge's own path: the event becomes a send input, sent as the durable pane's agent.
  const sendEvent = async (event: DurableMessageEvent) => {
    const read = programSendInput(programMessageId("assistant", "conv-1", event.requestId), event);
    if (!read.ok) throw new Error(read.reason);
    const answer = await service.send(read.input, { kind: "agent", pane: durable });
    if (!answer.ok) throw new Error(answer.error);
    return answer.receipts.map(({ target, state, reason, via }) => ({ target, state, reason, via }));
  };
  return { service, host, sendEvent };
}

const event = (over: Partial<DurableMessageEvent> = {}): DurableMessageEvent => ({ type: "message", requestId: "req-0001", to: "local/w2:p1", body: "please run the tests", ...over });

describe("programSendInput", () => {
  test("carries the outside flag when the event sets it, and false otherwise", () => {
    const id = programMessageId("assistant", "conv-1", "req-0001");
    expect(programSendInput(id, event({ outside: true }))).toEqual({ ok: true, input: { id, to: "local/w2:p1", body: "please run the tests", replyTo: null, subject: null, outside: true } });
    expect(programSendInput(id, event())).toMatchObject({ ok: true, input: { outside: false } });
    expect(programSendInput(id, event({ outside: false }))).toMatchObject({ ok: true, input: { outside: false } });
  });

  test("keeps the subject and a reply as the socket reader reads them", () => {
    const id = programMessageId("assistant", "conv-1", "req-0002");
    expect(programSendInput(id, { type: "message", requestId: "req-0002", replyTo: "wt_aaaaaaaaaaa1", body: "ok", subject: "tests are green now" })).toMatchObject({
      ok: true,
      input: { to: null, replyTo: "wt_aaaaaaaaaaa1", subject: "tests are green now", outside: false },
    });
  });
});

describe("a durable agent's message to a pane of another space", () => {
  test("without the flag ends refused `outside your space`, nothing typed", async () => {
    const r = rig();
    expect(await r.sendEvent(event())).toEqual([{ target: "local/w2:p1", state: "refused", reason: "outside your space", via: undefined }]);
    await r.service.deliverer.settled();
    expect(r.host.sends).toEqual([]);
  });

  test("with `outside: true` is accepted `via: outside`, delivered, and the header carries the outside word", async () => {
    const r = rig();
    expect(await r.sendEvent(event({ outside: true }))).toEqual([{ target: "local/w2:p1", state: "accepted", reason: undefined, via: "outside" }]);
    await r.service.deliverer.settled();
    const id = programMessageId("assistant", "conv-1", "req-0001");
    expect(r.service.status(id).receipts[0]).toMatchObject({ state: "delivered", via: "outside" });
    expect(r.host.sends).toHaveLength(1);
    expect(r.host.sends[0]!.pane).toBe("w2:p1");
    expect(r.host.sends[0]!.text).toStartWith(`[walky-talky ${id}] from agent local/conv-1#aaaa on agent-x in "assistant#main" outside`);
    expect(r.service.status(id).message?.outside).toBe(true);
  });

  test("the same event read twice sends one message", async () => {
    const r = rig();
    await r.sendEvent(event({ outside: true }));
    await r.sendEvent(event({ outside: true }));
    await r.service.deliverer.settled();
    expect(r.host.sends).toHaveLength(1);
  });
});
