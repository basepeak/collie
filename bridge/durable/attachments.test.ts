import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DurableMux, MIN_SNAPSHOT_GAP_MS } from "../mux/durable/adapter.ts";
import type { DurablePost, DurableReply, DurableTransport } from "../mux/durable/client.ts";
import { FakeDurableClock, FakeDurableProgram } from "../mux/durable/fixture.ts";
import type { SendAttachment } from "../types.ts";
import { attachmentLines, readAttachmentRefs, resolveAttachments } from "./attachments.ts";

// PHOTOS AND FILES WITH A SEND TO A DURABLE AGENT (fork, WIRE.md 7.18): named by upload id, looked up in the uploads
// folder, an image whole, any other file by path; refused whole when one does not resolve.

const roots: string[] = [];
const programs: FakeDurableProgram[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  for (const program of programs.splice(0)) await program.close();
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const IMAGE_ID = "conv-1-mabc12-0123abcd.png";
const TEXT_ID = "conv-1-mabc13-89abcdef.md";

function uploads(): string {
  const dir = mkdtempSync(join(tmpdir(), "uploads-"));
  roots.push(dir);
  writeFileSync(join(dir, IMAGE_ID), PNG);
  writeFileSync(join(dir, TEXT_ID), "# notes\n");
  return dir;
}

describe("readAttachmentRefs", () => {
  test("reads upload ids with their names, and nothing for an absent or empty list", () => {
    expect(readAttachmentRefs([{ id: IMAGE_ID, name: "shot.png" }])).toEqual([{ id: IMAGE_ID, name: "shot.png" }]);
    expect(readAttachmentRefs([{ id: IMAGE_ID }])).toEqual([{ id: IMAGE_ID, name: IMAGE_ID }]);
    expect(readAttachmentRefs(undefined)).toBeUndefined();
    expect(readAttachmentRefs([])).toBeUndefined();
  });

  test("refuses a path, a traversal, a bad shape or more than four", () => {
    for (const bad of [[{ id: "../etc/passwd" }], [{ id: "/abs/x-a-0123abcd.png" }], [{ id: "a/b-c-0123abcd.png" }], [{ name: "x" }], "x", Array.from({ length: 5 }, () => ({ id: IMAGE_ID }))]) {
      expect(readAttachmentRefs(bad)).toBeNull();
    }
  });
});

describe("resolveAttachments", () => {
  test("a PDF goes by its path, typed application/pdf", async () => {
    const dir = uploads();
    const id = "conv-1-mabc14-0badcafe.pdf";
    writeFileSync(join(dir, id), "%PDF-1.7\n");
    const got = await resolveAttachments([{ id, name: "report.pdf" }], dir);
    if ("refused" in got) throw new Error(got.refused);
    expect(got.map((a) => [a.name, a.mime, a.data])).toEqual([["report.pdf", "application/pdf", undefined]]);
  });

  test("an Office document goes by its path, typed by the kind the upload saved", async () => {
    const dir = uploads();
    const kinds: [string, string][] = [
      ["docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
      ["xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
      ["pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
      ["odt", "application/vnd.oasis.opendocument.text"],
      ["ods", "application/vnd.oasis.opendocument.spreadsheet"],
      ["odp", "application/vnd.oasis.opendocument.presentation"],
    ];
    for (const [ext, mime] of kinds) {
      const id = `conv-1-mabc14-0badcafe.${ext}`;
      writeFileSync(join(dir, id), "PK\x03\x04");
      const got = await resolveAttachments([{ id, name: `doc.${ext}` }], dir);
      if ("refused" in got) throw new Error(got.refused);
      expect(got.map((a) => [a.mime, a.data])).toEqual([[mime, undefined]]);
    }
  });

  test("a voice note goes by its path, typed by the kind the upload saved, never with codec parameters", async () => {
    const dir = uploads();
    const kinds: [string, string][] = [
      ["ogg", "audio/ogg"],
      ["opus", "audio/ogg"],
      ["mp3", "audio/mpeg"],
      ["m4a", "audio/mp4"],
      ["wav", "audio/wav"],
    ];
    for (const [ext, mime] of kinds) {
      const id = `conv-1-mabc15-0badcafe.${ext}`;
      writeFileSync(join(dir, id), "OggS");
      const got = await resolveAttachments([{ id, name: `voice.${ext}` }], dir);
      if ("refused" in got) throw new Error(got.refused);
      expect(got.map((a) => [a.mime, a.data])).toEqual([[mime, undefined]]);
    }
  });

  test("an image comes whole with its sniffed type, a text file by its path", async () => {
    const dir = uploads();
    const got = await resolveAttachments([{ id: IMAGE_ID, name: "shot.png" }, { id: TEXT_ID, name: "notes.md" }], dir);
    if ("refused" in got) throw new Error(got.refused);
    expect(got.map((a) => [a.name, a.mime, a.size])).toEqual([
      ["shot.png", "image/png", PNG.byteLength],
      ["notes.md", "text/markdown", 8],
    ]);
    expect(got[0]?.data).toBe(Buffer.from(PNG).toString("base64"));
    expect(got[1]?.data).toBeUndefined();
    expect(got[1]?.path.endsWith(TEXT_ID)).toBe(true);
  });

  test("refuses an id the folder does not hold, and one that is a link out of it", async () => {
    const dir = uploads();
    expect(await resolveAttachments([{ id: "conv-1-zzz-00000000.png", name: "x" }], dir)).toEqual({ refused: "no upload conv-1-zzz-00000000.png" });
    const outside = mkdtempSync(join(tmpdir(), "outside-"));
    roots.push(outside);
    writeFileSync(join(outside, "secret.txt"), "secret");
    symlinkSync(join(outside, "secret.txt"), join(dir, "conv-1-link-11111111.txt"));
    const got = await resolveAttachments([{ id: "conv-1-link-11111111.txt", name: "x" }], dir);
    expect("refused" in got).toBe(true);
  });
});

describe("the adapter carries attachments", () => {
  const files: SendAttachment[] = [{ name: "notes.md", mime: "text/markdown", size: 8, path: "/state/uploads/n.md" }];

  async function sent(takes: boolean) {
    const program = await FakeDurableProgram.startWire();
    programs.push(program);
    program.hello.caps = { ...program.hello.caps, attachments: takes };
    const posts: DurablePost[] = [];
    const inner = program.wire();
    const transport: DurableTransport = {
      ...inner,
      get: (r) => inner.get(r),
      post: (r: DurablePost): Promise<DurableReply> => {
        posts.push(r);
        return inner.post(r);
      },
    };
    const clock = new FakeDurableClock();
    const adapter = new DurableMux(transport, clock);
    await adapter.poll();
    clock.advance(MIN_SNAPSHOT_GAP_MS);
    await adapter.controlTurn("conv-01", { act: "send", requestId: "0b9e6a1c-3f2d-4c5e-8a7b-1d2e3f4a5b6c", target: { kind: "turn", id: "turn-01-a" }, text: "look", steer: false, attachments: files });
    return posts[0]?.body;
  }

  test("whole, to a program that declares caps.attachments", async () => {
    expect(await sent(true)).toMatchObject({ text: "look", attachments: files });
  });

  test("as one line per file in the text, to a program that does not", async () => {
    const body = await sent(false);
    expect(body).toMatchObject({ text: `look\n${attachmentLines(files)}` });
    expect(body).not.toHaveProperty("attachments");
  });
});
