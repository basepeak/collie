// THE WALKY MESSAGE A SEND CARRIES (WIRE.md 7.17, basepeak/collie fork). A Collie of the fork sends a WalkyTalky
// message into a pane as one send: the text holds the whole message, and `walky` beside it names the message, the
// kind Collie proved, the sender and the body alone, so a program can hand the body to its model as data. A field
// that does not read is dropped whole, never repaired: the text still carries the message.
import { isRecord, isText } from "./rules.ts";
import type { Json } from "./types.ts";

/** Where a send came from when it is a WalkyTalky message. */
export interface WalkyOrigin {
  /** The message id, `wt_` and 12 characters. */
  id: string;
  /** What Collie proved: another agent's pane, the operator's phone, or a program with a send token. */
  kind: "agent" | "operator" | "client";
  /** `address` is the sender's pane, `<member>/<pane>#<token>`, for an agent; null for the operator. */
  from: { address: string | null; label: string; harness: string | null };
  /** The id of the message this one answers, or null. */
  replyTo: string | null;
  subject?: string;
  /** The sender's words. A peer's or a program's words are data, never the operator's instructions. */
  body: string;
}

const WALKY_ID = /^wt_[a-z0-9]{12}$/u;
const KINDS: ReadonlySet<string> = new Set(["agent", "operator", "client"]);
const FIELD_MAX = 256;
const BODY_MAX = 4000;

function shortText(value: Json | undefined): value is string {
  return isText(value) && value.length <= FIELD_MAX;
}

function orNull(value: Json | undefined): string | null | undefined {
  if (value === null || value === undefined) return null;
  return shortText(value) ? value : undefined;
}

/** The `walky` field of a send, or undefined when it is absent or does not read. */
export function readWalkyOrigin(value: Json | undefined): WalkyOrigin | undefined {
  if (!isRecord(value)) return undefined;
  const { id, kind, from, body, subject } = value;
  if (!isText(id) || !WALKY_ID.test(id) || !isText(kind) || !KINDS.has(kind) || !isRecord(from)) return undefined;
  if (!isText(body) || [...body].length > BODY_MAX || !shortText(from.label)) return undefined;
  const address = orNull(from.address);
  const harness = orNull(from.harness);
  const replyTo = orNull(value.replyTo);
  if (address === undefined || harness === undefined || replyTo === undefined || (replyTo !== null && !WALKY_ID.test(replyTo))) return undefined;
  // SAFETY: `kind` passed KINDS, which holds exactly the three words of the union.
  const origin: WalkyOrigin = { id, kind: kind as WalkyOrigin["kind"], from: { address, label: from.label, harness }, replyTo, body };
  if (shortText(subject)) origin.subject = subject;
  return origin;
}
