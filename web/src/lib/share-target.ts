// ── SHARE TO COLLIE (fork): the phone's share sheet as a way in ─────────────────────────────────
//
// The installed app is a Web Share Target (vite.config.ts `share_target`): a WhatsApp voice note, a
// photo or a PDF shared from another app is POSTed as multipart to `<mount>share`. Nothing about that
// request is trusted or sent on by itself:
//
// 1. The service worker (src/sw.ts) answers it without the network. It keeps the files and the shared
//    words in Cache Storage under this device's own share key, and redirects to `./?share=<id>`.
// 2. At boot (router.tsx, {@link applyShare}) the id moves from the address into sessionStorage and the
//    app opens the session this device opens on launch (lib/launch-pane.ts), else the Dashboard.
// 3. The first composer that mounts takes the share ({@link takePendingShare}) and hands the files to
//    its ordinary attach path: the same size and type checks, the same authenticated upload, the same
//    chips. The operator still taps Send. A share nobody takes is swept after {@link SHARE_TTL_MS}.
//
// Without a service worker in control (the first visit, a browser that dropped it) the POST reaches
// the bridge, which redirects to `./?share=none`, and the app says the share did not arrive.

/** The path the manifest's `share_target.action` names, relative to the mount. */
export const SHARE_PATH = "share";
/** The query that carries a share id to the app. */
export const SHARE_QUERY = "share";
/** The id the bridge answers with when no service worker took the share. */
export const SHARE_NONE = "none";
/** The most files one share keeps: what one send to a durable agent carries. */
export const SHARE_MAX_FILES = 4;
/** The most bytes one share keeps, all files together. The host's own upload cap still applies to each. */
export const SHARE_MAX_BYTES = 100 * 1024 * 1024;
/** The most characters kept of the shared words (title, text and link together). */
export const SHARE_TEXT_MAX = 4000;
/** A share no composer took is gone after this long. */
export const SHARE_TTL_MS = 60 * 60 * 1000;

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** Whether `id` is one {@link storeShare} minted, or {@link SHARE_NONE}. */
export function isShareId(id: string): boolean {
  return id === SHARE_NONE || ID.test(id);
}

/** The Cache Storage name for the mount: one per mount, as the worker's other caches are. */
export function shareCacheName(mount: string): string {
  return mount === "/" ? "collie-share" : `collie-share:${mount}`;
}

/** What a share holds once read: the files, and the words shared with them (empty when none). */
export interface SharedItems {
  readonly files: File[];
  readonly text: string;
}

/** The record kept beside the files. */
interface ShareMeta {
  readonly at: number;
  readonly text: string;
  readonly files: readonly { readonly name: string; readonly type: string }[];
}

/**
 * The files and words of a share form, within the caps: at most {@link SHARE_MAX_FILES} non-empty files
 * and {@link SHARE_MAX_BYTES} in all (a file that would pass the cap is left out, never cut), and the
 * title, text and link joined by newlines, each once. Pure.
 */
export function readShareForm(form: FormData, maxBytes: number = SHARE_MAX_BYTES): SharedItems & { readonly dropped: number } {
  const files: File[] = [];
  let bytes = 0;
  let dropped = 0;
  for (const value of form.getAll("files")) {
    if (typeof value === "string" || value.size === 0) continue;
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
    if (typeof value !== "string") continue;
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
export async function storeShare(cache: ShareCache, base: string, items: SharedItems, now: number, id: string = crypto.randomUUID()): Promise<string> {
  const meta: ShareMeta = { at: now, text: items.text, files: items.files.map((f) => ({ name: f.name, type: f.type })) };
  for (const [n, file] of items.files.entries()) {
    // The bytes, not the File: a Response built from a File another realm made (a test's) would keep its name only.
    await cache.put(keyOf(base, id, String(n)), new Response(await file.arrayBuffer(), { headers: { "content-type": file.type || "application/octet-stream" } }));
  }
  await cache.put(keyOf(base, id, "meta"), Response.json(meta));
  return id;
}

/** The share `id` as files and words, removed from the cache as it is read; null when it is gone or expired. */
export async function takeShare(cache: ShareCache, base: string, id: string, now: number): Promise<SharedItems | null> {
  if (!ID.test(id)) return null;
  const metaResponse = await cache.match(keyOf(base, id, "meta"));
  if (metaResponse === undefined) return null;
  let meta: ShareMeta;
  try {
    meta = (await metaResponse.json()) as ShareMeta;
  } catch {
    await dropShare(cache, base, id);
    return null;
  }
  const files: File[] = [];
  if (now - meta.at <= SHARE_TTL_MS && Array.isArray(meta.files)) {
    for (const [n, f] of meta.files.entries()) {
      const body = await cache.match(keyOf(base, id, String(n)));
      if (body === undefined) continue;
      files.push(new File([await body.arrayBuffer()], String(f.name || "shared"), { type: String(f.type || "") }));
    }
  }
  await dropShare(cache, base, id);
  if (now - meta.at > SHARE_TTL_MS) return null;
  return { files, text: typeof meta.text === "string" ? meta.text.slice(0, SHARE_TEXT_MAX) : "" };
}

/** Remove every entry of the share `id`. */
async function dropShare(cache: ShareCache, base: string, id: string): Promise<void> {
  const prefix = `${base}__share/${id}/`;
  for (const request of await cache.keys()) if (request.url.startsWith(prefix)) await cache.delete(request);
}

/** Remove every share older than {@link SHARE_TTL_MS}, and any entry whose share has no readable record. */
export async function sweepShares(cache: ShareCache, base: string, now: number): Promise<void> {
  const ids = new Set<string>();
  for (const request of await cache.keys()) {
    const id = request.url.slice(`${base}__share/`.length).split("/")[0] ?? "";
    if (request.url.startsWith(`${base}__share/`) && ID.test(id)) ids.add(id);
  }
  for (const id of ids) {
    const meta = await cache.match(keyOf(base, id, "meta"));
    const at = meta === undefined ? Number.NaN : await meta.json().then((m: ShareMeta) => m.at, () => Number.NaN);
    if (!(now - at <= SHARE_TTL_MS)) await dropShare(cache, base, id);
  }
}
