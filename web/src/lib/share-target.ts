// ── SHARE TO COLLIE (fork): the phone's share sheet as a way in ─────────────────────────────────
//
// The installed app is a Web Share Target ({@link SHARE_TARGET}, vite.config.ts): a WhatsApp voice note,
// a photo or a PDF shared from another app is POSTed as multipart to `<mount>share`.
//
// 1. The service worker (src/sw.ts, {@link receiveShare}) answers it without the network. It keeps the
//    files and the shared words in Cache Storage under this device's own share key, and redirects to
//    `./?share=<id>` (`./?share=failed` when nothing could be kept).
// 2. At boot (router.tsx, lib/share-inbox.ts) the id moves from the address into sessionStorage and the
//    app opens the session this device opens on launch (lib/launch-pane.ts), else the Dashboard.
// 3. THE OPERATOR CONFIRMS (components/share-sheet.tsx). A sheet lists what arrived, file names, sizes and
//    the words, with Attach and Discard. Nothing is uploaded or written into a draft before Attach.
//    The confirmation is the security boundary: any web page can POST a form to this address, and the
//    worker cannot tell that apart from the share sheet (`Sec-Fetch-*` is added after the worker, and
//    a page can suppress its referrer).
// 4. After Attach, the first composer that is ready (hooks/use-shared-files.ts) takes the files through
//    its ordinary attach path: the same size and type checks, the same authenticated upload, the same
//    chips. The operator still taps Send.
//
// Without a service worker in control (the first visit, a browser that dropped it) the POST reaches
// the bridge, which redirects to `./?share=none`, and the app says the share did not arrive.
//
// Worker-safe: no DOM, no storage. The app's half is lib/share-inbox.ts.

import { asJsonNumber, asJsonObject, asJsonString, parseJsonObject } from "./json";
import { mintRequestId } from "./worktree-name";

/** The path the manifest's `share_target.action` names, relative to the mount. */
export const SHARE_PATH = "share";
/** The query that carries a share id to the app. */
export const SHARE_QUERY = "share";
/** The id the bridge answers with when no service worker took the share. */
export const SHARE_NONE = "none";
/** The id the worker answers with when it took the share but could keep nothing of it. */
export const SHARE_FAILED = "failed";
/** The form field the files arrive in. */
export const SHARE_FILES_FIELD = "files";
/** The most files one share keeps: what one send to a durable agent carries. */
export const SHARE_MAX_FILES = 4;
/** The most bytes one share keeps, all files together. The host's own upload cap still applies to each. */
export const SHARE_MAX_BYTES = 100 * 1024 * 1024;
/** The most characters kept of the shared words (title, text and link together). */
export const SHARE_TEXT_MAX = 4000;
/** A share nobody took is gone after this long. */
export const SHARE_TTL_MS = 60 * 60 * 1000;

/**
 * The manifest's `share_target` (vite.config.ts). `accept` is the kinds the bridge takes (bridge/uploads.ts);
 * the bridge still sniffs every file, so this list only decides where Collie shows up in the share sheet.
 */
export const SHARE_TARGET = {
  action: `./${SHARE_PATH}`,
  method: "POST" as const,
  enctype: "multipart/form-data",
  params: {
    title: "title",
    text: "text",
    url: "url",
    files: [
      {
        name: SHARE_FILES_FIELD,
        accept: [
          "audio/*",
          "image/*",
          "application/pdf",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          "application/vnd.oasis.opendocument.text",
          "application/vnd.oasis.opendocument.spreadsheet",
          "application/vnd.oasis.opendocument.presentation",
          "text/*",
          ".ogg",
          ".opus",
          ".m4a",
          ".mp3",
          ".wav",
        ],
      },
    ],
  },
};

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** Whether `id` is one {@link storeShare} minted, {@link SHARE_NONE} or {@link SHARE_FAILED}. */
export function isShareId(id: string): boolean {
  return id === SHARE_NONE || id === SHARE_FAILED || ID.test(id);
}

/** The Cache Storage name for the mount: one per mount, as the worker's other caches are. */
export function shareCacheName(mount: string): string {
  return mount === "/" ? "collie-share" : `collie-share:${mount}`;
}

/** What a share holds once read: the files, the words shared with them (empty when none), and how many files were left out. */
export interface SharedItems {
  readonly files: File[];
  readonly text: string;
  /** Files the share sheet sent that were not kept: past the caps, or gone from the cache since. */
  readonly dropped: number;
}

/**
 * The files and words of a share form, within the caps: at most {@link SHARE_MAX_FILES} non-empty files
 * and `maxBytes` in all (a file that would pass the cap is left out, never cut, and counted in
 * `dropped`), and the title, text and link joined by newlines, each once. Pure.
 */
export function readShareForm(form: FormData, maxBytes: number = SHARE_MAX_BYTES): SharedItems {
  const files: File[] = [];
  let bytes = 0;
  let dropped = 0;
  for (const value of form.getAll(SHARE_FILES_FIELD)) {
    if (!(value instanceof File) || value.size === 0) continue;
    if (files.length >= SHARE_MAX_FILES || bytes + value.size > maxBytes) {
      dropped += 1;
      continue;
    }
    files.push(value);
    bytes += value.size;
  }
  const words: string[] = [];
  for (const key of ["title", "text", "url"]) {
    const value = form.get(key);
    if (value === null || value instanceof File) continue;
    const line = value.trim();
    // Android puts the same words in title and text; a link often sits inside the text already.
    if (line !== "" && !words.some((w) => w.includes(line))) words.push(line);
  }
  return { files, text: words.join("\n").slice(0, SHARE_TEXT_MAX), dropped };
}

const keyOf = (base: string, id: string, part: string) => new Request(`${base}__share/${id}/${part}`);

/** The part of the Cache API the share needs, so a test can hand a map. */
export interface ShareCache {
  put(request: Request, response: Response): Promise<void>;
  match(request: Request): Promise<Response | undefined>;
  delete(request: Request): Promise<boolean>;
  keys(): Promise<readonly Request[]>;
}

/** Keep `items` under a new id at `base` (the mount's absolute URL, ending in `/`); returns the id. */
export async function storeShare(cache: ShareCache, base: string, items: SharedItems, now: number, id: string = mintRequestId()): Promise<string> {
  for (const [n, file] of items.files.entries()) {
    // The bytes, not the File: a Response built from a File another realm made (a test's) would keep its name only.
    await cache.put(keyOf(base, id, String(n)), new Response(await file.arrayBuffer(), { headers: { "content-type": file.type || "application/octet-stream" } }));
  }
  // The record last: a share whose record is there has all its files.
  const meta = { at: now, text: items.text, dropped: items.dropped, files: items.files.map((f) => ({ name: f.name, type: f.type })) };
  await cache.put(keyOf(base, id, "meta"), Response.json(meta));
  return id;
}

/** The record of a share, parsed; null when it is not one. */
interface ShareMeta {
  readonly at: number;
  readonly text: string;
  readonly dropped: number;
  readonly files: readonly { readonly name: string; readonly type: string }[];
}

async function readMeta(response: Response): Promise<ShareMeta | null> {
  const record = parseJsonObject(await response.text().catch(() => ""));
  const at = asJsonNumber(record?.at);
  const raw = record?.files;
  const list = Array.isArray(raw) ? raw : undefined;
  if (record === undefined || at === undefined || list === undefined) return null;
  const files = list.map((entry) => {
    const row = asJsonObject(entry);
    return { name: asJsonString(row?.name) || "shared", type: asJsonString(row?.type) ?? "" };
  });
  return { at, text: (asJsonString(record.text) ?? "").slice(0, SHARE_TEXT_MAX), dropped: asJsonNumber(record.dropped) ?? 0, files };
}

/**
 * The share `id` as files and words, removed from the cache as it is read. `"expired"` when it is gone or
 * older than {@link SHARE_TTL_MS}; `"failed"` when its record does not read. A file gone from the cache
 * since (evicted) counts in `dropped`.
 */
export async function takeShare(cache: ShareCache, base: string, id: string, now: number): Promise<SharedItems | "expired" | "failed"> {
  if (!ID.test(id)) return "failed";
  const response = await cache.match(keyOf(base, id, "meta"));
  if (response === undefined) return "expired";
  const meta = await readMeta(response);
  if (meta === null) {
    await dropShare(cache, base, id);
    return "failed";
  }
  if (now - meta.at > SHARE_TTL_MS) {
    await dropShare(cache, base, id);
    return "expired";
  }
  const files: File[] = [];
  let missing = 0;
  for (const [n, f] of meta.files.entries()) {
    const body = await cache.match(keyOf(base, id, String(n)));
    if (body === undefined) missing += 1;
    else files.push(new File([await body.arrayBuffer()], f.name, { type: f.type }));
  }
  await dropShare(cache, base, id);
  return { files, text: meta.text, dropped: meta.dropped + missing };
}

/** Remove every entry of the share `id`. */
async function dropShare(cache: ShareCache, base: string, id: string): Promise<void> {
  const prefix = `${base}__share/${id}/`;
  for (const request of await cache.keys()) if (request.url.startsWith(prefix)) await cache.delete(request);
}

/** Remove every share older than {@link SHARE_TTL_MS}, and any whose record is missing or does not read. */
export async function sweepShares(cache: ShareCache, base: string, now: number): Promise<void> {
  const ids = new Set<string>();
  const prefix = `${base}__share/`;
  for (const request of await cache.keys()) {
    const id = request.url.slice(prefix.length).split("/")[0] ?? "";
    if (request.url.startsWith(prefix) && ID.test(id)) ids.add(id);
  }
  for (const id of ids) {
    const response = await cache.match(keyOf(base, id, "meta"));
    const meta = response === undefined ? null : await readMeta(response);
    if (meta === null || now - meta.at > SHARE_TTL_MS) await dropShare(cache, base, id);
  }
}

/**
 * The worker's whole answer to a share POST (src/sw.ts): the address to redirect to. The share kept under a
 * new id, after a sweep of old ones; {@link SHARE_FAILED} when the form does not read, nothing came with it,
 * or the cache refuses. `base` is the mount's absolute URL, ending in `/`.
 */
export async function receiveShare(request: Request, openCache: () => Promise<ShareCache>, base: string, now: number): Promise<string> {
  let id = SHARE_FAILED;
  try {
    const items = readShareForm(await request.formData());
    if (items.files.length > 0 || items.text !== "") {
      const cache = await openCache();
      await sweepShares(cache, base, now);
      id = await storeShare(cache, base, items, now);
    }
  } catch {
    id = SHARE_FAILED;
  }
  return `${base}?${SHARE_QUERY}=${id}`;
}
