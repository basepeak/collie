import { describe, expect, test } from "bun:test";
import { basename } from "node:path";

import {
  audioExtFromBytes,
  extFromName,
  filesToPrune,
  imageExtFromBytes,
  looksLikeText,
  officeExt,
  publishedTextTypes,
  readZipNames,
  sweepUploads,
  uploadExt,
  uploadTooLarge,
  zipDirectory,
  zipEntryNames,
  ZIP_DIR_MAX_BYTES,
  type UploadFs,
} from "./uploads.ts";

// filesToPrune is the pure decision; sweepUploads is exercised with a fake fs so the stat/unlink
// orchestration (and its best-effort error handling) is covered without touching disk.

const HOUR = 60 * 60 * 1000;
const TTL = 48 * HOUR;

describe("imageExtFromBytes", () => {
  test("recognises PNG, JPEG, GIF, WebP by magic bytes", () => {
    expect(imageExtFromBytes(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe(
      "png",
    );
    expect(imageExtFromBytes(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBe("jpg");
    expect(imageExtFromBytes(Uint8Array.of(0x47, 0x49, 0x46, 0x38, 0x39, 0x61))).toBe("gif");
    const webp = new Uint8Array(12);
    webp.set([0x52, 0x49, 0x46, 0x46], 0);
    webp.set([0x57, 0x45, 0x42, 0x50], 8);
    expect(imageExtFromBytes(webp)).toBe("webp");
  });

  test("rejects SVG, HTML, empty, and a RIFF that is not WebP", () => {
    expect(imageExtFromBytes(new TextEncoder().encode("<svg"))).toBeNull();
    expect(imageExtFromBytes(new TextEncoder().encode("<!doctype html>"))).toBeNull();
    expect(imageExtFromBytes(new Uint8Array())).toBeNull();
    const riff = new Uint8Array(12);
    riff.set([0x52, 0x49, 0x46, 0x46], 0);
    riff.set([0x57, 0x41, 0x56, 0x45], 8);
    expect(imageExtFromBytes(riff)).toBeNull();
  });
});

describe("uploadTooLarge", () => {
  const FIVE_MB = 5 * 1024 * 1024;

  test("honours the passed cap, not the shipped default", () => {
    expect(uploadTooLarge(String(6 * 1024 * 1024), FIVE_MB)).toBe(true);
    expect(uploadTooLarge(String(4 * 1024 * 1024), FIVE_MB)).toBe(false);
  });

  test("a missing or unparseable Content-Length is not oversize", () => {
    expect(uploadTooLarge(null, FIVE_MB)).toBe(false);
    expect(uploadTooLarge("not-a-number", FIVE_MB)).toBe(false);
  });
});

describe("looksLikeText", () => {
  test("plain ASCII and UTF-8 text pass", () => {
    expect(looksLikeText(new TextEncoder().encode("hello world"))).toBe(true);
    expect(looksLikeText(new TextEncoder().encode("héllo wörld — 日本語"))).toBe(true);
  });

  test("an empty array passes — nothing in it disagrees", () => {
    expect(looksLikeText(new Uint8Array())).toBe(true);
  });

  test("a NUL byte fails", () => {
    expect(looksLikeText(Uint8Array.of(0x68, 0x69, 0x00, 0x68, 0x69))).toBe(false);
  });

  test("a DEL (0x7f) byte fails", () => {
    expect(looksLikeText(Uint8Array.of(0x68, 0x69, 0x7f))).toBe(false);
  });

  test("an ESC (0x1b) byte passes — an ANSI-coloured .log is still a log", () => {
    expect(looksLikeText(Uint8Array.of(0x1b, 0x5b, 0x33, 0x31, 0x6d))).toBe(true);
  });

  test("tab, newline, and CR pass", () => {
    expect(looksLikeText(Uint8Array.of(0x09, 0x0a, 0x0d, 0x68, 0x69))).toBe(true);
  });

  // The deliberate hole, pinned so nobody closes it by accident. Every byte at or above 0x80 passes,
  // because that is what a UTF-8 continuation byte IS — the second test above ("héllo wörld — 日本語")
  // is nothing but high bytes once it leaves ASCII. A binary made only of high bytes therefore
  // passes this check, and the EXTENSION is what stops it: `uploadExt` asks the name first, and a
  // caller who renames a `.zip` to `.md` has only put a file the agent will read as gibberish onto
  // the operator's own disk. Tighten this and you break every non-English text file there is.
  test("high bytes all pass — the check cannot tell UTF-8 from a renamed binary, by design", () => {
    const highOnly = new Uint8Array(64).fill(0xff);
    expect(looksLikeText(highOnly)).toBe(true);
    // A real UTF-16LE document, which is NOT caught either way: its BOM is high bytes, but the NUL
    // padding of its ASCII characters is what actually refuses it.
    expect(looksLikeText(Uint8Array.of(0xff, 0xfe, 0x68, 0x00, 0x69, 0x00))).toBe(false);
  });
});

describe("extFromName", () => {
  test("the last dot wins, lowercased", () => {
    expect(extFromName("notes.md")).toBe("md");
    expect(extFromName("A.TXT")).toBe("txt");
    expect(extFromName("archive.tar.gz")).toBe("gz");
  });

  test("a leading dot is not an extension", () => {
    expect(extFromName(".gitignore")).toBeNull();
  });

  test("no dot at all claims nothing", () => {
    expect(extFromName("README")).toBeNull();
  });

  test("a trailing dot claims nothing", () => {
    expect(extFromName("trailing.")).toBeNull();
  });

  test("a non-alphanumeric extension is rejected", () => {
    expect(extFromName("weird.a b")).toBeNull();
  });
});

describe("uploadExt", () => {
  const PNG_BYTES = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  const TEXT_BYTES = new TextEncoder().encode("hello world");
  const NUL_BYTES = Uint8Array.of(0x68, 0x69, 0x00);

  test("bytes beat the name — PNG magic bytes win even under a .txt name", () => {
    expect(uploadExt("screenshot.txt", PNG_BYTES)).toBe("png");
  });

  test("a shipped text extension with text bytes is accepted", () => {
    expect(uploadExt("notes.md", TEXT_BYTES)).toBe("md");
  });

  test("a shipped text extension with binary bytes is refused", () => {
    expect(uploadExt("notes.md", NUL_BYTES)).toBeNull();
  });

  test("an extension outside the shipped list is refused by default, accepted via extraExts", () => {
    expect(uploadExt("app.rb", TEXT_BYTES)).toBeNull();
    expect(uploadExt("app.rb", TEXT_BYTES, ["rb"])).toBe("rb");
  });

  test("an extension the operator never declared stays refused", () => {
    expect(uploadExt("secrets.env", TEXT_BYTES)).toBeNull();
  });

  test("a PDF is accepted by its name plus its %PDF- signature, binary content and all", () => {
    const pdf = Uint8Array.of(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x00, 0x01, 0x7f);
    expect(uploadExt("report.pdf", pdf)).toBe("pdf");
    expect(uploadExt("REPORT.PDF", pdf)).toBe("pdf");
    expect(uploadExt("report.txt", pdf)).toBeNull();
  });

  test("a file named .pdf without the signature is refused, even as an operator's extra type", () => {
    expect(uploadExt("setup.pdf", Uint8Array.of(0x4d, 0x5a, 0x90, 0x00))).toBeNull();
    expect(uploadExt("notes.pdf", TEXT_BYTES)).toBeNull();
    expect(uploadExt("notes.pdf", TEXT_BYTES, ["pdf"])).toBeNull();
    expect(uploadExt("empty.pdf", new Uint8Array())).toBeNull();
    expect(uploadExt("short.pdf", Uint8Array.of(0x25, 0x50, 0x44, 0x46))).toBeNull();
  });

  test("image bytes still beat a .pdf name, matching text extensions", () => {
    expect(uploadExt("scan.pdf", PNG_BYTES)).toBe("png");
  });

  test("SVG is refused — script-bearing markup, not a raster image or a declared text type", () => {
    expect(uploadExt("logo.svg", new TextEncoder().encode("<svg></svg>"))).toBeNull();
  });

  test("publishedTextTypes deduplicates overlapping extra extensions such as COLLIE_UPLOAD_EXTRA_TYPES=pdf", () => {
    const types = publishedTextTypes(["pdf", "md", "rb", "pdf"]);
    expect(types.filter((ext) => ext === "pdf")).toEqual(["pdf"]);
    expect(types.filter((ext) => ext === "md")).toEqual(["md"]);
    expect(types).toContain("rb");
    expect(new Set(types).size).toBe(types.length);
  });
});

describe("filesToPrune", () => {
  const now = 1_000_000_000_000;

  test("prunes only entries strictly older than the TTL", () => {
    const entries = [
      { name: "fresh.png", mtimeMs: now - 1 * HOUR },
      { name: "old.png", mtimeMs: now - 49 * HOUR },
      { name: "ancient.jpg", mtimeMs: now - 100 * HOUR },
    ];
    expect(filesToPrune(entries, now, TTL)).toEqual(["old.png", "ancient.jpg"]);
  });

  test("an entry exactly at the TTL boundary is kept (not strictly older)", () => {
    expect(filesToPrune([{ name: "edge.png", mtimeMs: now - TTL }], now, TTL)).toEqual([]);
  });

  test("empty input yields nothing", () => {
    expect(filesToPrune([], now, TTL)).toEqual([]);
  });
});

describe("sweepUploads", () => {
  function fakeFs(
    files: Record<string, number>,
    opts: { failStat?: Set<string>; failUnlink?: Set<string> } = {},
  ) {
    const unlinked: string[] = [];
    const fs: UploadFs = {
      readdir: () => Promise.resolve(Object.keys(files)),
      stat: (p) => {
        const name = basename(p);
        if (opts.failStat?.has(name)) return Promise.reject(new Error("stat gone"));
        return Promise.resolve({ mtimeMs: files[name]! });
      },
      unlink: (p) => {
        const name = basename(p);
        if (opts.failUnlink?.has(name)) return Promise.reject(new Error("unlink gone"));
        unlinked.push(name);
        return Promise.resolve();
      },
    };
    return { fs, unlinked };
  }

  const now = 1_000_000_000_000;

  test("removes expired files and returns their names", async () => {
    const { fs, unlinked } = fakeFs({
      "fresh.png": now - 1 * HOUR,
      "old.png": now - 72 * HOUR,
    });
    const removed = await sweepUploads("/uploads", TTL, now, fs);
    expect(removed).toEqual(["old.png"]);
    expect(unlinked).toEqual(["old.png"]);
  });

  test("a missing uploads dir is not an error (nothing uploaded yet)", async () => {
    const fs: UploadFs = {
      readdir: () => Promise.reject(new Error("ENOENT")),
      stat: () => Promise.reject(new Error("nope")),
      unlink: () => Promise.reject(new Error("nope")),
    };
    expect(await sweepUploads("/uploads", TTL, now, fs)).toEqual([]);
  });

  test("skips a file that vanishes between readdir and stat", async () => {
    const { fs, unlinked } = fakeFs(
      { "old.png": now - 72 * HOUR, "racy.png": now - 72 * HOUR },
      { failStat: new Set(["racy.png"]) },
    );
    const removed = await sweepUploads("/uploads", TTL, now, fs);
    expect(removed).toEqual(["old.png"]);
    expect(unlinked).toEqual(["old.png"]);
  });

  test("a failed unlink is skipped without aborting the sweep", async () => {
    const { fs, unlinked } = fakeFs(
      { "a.png": now - 72 * HOUR, "b.png": now - 72 * HOUR },
      { failUnlink: new Set(["a.png"]) },
    );
    const removed = await sweepUploads("/uploads", TTL, now, fs);
    expect(removed).toEqual(["b.png"]);
    expect(unlinked).toEqual(["b.png"]);
  });
});

// ── Office documents ─────────────────────────────────────────────────────────────────────────

/** A stored (uncompressed) ZIP of these entries, built by hand: local headers, directory, end record. */
function zip(entries: readonly (readonly [string, string])[], comment = ""): Uint8Array {
  const enc = new TextEncoder();
  const locals: number[] = [];
  const central: number[] = [];
  const u16 = (out: number[], v: number) => out.push(v & 0xff, (v >> 8) & 0xff);
  const u32 = (out: number[], v: number) => out.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff);
  for (const [name, body] of entries) {
    const n = enc.encode(name);
    const b = enc.encode(body);
    const offset = locals.length;
    u32(locals, 0x04034b50); u16(locals, 20); u16(locals, 0); u16(locals, 0); u16(locals, 0); u16(locals, 0);
    u32(locals, 0); u32(locals, b.length); u32(locals, b.length); u16(locals, n.length); u16(locals, 0);
    locals.push(...n, ...b);
    u32(central, 0x02014b50); u16(central, 20); u16(central, 20); u16(central, 0); u16(central, 0);
    u16(central, 0); u16(central, 0); u32(central, 0); u32(central, b.length); u32(central, b.length);
    u16(central, n.length); u16(central, 0); u16(central, 0); u16(central, 0); u16(central, 0);
    u32(central, 0); u32(central, offset);
    central.push(...n);
  }
  const c = enc.encode(comment);
  const end: number[] = [];
  u32(end, 0x06054b50); u16(end, 0); u16(end, 0); u16(end, entries.length); u16(end, entries.length);
  u32(end, central.length); u32(end, locals.length); u16(end, c.length);
  end.push(...c);
  return Uint8Array.from([...locals, ...central, ...end]);
}

/** The accept decision as the upload handler runs it: head, then the directory when it is a ZIP. */
async function accept(name: string, bytes: Uint8Array): Promise<string | null> {
  const head = bytes.subarray(0, 4096);
  const names = await readZipNames(new Blob([bytes.slice()]));
  return uploadExt(name, head, [], names);
}

const ODF = (type: string) => zip([["mimetype", type], ["content.xml", "<office:document-content/>"], ["META-INF/manifest.xml", "<m/>"]]);
const OOXML = (part: string) => zip([["[Content_Types].xml", "<Types/>"], ["_rels/.rels", "<r/>"], [part, "<x/>"]]);

describe("Office documents", () => {
  test("docx, xlsx and pptx are taken by their parts, whatever they are called", async () => {
    expect(await accept("letter.docx", OOXML("word/document.xml"))).toBe("docx");
    expect(await accept("sheet.xlsx", OOXML("xl/workbook.xml"))).toBe("xlsx");
    expect(await accept("deck.pptx", OOXML("ppt/presentation.xml"))).toBe("pptx");
    // The name does not decide: a workbook called .docx is saved as what it is.
    expect(await accept("mislabelled.docx", OOXML("xl/workbook.xml"))).toBe("xlsx");
    expect(await accept("no-name", OOXML("word/document.xml"))).toBe("docx");
  });

  test("odt, ods and odp are taken by their mimetype entry", async () => {
    expect(await accept("a.odt", ODF("application/vnd.oasis.opendocument.text"))).toBe("odt");
    expect(await accept("a.ods", ODF("application/vnd.oasis.opendocument.spreadsheet"))).toBe("ods");
    expect(await accept("a.odp", ODF("application/vnd.oasis.opendocument.presentation"))).toBe("odp");
  });

  test("a renamed zip that is no document is refused", async () => {
    const plain = zip([["photos/one.txt", "hello"], ["notes.md", "# hi"]]);
    for (const name of ["archive.docx", "archive.xlsx", "archive.pptx", "archive.odt", "archive.md", "archive.zip"]) {
      expect(await accept(name, plain)).toBeNull();
    }
    // Parts of two families at once is not one document.
    expect(await accept("both.docx", zip([["[Content_Types].xml", "<T/>"], ["word/document.xml", "<x/>"], ["xl/workbook.xml", "<x/>"]]))).toBeNull();
    // Office parts without [Content_Types].xml, and an ODF kind Collie does not take (a drawing).
    expect(await accept("bare.docx", zip([["word/document.xml", "<x/>"]]))).toBeNull();
    expect(await accept("a.odg", ODF("application/vnd.oasis.opendocument.graphics"))).toBeNull();
    // The mimetype must be the first entry, as the format requires.
    expect(await accept("late.odt", zip([["content.xml", "<c/>"], ["mimetype", "application/vnd.oasis.opendocument.text"]]))).toBeNull();
  });

  test("an archive with a comment still reads; a truncated one does not", async () => {
    expect(await accept("c.docx", zip([["[Content_Types].xml", "<T/>"], ["word/document.xml", "<x/>"]], "made by a writer"))).toBe("docx");
    const whole = OOXML("word/document.xml");
    expect(await accept("cut.docx", whole.subarray(0, whole.length - 5))).toBeNull();
  });

  test("the directory read is capped, whatever the end record claims", () => {
    const whole = OOXML("word/document.xml");
    const tail = whole.slice();
    const view = new DataView(tail.buffer);
    const end = tail.length - 22;
    expect(zipDirectory(tail, tail.length)).not.toBeNull();
    view.setUint32(end + 12, ZIP_DIR_MAX_BYTES + 1, true);
    expect(zipDirectory(tail, tail.length)).toBeNull();
    // ZIP64 markers are refused rather than followed.
    view.setUint32(end + 12, 0xffffffff, true);
    expect(zipDirectory(tail, tail.length)).toBeNull();
    // A directory said to start past the end record is refused.
    const far = whole.slice();
    new DataView(far.buffer).setUint32(end + 16, far.length, true);
    expect(zipDirectory(far, far.length)).toBeNull();
  });

  test("a directory that runs short reads as nothing", () => {
    expect(zipEntryNames(new Uint8Array(10), 1)).toBeNull();
    expect(officeExt(new TextEncoder().encode("not a zip"), ["[Content_Types].xml", "word/document.xml"])).toBeNull();
  });
});

describe("audio (voice notes)", () => {
  /** The first page of an Ogg stream whose first packet is `packet`: 27 header bytes, one segment. */
  const oggPage = (packet: number[]) =>
    Uint8Array.from([...new TextEncoder().encode("OggS"), 0, 2, ...Array.from({ length: 20 }, () => 0), 1, packet.length, ...packet]);
  const OPUS = oggPage([...new TextEncoder().encode("OpusHead"), 1, 1, 0x38, 0x01]);
  const VORBIS = oggPage([0x01, ...new TextEncoder().encode("vorbis"), 0, 0, 0, 0]);
  const THEORA = oggPage([0x80, ...new TextEncoder().encode("theora")]);
  const ID3 = new TextEncoder().encode("ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000");
  const MP3_FRAME = Uint8Array.of(0xff, 0xfb, 0x90, 0x64, 0, 0);
  const ftyp = (brand: string) => Uint8Array.from([0, 0, 0, 0x20, ...new TextEncoder().encode(`ftyp${brand}`), 0, 0, 0, 0]);
  const WAV = new TextEncoder().encode("RIFF\u0024\u0000\u0000\u0000WAVEfmt ");

  test("a WhatsApp voice note (Opus in Ogg) is taken by its bytes, as .opus or .ogg by its name", () => {
    expect(uploadExt("PTT-20261221-WA0001.opus", OPUS)).toBe("opus");
    expect(uploadExt("voice.ogg", OPUS)).toBe("ogg");
    expect(uploadExt("voice", OPUS)).toBe("ogg");
    expect(uploadExt("voice.txt", OPUS)).toBe("ogg");
  });

  test("Ogg Vorbis is .ogg; an Ogg with any other first packet is refused", () => {
    expect(uploadExt("song.opus", VORBIS)).toBe("ogg");
    expect(audioExtFromBytes(THEORA, "clip.ogg")).toBeNull();
    expect(uploadExt("clip.ogg", THEORA)).toBeNull();
    expect(audioExtFromBytes(new TextEncoder().encode("OggS"))).toBeNull();
  });

  test("MP3 by its ID3 tag or a bare layer III frame", () => {
    expect(uploadExt("memo.mp3", ID3)).toBe("mp3");
    expect(uploadExt("memo", MP3_FRAME)).toBe("mp3");
    // ADTS AAC (layer 00) and a reserved version are not MP3.
    expect(audioExtFromBytes(Uint8Array.of(0xff, 0xf1, 0x50, 0x80))).toBeNull();
    expect(audioExtFromBytes(Uint8Array.of(0xff, 0xeb, 0x90, 0x64))).toBeNull();
  });

  test("a JPEG stays an image, never an MP3", () => {
    expect(uploadExt("photo.mp3", Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBe("jpg");
  });

  test("M4A by its audio brand, or a general MP4 brand under a .m4a name only", () => {
    expect(uploadExt("memo.m4a", ftyp("M4A "))).toBe("m4a");
    expect(uploadExt("memo", ftyp("M4A "))).toBe("m4a");
    expect(uploadExt("memo.m4a", ftyp("isom"))).toBe("m4a");
    expect(uploadExt("clip.mp4", ftyp("isom"))).toBeNull();
  });

  test("WAV by RIFF…WAVE; a WebP stays an image", () => {
    expect(uploadExt("rec.wav", WAV)).toBe("wav");
    expect(uploadExt("x.wav", new TextEncoder().encode("RIFF\u0000\u0000\u0000\u0000WEBP"))).toBe("webp");
  });

  test("a name alone is not audio", () => {
    expect(uploadExt("fake.ogg", new TextEncoder().encode("hello"))).toBeNull();
    expect(uploadExt("fake.mp3", Uint8Array.of(0x68, 0x69, 0x00))).toBeNull();
  });
});
