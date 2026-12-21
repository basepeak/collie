// THE FILES A SEND TO A DURABLE AGENT CARRIES (fork, WIRE.md 7.18).
//
// The phone uploads a photo or a file as it does for a terminal pane (`POST /api/upload`, bridge/uploads.ts), and
// then names it on the send by its UPLOAD ID: the file name the bridge minted for it. The id is LOOKED UP among the
// names the uploads folder holds, never joined into a path from the request, so no value from a phone becomes a
// path (CLAUDE.md, "a client-supplied value becomes a path in four places only"). The one path that leaves is the
// folder's own entry, and `containedRealpath` checks it again after symlinks, as every read in the journal does.
//
// An image (png, jpeg, gif, webp, sniffed from the bytes, never the name) of at most 5 MiB goes whole as well, so
// the program can hand it to its model; any other file goes by its path, which a program on this machine reads.

import { readdir, readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";

import { sniffImageType } from "../files-view.ts";
import { containedRealpath } from "../journal/files.ts";
import type { SendAttachment } from "../types.ts";
import { asJsonObject, asJsonString, type JsonValue } from "../../web/src/lib/json.ts";

/** The most files one send carries. */
export const ATTACHMENTS_MAX = 4;
/** The largest image that goes whole, in bytes. */
export const ATTACHMENT_IMAGE_MAX = 5 * 1024 * 1024;

/** An upload id as `uploadPane` mints it: `<pane>-<time>-<8 hex>.<ext>`, with no folder part. */
const UPLOAD_ID = /^[A-Za-z0-9_-]{1,200}-[a-z0-9]{1,16}-[0-9a-f]{8}\.[a-z0-9]{1,10}$/u;

const IMAGES: ReadonlySet<string> = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const FILE_TYPES = new Map<string, string>([
  ["md", "text/markdown"],
  ["json", "application/json"],
  ["csv", "text/csv"],
  ["html", "text/html"],
  ["pdf", "application/pdf"],
  ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ["pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  ["odt", "application/vnd.oasis.opendocument.text"],
  ["ods", "application/vnd.oasis.opendocument.spreadsheet"],
  ["odp", "application/vnd.oasis.opendocument.presentation"],
  // Audio: the bare type, never `audio/ogg; codecs=opus`, since a program reads `type/subtype` only (WIRE.md 7.18).
  ["ogg", "audio/ogg"],
  ["opus", "audio/ogg"],
  ["mp3", "audio/mpeg"],
  ["m4a", "audio/mp4"],
  ["wav", "audio/wav"],
]);

/** One file the phone named: its upload id, and the name its device gave it (display only). */
export interface AttachmentRef {
  readonly id: string;
  readonly name: string;
}

/**
 * The `attachments` field of a send body: undefined when absent or empty, the refs when every entry reads, `null`
 * when one does not or there are too many.
 */
export function readAttachmentRefs(value: JsonValue | undefined): AttachmentRef[] | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > ATTACHMENTS_MAX) return null;
  if (value.length === 0) return undefined;
  const out: AttachmentRef[] = [];
  for (const entry of value) {
    const row = asJsonObject(entry);
    const id = asJsonString(row?.id);
    if (row === undefined || id === undefined || !UPLOAD_ID.test(id)) return null;
    const name = asJsonString(row.name);
    out.push({ id, name: name !== undefined && name.trim() !== "" && name.length <= 256 ? name : id });
  }
  return out;
}

/** The type of a file that is not an image (a PDF, an Office document, audio, a text file), from the extension the bridge gave it at upload. */
function fileType(id: string): string {
  const ext = extname(id).slice(1).toLowerCase();
  return FILE_TYPES.get(ext) ?? "text/plain";
}

/**
 * The files the refs name, read from the uploads folder `dir`, or the reason one is refused: an id the folder does
 * not hold, or one whose real path leaves the folder.
 */
export async function resolveAttachments(refs: readonly AttachmentRef[], dir: string): Promise<SendAttachment[] | { readonly refused: string }> {
  let held: Set<string>;
  try {
    held = new Set(await readdir(dir));
  } catch {
    return { refused: "no uploads" };
  }
  const out: SendAttachment[] = [];
  for (const ref of refs) {
    // A lookup, not a join of the request's value: only a name the folder lists goes on.
    if (!held.has(ref.id)) return { refused: `no upload ${ref.id}` };
    const real = await containedRealpath(join(dir, ref.id), dir);
    if (real === null) return { refused: `upload ${ref.id} leaves the uploads folder` };
    const size = (await stat(real)).size;
    const head = new Uint8Array(await readFile(real).then((b) => b.subarray(0, 64)));
    const image = sniffImageType(head);
    if (image !== null && IMAGES.has(image)) {
      const one: SendAttachment = { name: ref.name, mime: image, size, path: real };
      out.push(size <= ATTACHMENT_IMAGE_MAX ? { ...one, data: (await readFile(real)).toString("base64") } : one);
    } else {
      out.push({ name: ref.name, mime: image ?? fileType(ref.id), size, path: real });
    }
  }
  return out;
}

/** The lines a program without `caps.attachments` gets in its text in place of the files. */
export function attachmentLines(attachments: readonly SendAttachment[]): string {
  return attachments.map((a) => `[file: ${a.name} (${a.mime}) at ${a.path}]`).join("\n");
}
