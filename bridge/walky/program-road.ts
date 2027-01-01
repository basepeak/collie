// THE PROGRAM ROAD (fork, .adr/0209): a walky message into a durable agent's pane.
//
// A durable agent (ADR 0146) has no screen and no Send Protocol. Its session's one road in is the structured
// driver (surface/durable-driver.ts), the same one a phone send takes: it hands the text to the program as a
// submitted input, by data. This module puts a walky send on that road and gives delivery (deliver.ts) the
// same three answers a Send Protocol gives: an outcome, a stored state, and a take-back.
//
// The driver holds nothing. Where a terminal's Send Protocol holds a send over a draft or a running turn, the
// driver either takes it (a running turn queues it, WIRE.md 7.4) or refuses `not_free` (an ask waits for an
// answer, or the bridge cannot read the program's state now) or `busy` (another send or answer on the same
// conversation holds its lock: the owner's own message, one second earlier). All pass, so this road holds the
// message itself: `held` with the refusal's reason, tried again every {@link PROGRAM_RETRY_MS} while delivery polls, on delivery's one
// clock. Every try is a new request id derived from the send id, because a request id the store settled is
// never run again. A take-back ends the hold; a try already running ends as it ends.
//
// What it does not keep: the holds live in memory. A restart ends an unsettled walky send as delivery ends
// every one (`inbox-only`), and for a durable agent that inbox is the end of the road.

import { createHash } from "node:crypto";

import type { DurableMessageEvent } from "../mux/durable/protocol.ts";
import type { WalkyOrigin } from "../types.ts";
import { readWalkyRequest } from "./parse.ts";
import type { SendInput } from "./service.ts";
import type { SendResult } from "./deliver.ts";

/** How often a held program send is tried again while delivery polls it. */
export const PROGRAM_RETRY_MS = 2000;

/** The most tries one send gets: delivery's clock (60 minutes) at {@link PROGRAM_RETRY_MS}, with room. */
export const PROGRAM_TRIES_MAX = 2000;

/** How long a settled send's state is kept for delivery to read, after its last try. */
export const PROGRAM_KEEP_MS = 2 * 60 * 60 * 1000;

/** What a try needs of the driver: `ProgramDriver.handle`, narrowed to a send. */
export type ProgramHandle = (
  request: { readonly id: string; readonly text: string; readonly mode: "send" },
  target: { readonly session: string; readonly paneId: string; readonly harness: string },
  walky?: WalkyOrigin,
) => Promise<{ readonly receipt?: { readonly outcome: string; readonly reason?: string } }>;

interface Held {
  readonly handle: ProgramHandle;
  readonly target: { readonly session: string; readonly paneId: string; readonly harness: string };
  readonly text: string;
  readonly walky: WalkyOrigin | undefined;
  state: SendResult;
  tries: number;
  lastTry: number;
  running: boolean;
  cancelled: boolean;
}

/** The request id of one try: the send id for the first, then `<send id>-r<n>` (REQUEST_ID: letters, digits, `_` and `-`). */
export function tryIdOf(sendId: string, attempt: number): string {
  return attempt === 0 ? sendId : `${sendId}-r${String(attempt)}`;
}

/** The driver refusals this road holds and tries again, rather than ending: the program cannot take it yet. */
const HOLDABLE: ReadonlySet<string> = new Set(["not_free", "busy"]);

/** A driver refusal this road holds and tries again, rather than ending: the program cannot take it yet. */
function holdable(result: SendResult): boolean {
  return result.outcome === "refused" && result.reason !== undefined && HOLDABLE.has(result.reason);
}

export class ProgramRoad {
  private readonly sends = new Map<string, Held>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly retryMs = PROGRAM_RETRY_MS,
  ) {}

  /** Try the send once. `not_free` or `busy` answers `held`, and the road keeps it to try again on {@link state}. */
  async send(handle: ProgramHandle, target: Held["target"], sendId: string, text: string, walky?: WalkyOrigin): Promise<SendResult> {
    this.sweep();
    const held: Held = { handle, target, text, walky, state: { outcome: "held", reason: "not_free" }, tries: 0, lastTry: 0, running: false, cancelled: false };
    this.sends.set(sendId, held);
    await this.attempt(sendId, held);
    if (held.state.outcome !== "held") this.sends.delete(sendId);
    return held.state;
  }

  /**
   * The send's state for delivery's poll, or null when this road never had it. A held send whose last try is
   * {@link PROGRAM_RETRY_MS} old is tried again in the background; the next poll reads how that ended.
   */
  state(sendId: string): SendResult | null {
    const held = this.sends.get(sendId);
    if (held === undefined) return null;
    if (held.cancelled && !held.running) return { outcome: "cancelled" };
    if (held.state.outcome === "held" && !held.running && !held.cancelled && this.now() - held.lastTry >= this.retryMs) {
      if (held.tries >= PROGRAM_TRIES_MAX) return { outcome: "expired" };
      void this.attempt(sendId, held);
    }
    return held.state;
  }

  /** Take a held send back. A try already running ends as it ends; the next state read says which. */
  cancel(sendId: string): void {
    const held = this.sends.get(sendId);
    if (held === undefined || held.state.outcome !== "held") return;
    held.cancelled = true;
  }

  /** Whether this road holds the send (delivery's take-back and its state read ask here first). */
  has(sendId: string): boolean {
    return this.sends.has(sendId);
  }

  /** Forget the sends that settled, or were tried last, more than {@link PROGRAM_KEEP_MS} ago. */
  private sweep(): void {
    const old = this.now() - PROGRAM_KEEP_MS;
    for (const [sendId, held] of this.sends) if (!held.running && held.lastTry < old) this.sends.delete(sendId);
  }

  private async attempt(sendId: string, held: Held): Promise<void> {
    held.running = true;
    held.lastTry = this.now();
    const id = tryIdOf(sendId, held.tries);
    held.tries += 1;
    let result: SendResult;
    try {
      const answer = await held.handle({ id, text: held.text, mode: "send" }, held.target, held.walky);
      const receipt = answer.receipt;
      result = receipt === undefined ? { outcome: "unknown" } : receipt.reason === undefined ? { outcome: receipt.outcome } : { outcome: receipt.outcome, reason: receipt.reason };
    } catch (err) {
      result = { outcome: "unknown", reason: err instanceof Error ? err.message : String(err) };
    } finally {
      held.running = false;
    }
    // Still held: a take-back that came meanwhile ends it; else it waits for the next poll.
    if (holdable(result)) {
      held.state = held.cancelled ? { outcome: "cancelled" } : { outcome: "held", reason: result.reason === "busy" ? "busy" : "not_free" };
      return;
    }
    held.state = result;
  }
}

/**
 * The walky id of a message a durable agent sent (WIRE.md 7.17): derived from the session, the pane and the
 * program's request id, so the same event read twice is the same message, and the walky service sends it once.
 */
export function programMessageId(session: string, paneId: string, requestId: string): string {
  const digest = createHash("sha256").update(`${session}\u0000${paneId}\u0000${requestId}`).digest();
  const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
  let id = "wt_";
  for (let i = 0; i < 12; i += 1) id += ALPHABET[digest[i]! % ALPHABET.length];
  return id;
}

/** What a durable agent's `message` event sends as: the walky send input, or why it was not read. */
export type ProgramSendRead = { readonly ok: true; readonly input: SendInput } | { readonly ok: false; readonly reason: string };

/**
 * The walky send a durable agent's `message` event makes (WIRE.md 7.17). The event is written as the socket line a
 * terminal pane's `collie walky send` writes and read back through the socket's own reader, so it meets every check
 * that send meets. Only the fields the event names are carried, the outside flag among them, so `outside: true`
 * crosses the space border exactly as `--outside` does.
 */
export function programSendInput(id: string, event: DurableMessageEvent): ProgramSendRead {
  const line = JSON.stringify({
    v: 1,
    op: "send",
    id,
    to: event.to ?? null,
    body: event.body,
    replyTo: event.replyTo ?? null,
    subject: event.subject ?? null,
    outside: event.outside === true,
  });
  const read = readWalkyRequest(line, line.length);
  if (!read.ok) return { ok: false, reason: read.reason };
  const request = read.request;
  if (request.op !== "send") return { ok: false, reason: "not a send" };
  return { ok: true, input: { id: request.id, to: request.to, body: request.body, replyTo: request.replyTo, subject: request.subject, outside: request.outside } };
}
