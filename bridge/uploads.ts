import { readdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";

// Uploaded attachments (server.ts uploadPane → `<stateDir>/uploads/`) are referenced by path in a
// message and then never needed again, so nothing deletes them. This sweep prunes anything older
// than the TTL. The decision — which names are stale — is a pure, tested function; the runner that
// stats the dir and unlinks takes an injectable fs surface so it too can be exercised without disk.

// Upload limits. Herdr's socket only carries text/keys, so we can't paste a file into the terminal
// — instead we save it to a host file and the client references its path in the message (the agent
// reads images, text files, and documents by path). See `uploadPane()` in bridge/server.ts.
//
// The limit lives HERE, next to the sweep, rather than in server.ts, because two independent places
// enforce it: the handler that writes the file, and the lead's upload forward, which rejects an
// oversize body BEFORE spending a phone's cellular uplink on a peer that would only reject it
// (CREW_PROTOCOL.md §13). One rule, two enforcers — a second copy would drift.
//
// The number itself is per install (`COLLIE_MAX_UPLOAD_MB`), so it is no longer a constant: both
// enforcers take it as an argument. In a crew the two ends can therefore disagree, and the PEER's
// number is the one that decides — the lead's pre-check only saves an uplink. Keep the crew's
// members on the same number, or a member with a smaller cap refuses what its lead let through.

/** Largest attachment accepted, decoded, when the operator sets nothing. */
export const DEFAULT_MAX_UPLOAD_MB = 10;
/** {@link DEFAULT_MAX_UPLOAD_MB} in bytes — the fallback `bridge/config.ts` resolves to. */
export const DEFAULT_MAX_UPLOAD_BYTES = DEFAULT_MAX_UPLOAD_MB * 1024 * 1024;
/**
 * Multipart wraps the file in a boundary + part headers, so a legitimately-sized file arrives a
 * little over the cap on the wire. Allow a small slack for a Content-Length pre-check, which is
 * always about the *encoded* body.
 */
export const MAX_UPLOAD_OVERHEAD = 64 * 1024; // 64 KB

/**
 * Whether a declared `Content-Length` is already too big to be a legal upload. Pure, and shared by
 * both enforcement points so "too large" means the same number on one machine. A missing or
 * unparseable length is NOT oversize here — the handler's own post-parse check is what catches a
 * lying client (and `maxRequestBodySize` catches the rest).
 */
export function uploadTooLarge(contentLength: string | null, maxBytes: number): boolean {
  const declared = Number(contentLength);
  return Number.isFinite(declared) && declared > maxBytes + MAX_UPLOAD_OVERHEAD;
}

/** Uploads older than this are swept (Herdr already read them by path; they're single-use). */
export const UPLOAD_TTL_MS = 48 * 60 * 60 * 1000; // 48 h
/** How often the runner re-sweeps after the startup pass. */
export const SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 h

/**
 * How many leading bytes {@link imageExtFromBytes} needs. The longest signature we check is WebP's,
 * which is "RIFF" at 0 plus "WEBP" at 8 — twelve bytes.
 */
export const SNIFF_BYTES = 12;

/**
 * The upload allow-list, keyed by what the file IS rather than by what the client SAID it is.
 *
 * This used to be a lookup on the multipart part's Content-Type, which the client writes.
 * `IMAGE_EXT["__proto__"]` is Object.prototype and `IMAGE_EXT["constructor"]` is Object; both are
 * truthy, so both passed the check. Sniffing removes the lookup entirely.
 *
 * SVG is absent on purpose and must stay absent — it is script-bearing markup, not a raster image.
 */
/** The image formats Collie takes, as bare lowercase extensions. Published on `/api/config`. */
export const IMAGE_EXTS: readonly string[] = ["png", "jpg", "gif", "webp"];

const SIGNATURES: { ext: string; bytes: number[]; at: number }[] = [
  { ext: "png", at: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { ext: "jpg", at: 0, bytes: [0xff, 0xd8, 0xff] },
  { ext: "gif", at: 0, bytes: [0x47, 0x49, 0x46, 0x38] },
  { ext: "webp", at: 0, bytes: [0x52, 0x49, 0x46, 0x46] },
  { ext: "webp", at: 8, bytes: [0x57, 0x45, 0x42, 0x50] },
];

function matchesAt(head: Uint8Array, at: number, bytes: readonly number[]): boolean {
  if (head.length < at + bytes.length) return false;
  return bytes.every((b, i) => head[at + i] === b);
}

/**
 * The file extension implied by a file's leading bytes, or null if they are not one of the four
 * image formats Collie accepts. Pure — the whole decision, unit-tested.
 */
export function imageExtFromBytes(head: Uint8Array): string | null {
  for (const ext of IMAGE_EXTS) {
    const rows = SIGNATURES.filter((s) => s.ext === ext);
    // `every` on an empty list is true, which would type EVERY file as the first ext whose rows
    // someone deleted. No signature, no match.
    if (rows.length > 0 && rows.every((r) => matchesAt(head, r.at, r.bytes))) return ext;
  }
  return null;
}

// ── Audio ─────────────────────────────────────────────────────────────────────────────────────
//
// A voice note (WhatsApp's is Opus in an Ogg container, `audio/ogg; codecs=opus`, named `.opus` or
// `.ogg`) is binary, so the text path refuses it. Each format taken here has a signature, so it is
// taken the way an image is: by its bytes. The name only chooses between `.ogg` and `.opus` for an Ogg
// file, both of which are the same container. Nothing here decodes it; the agent reads it by path.

/** The audio formats Collie takes, as bare lowercase extensions. Published on `/api/config`. */
export const AUDIO_EXTS: readonly string[] = ["ogg", "opus", "mp3", "m4a", "wav"];

/** The MP4 brands an audio-only file declares (`M4A `, `M4B `); any other brand counts only under a `.m4a` name. */
const M4A_BRANDS: ReadonlySet<string> = new Set(["M4A ", "M4B "]);

/**
 * The first packet of an Ogg stream, after the first page's header (27 bytes) and its segment
 * table: `OpusHead` for Opus, `\x01vorbis` for Vorbis. Anything else in an Ogg (Theora video, an
 * unknown codec) is refused.
 */
function oggCodec(head: Uint8Array): "opus" | "vorbis" | null {
  if (head.length < 27) return null;
  const start = 27 + head[26]!;
  if (matchesAt(head, start, [0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64])) return "opus";
  if (matchesAt(head, start, [0x01, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73])) return "vorbis";
  return null;
}

/** Whether the head is an MPEG audio layer III frame header (an MP3 without an ID3 tag). */
function mp3Frame(head: Uint8Array): boolean {
  if (head.length < 3 || head[0] !== 0xff) return false;
  const b1 = head[1]!;
  // 11 sync bits, a version that is not "reserved" (01), layer III (01).
  if ((b1 & 0xe0) !== 0xe0 || (b1 & 0x18) === 0x08 || (b1 & 0x06) !== 0x02) return false;
  const bitrate = head[2]! >> 4;
  const rate = (head[2]! >> 2) & 0x03;
  return bitrate !== 0x0f && rate !== 0x03;
}

/**
 * The audio extension a file's leading bytes imply, or null. `name` only picks `opus` over `ogg`
 * for an Opus stream, and lets an MP4 with a general brand count as `.m4a`. Pure — unit-tested.
 */
export function audioExtFromBytes(head: Uint8Array, name = ""): string | null {
  const claimed = extFromName(name);
  if (matchesAt(head, 0, [0x4f, 0x67, 0x67, 0x53])) {
    const codec = oggCodec(head);
    if (codec === null) return null;
    return codec === "opus" && claimed === "opus" ? "opus" : "ogg";
  }
  if (matchesAt(head, 0, [0x49, 0x44, 0x33]) || mp3Frame(head)) return "mp3"; // "ID3", or a bare frame
  if (matchesAt(head, 4, [0x66, 0x74, 0x79, 0x70])) {
    // "ftyp": an MP4 file. Audio by its brand, or by its name when the brand is a general one.
    const brand = String.fromCharCode(...head.subarray(8, 12));
    return M4A_BRANDS.has(brand) || claimed === "m4a" ? "m4a" : null;
  }
  if (matchesAt(head, 0, [0x52, 0x49, 0x46, 0x46]) && matchesAt(head, 8, [0x57, 0x41, 0x56, 0x45])) return "wav"; // RIFF…WAVE
  return null;
}

// ── Office documents ─────────────────────────────────────────────────────────────────────────
//
// A PDF is taken by its name plus its signature, with the text types below. A docx, xlsx or pptx
// (Office Open XML) and an odt, ods or odp (OpenDocument) are ZIP archives, so their first bytes
// say only "ZIP". What makes one a document is what the archive lists, so the
// check reads the archive's central directory, the table of entry names at its end, and nothing
// else. No entry is ever inflated: a zip bomb is only dangerous when something unpacks it, and the
// directory is read under a fixed byte cap ({@link ZIP_DIR_MAX_BYTES}) whatever the archive claims.
//
// - Office Open XML: `[Content_Types].xml` plus entries under exactly one of `word/`, `xl/`, `ppt/`.
// - OpenDocument: the first entry is `mimetype`, stored uncompressed, whose bytes name the kind
//   (the format's own rule, ODF 1.2 part 3 §3.3), and the archive lists `content.xml`.
//
// Anything else that is a ZIP (a renamed `.zip`, a `.jar`, an `.epub`) is refused: it is binary,
// so the text path's veto refuses it too.

/** The Office formats Collie takes, as bare lowercase extensions. Published as `/api/config`'s `docTypes`. */
export const OFFICE_EXTS: readonly string[] = ["docx", "xlsx", "pptx", "odt", "ods", "odp"];

const ZIP_LOCAL = [0x50, 0x4b, 0x03, 0x04]; // "PK\x03\x04", a local file header
const ZIP_EOCD = 0x06054b50; // end of central directory record
const ZIP_CENTRAL = 0x02014b50; // central directory file header
const ZIP_EOCD_BYTES = 22;
/** How many trailing bytes hold the end record: its 22 bytes plus the longest archive comment. */
export const ZIP_TAIL_BYTES = ZIP_EOCD_BYTES + 0xffff;
/** The largest central directory read. An Office file's is a few kilobytes; more is not one. */
export const ZIP_DIR_MAX_BYTES = 1024 * 1024;
/** The most entries read from it. */
export const ZIP_DIR_MAX_ENTRIES = 10_000;

const OOXML_PARTS: readonly (readonly [string, string])[] = [
  ["word/", "docx"],
  ["xl/", "xlsx"],
  ["ppt/", "pptx"],
];

const ODF_TYPES = new Map<string, string>([
  ["application/vnd.oasis.opendocument.text", "odt"],
  ["application/vnd.oasis.opendocument.spreadsheet", "ods"],
  ["application/vnd.oasis.opendocument.presentation", "odp"],
]);

/** Whether a head of bytes starts like a ZIP archive. Pure. */
export function looksLikeZip(head: Uint8Array): boolean {
  return matchesAt(head, 0, ZIP_LOCAL);
}

/** Where the central directory lies, from the end record. */
export interface ZipDirectory {
  readonly offset: number;
  readonly length: number;
  readonly entries: number;
}

/**
 * The central directory's place, read from the end record found in `tail`, the last bytes of a file
 * of `size` bytes; null when there is no end record, the archive spans disks, uses ZIP64, or
 * points outside the file or past the caps. Pure — unit-tested.
 */
export function zipDirectory(tail: Uint8Array, size: number): ZipDirectory | null {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const tailStart = size - tail.length;
  for (let at = tail.length - ZIP_EOCD_BYTES; at >= 0; at--) {
    if (view.getUint32(at, true) !== ZIP_EOCD) continue;
    // The comment must run exactly to the end, or this is a stray signature inside it.
    if (at + ZIP_EOCD_BYTES + view.getUint16(at + 20, true) !== tail.length) continue;
    const disk = view.getUint16(at + 4, true);
    const dirDisk = view.getUint16(at + 6, true);
    const entries = view.getUint16(at + 10, true);
    const length = view.getUint32(at + 12, true);
    const offset = view.getUint32(at + 16, true);
    if (disk !== 0 || dirDisk !== 0) return null;
    if (entries === 0xffff || length === 0xffffffff || offset === 0xffffffff) return null;
    if (entries === 0 || entries > ZIP_DIR_MAX_ENTRIES || length > ZIP_DIR_MAX_BYTES) return null;
    if (offset + length > tailStart + at) return null;
    return { offset, length, entries };
  }
  return null;
}

/**
 * The entry names a central directory lists, or null when it does not read as one. Pure. Names are
 * decoded as UTF-8; only the names are read, never the entries.
 */
export function zipEntryNames(dir: Uint8Array, entries: number): string[] | null {
  const view = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const decoder = new TextDecoder();
  const names: string[] = [];
  let at = 0;
  for (let i = 0; i < entries; i++) {
    if (at + 46 > dir.length || view.getUint32(at, true) !== ZIP_CENTRAL) return null;
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const end = at + 46 + nameLength;
    if (end > dir.length) return null;
    names.push(decoder.decode(dir.subarray(at + 46, end)));
    at = end + extraLength + commentLength;
  }
  return names;
}

/** The OpenDocument kind its first entry names: `mimetype`, stored, with the type as its bytes. */
function odfExt(head: Uint8Array): string | null {
  if (head.length < 30) return null;
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const method = view.getUint16(8, true);
  const length = view.getUint32(18, true);
  const nameLength = view.getUint16(26, true);
  const extraLength = view.getUint16(28, true);
  const decoder = new TextDecoder();
  if (method !== 0 || nameLength !== 8 || length > 100) return null;
  if (decoder.decode(head.subarray(30, 38)) !== "mimetype") return null;
  const start = 30 + nameLength + extraLength;
  if (start + length > head.length) return null;
  return ODF_TYPES.get(decoder.decode(head.subarray(start, start + length))) ?? null;
}

/**
 * The Office extension a ZIP archive is, from its leading bytes and its entry names, or null when it
 * is no document Collie takes. Pure — the whole decision, unit-tested.
 */
export function officeExt(head: Uint8Array, names: readonly string[]): string | null {
  if (!looksLikeZip(head)) return null;
  const listed = new Set(names);
  if (listed.has("[Content_Types].xml")) {
    const kinds = OOXML_PARTS.filter(([prefix]) => names.some((n) => n.startsWith(prefix)));
    return kinds.length === 1 ? kinds[0]![1] : null;
  }
  if (listed.has("mimetype") && listed.has("content.xml")) return odfExt(head);
  return null;
}

/** The slice of a Blob the directory read needs, so a test can hand a byte array. */
export interface SizedBytes {
  readonly size: number;
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

/**
 * The entry names of a ZIP upload, read from its end record and central directory only, or null
 * when it is not a readable ZIP. Reads at most {@link ZIP_TAIL_BYTES} plus
 * {@link ZIP_DIR_MAX_BYTES}, whatever the file claims.
 */
export async function readZipNames(file: SizedBytes): Promise<string[] | null> {
  const tailStart = Math.max(0, file.size - ZIP_TAIL_BYTES);
  const tail = new Uint8Array(await file.slice(tailStart, file.size).arrayBuffer());
  const dir = zipDirectory(tail, file.size);
  if (dir === null) return null;
  const bytes = new Uint8Array(await file.slice(dir.offset, dir.offset + dir.length).arrayBuffer());
  return zipEntryNames(bytes, dir.entries);
}

// ── Text attachments ─────────────────────────────────────────────────────────────────────────
//
// An image is identified by its BYTES, because every format we take has a signature and a lie about
// the type is a lie about the file. A text file has no signature at all, so the two halves of the
// decision are split: the NAME says which text format it claims to be, and the BYTES only have to
// agree that it is text and not a binary someone renamed. That is weaker than the image path on
// purpose, and it is enough — nothing here executes the file, the agent reads it as text by path.
//
// The list is the set of things Claude Code and Codex actually read off a path today. Extend it per
// install with `COLLIE_UPLOAD_EXTRA_TYPES` (bridge/config.ts) rather than by editing this line.

/** The text formats Collie takes by default, as bare lowercase extensions. */
export const TEXT_EXTS: readonly string[] = [
  "md", "markdown", "txt", "json", "jsonl", "yaml", "yml", "toml", "csv", "tsv", "log",
  "xml", "html", "htm", "css", "js", "jsx", "mjs", "cjs", "ts", "tsx", "py", "go", "rs",
  "sh", "bash", "sql", "diff", "patch",
];

/**
 * The document formats Collie takes: binary like an image, so the text veto cannot judge them, and
 * accepted only when the name AND the signature agree. Published among `/api/config`'s `textTypes`
 * for wire compatibility with older clients (consumers must not assume `textTypes` entries are
 * UTF-8 plain text). `<stateDir>/uploads/` is never served over HTTP; agents read files by path.
 */
const DOC_SIGNATURES = {
  pdf: [0x25, 0x50, 0x44, 0x46, 0x2d], // "%PDF-"
} as const satisfies Record<string, readonly number[]>;
export const DOC_EXTS: readonly string[] = Object.keys(DOC_SIGNATURES);

/** Deduplicated list published as `/api/config`'s `upload.textTypes`. */
export function publishedTextTypes(extraExts: readonly string[] = []): string[] {
  return [...new Set([...TEXT_EXTS, ...DOC_EXTS, ...extraExts])];
}

function docSignatureOf(ext: string): readonly number[] | undefined {
  for (const [key, sig] of Object.entries(DOC_SIGNATURES)) {
    if (key === ext) return sig;
  }
  return undefined;
}

/**
 * How many leading bytes {@link looksLikeText} reads. A binary that survives four kilobytes without
 * a single stray control byte is not a file this check was ever going to catch, and reading more
 * buys nothing for a decision the extension already made.
 */
export const TEXT_SNIFF_BYTES = 4096;

// Control bytes a real text file DOES contain: tab, the three line/page breaks, and ESC — a `.log`
// with ANSI colour in it is still a log. Everything else below 0x20, plus DEL, means binary.
const TEXT_CONTROLS = new Set([0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1b]);

/**
 * Whether a head of bytes is plausibly text rather than a binary wearing a `.md` name. Pure — the
 * whole decision, unit-tested. An empty file passes: nothing in it disagrees.
 */
export function looksLikeText(head: Uint8Array): boolean {
  for (const byte of head) {
    if (byte === 0x7f) return false;
    if (byte < 0x20 && !TEXT_CONTROLS.has(byte)) return false;
  }
  return true;
}

/**
 * The bare lowercase extension a filename claims, or null when it claims none. Pure. The last dot
 * wins, a leading dot is not an extension (`.gitignore` claims nothing), and anything that is not
 * plain alphanumerics is rejected before it can reach a path — the saved filename is built from
 * this string.
 */
export function extFromName(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]+$/.test(ext) ? ext : null;
}

/**
 * THE WHOLE ACCEPT DECISION, in one pure function: the extension to save this upload under, or null
 * to refuse it. Bytes first (an image is what its signature says, whatever it is called), then the
 * name: a declared document format must also carry its signature, and a text type has the bytes as
 * a veto.
 *
 * An audio file (a voice note) is taken by its signature too, see {@link audioExtFromBytes}.
 *
 * `zipNames` is the entry list {@link readZipNames} read when the head is a ZIP: an Office
 * document is taken by what its archive lists, whatever it is called.
 *
 * `extraExts` is the operator's own additions, already normalised by `bridge/config.ts`. They join
 * the TEXT half only — an install cannot teach Collie a new *binary* format this way, because there
 * would be no signature to check it against.
 */
export function uploadExt(
  name: string,
  head: Uint8Array,
  extraExts: readonly string[] = [],
  zipNames: readonly string[] | null = null,
): string | null {
  const image = imageExtFromBytes(head);
  if (image !== null) return image;
  const office = zipNames === null ? null : officeExt(head, zipNames);
  if (office !== null) return office;
  const audio = audioExtFromBytes(head, name);
  if (audio !== null) return audio;
  const claimed = extFromName(name);
  if (claimed === null) return null;
  const docSig = docSignatureOf(claimed);
  if (docSig !== undefined) return matchesAt(head, 0, docSig) ? claimed : null;
  if (!TEXT_EXTS.includes(claimed) && !extraExts.includes(claimed)) return null;
  return looksLikeText(head) ? claimed : null;
}

/** Names whose mtime is older than `ttlMs` before `now`. Pure — the whole decision, unit-tested. */
export function filesToPrune(
  entries: { name: string; mtimeMs: number }[],
  now: number,
  ttlMs: number,
): string[] {
  return entries.filter((e) => now - e.mtimeMs > ttlMs).map((e) => e.name);
}

/** The slice of node:fs the sweep needs — injectable so the runner is testable with a fake. */
export interface UploadFs {
  readdir(dir: string): Promise<string[]>;
  stat(path: string): Promise<{ mtimeMs: number }>;
  unlink(path: string): Promise<void>;
}

const realFs: UploadFs = { readdir, stat: (p) => stat(p), unlink };

/**
 * Stat `dir`, prune every file past the TTL, and return the names actually removed. Best-effort
 * throughout: a missing uploads dir (nothing uploaded yet) is not an error, and a file that vanishes
 * between readdir and stat/unlink (or a stat/unlink that fails) is skipped rather than aborting the
 * sweep. `now` and `fs` are injected for tests; the bridge calls it with the defaults.
 */
export async function sweepUploads(
  dir: string,
  ttlMs: number = UPLOAD_TTL_MS,
  now: number = Date.now(),
  fs: UploadFs = realFs,
): Promise<string[]> {
  let names: string[];
  try {
    names = await fs.readdir(dir);
  } catch {
    return []; // uploads dir doesn't exist yet — nothing to sweep
  }
  const entries: { name: string; mtimeMs: number }[] = [];
  for (const name of names) {
    try {
      const s = await fs.stat(join(dir, name));
      entries.push({ name, mtimeMs: s.mtimeMs });
    } catch {
      /* vanished between readdir and stat — skip */
    }
  }
  const removed: string[] = [];
  for (const name of filesToPrune(entries, now, ttlMs)) {
    try {
      await fs.unlink(join(dir, name));
      removed.push(name);
    } catch {
      /* already gone / unlink failed — skip */
    }
  }
  return removed;
}
