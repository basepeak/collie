// THE FILES A SEND CARRIES (WIRE.md 7.18, basepeak/collie fork). A Collie of the fork sends a person's photos and
// files with the text, to a program that declares `caps.attachments`. Each names its file on the machine that runs
// that Collie (`path`, under Collie's uploads folder), and an image of at most 5 MiB comes whole as well (`data`), so
// the program can hand it to its model without reading a file. Collie sniffs an image's type from its bytes, never
// from its name, and never calls SVG an image. A list that does not read is a bad request: a send never silently
// loses a file the person attached.
import { isList, isRecord, isSafeInteger, isText } from "./rules.ts";
import type { Json } from "./types.ts";

/** One file a send carries. */
export interface Attachment {
  /** The name the person's device gave the file. Display only. */
  name: string;
  /** The type Collie read off the file: an image's from its bytes. */
  mime: string;
  /** Its size in bytes. */
  size: number;
  /** The file on the machine that runs Collie for this program, under Collie's uploads folder. */
  path: string;
  /** The bytes, for an image (png, jpeg, gif, webp) of at most {@link ATTACHMENT_IMAGE_MAX} bytes; absent otherwise. */
  data?: Uint8Array;
}

/** The most files one send carries. */
export const ATTACHMENTS_MAX = 4;
/** The largest image that comes whole, in bytes. */
export const ATTACHMENT_IMAGE_MAX = 5 * 1024 * 1024;
/** A send's body may be this large when it carries attachments: four whole images in base64, and the text. */
export const SEND_BODY_MAX = 32 * 1024 * 1024;

const IMAGE_TYPES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const MIME = /^[a-z]+\/[a-z0-9.+-]{1,100}$/u;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/u;

function decodeBase64(text: string): Uint8Array | undefined {
  if (text.length % 4 !== 0 || !BASE64.test(text)) return undefined;
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function readOne(value: Json): Attachment | undefined {
  if (!isRecord(value)) return undefined;
  const { name, mime, size, path, data } = value;
  if (!isText(name) || name === "" || name.length > 256) return undefined;
  if (!isText(mime) || !MIME.test(mime)) return undefined;
  if (!isSafeInteger(size) || size < 0) return undefined;
  if (!isText(path) || path === "" || path.length > 4096) return undefined;
  const one: Attachment = { name, mime, size, path };
  if (data === undefined || data === null) return one;
  if (!isText(data) || !IMAGE_TYPES.has(mime)) return undefined;
  const bytes = decodeBase64(data);
  if (bytes === undefined || bytes.byteLength > ATTACHMENT_IMAGE_MAX || bytes.byteLength !== size) return undefined;
  one.data = bytes;
  return one;
}

/**
 * The `attachments` field of a send: undefined when absent or empty, the list when every entry reads, and `null` when
 * any does not (the caller answers 400).
 */
export function readAttachments(value: Json | undefined): Attachment[] | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (!isList(value) || value.length > ATTACHMENTS_MAX) return null;
  if (value.length === 0) return undefined;
  const out: Attachment[] = [];
  for (const entry of value) {
    const one = readOne(entry);
    if (one === undefined) return null;
    out.push(one);
  }
  return out;
}
