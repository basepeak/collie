import { describe, expect, it } from "vitest";

import {
  isShareId,
  readShareForm,
  SHARE_MAX_BYTES,
  SHARE_MAX_FILES,
  SHARE_TTL_MS,
  shareCacheName,
  storeShare,
  sweepShares,
  takeShare,
  type ShareCache,
} from "./share-target";

// The worker's half of Share to Collie (fork): what a share form keeps, and how it is kept and taken from Cache
// Storage. A Map stands in for the cache; the keys are the same Requests the worker uses.

class MapCache implements ShareCache {
  readonly map = new Map<string, Response>();
  async put(request: Request, response: Response) {
    this.map.set(request.url, response);
  }
  async match(request: Request) {
    return this.map.get(request.url)?.clone();
  }
  async delete(request: Request) {
    return this.map.delete(request.url);
  }
  async keys() {
    return [...this.map.keys()].map((url) => new Request(url));
  }
}

const BASE = "https://collie.example/";
const ID = "0123abcd-0123-4abc-8def-0123456789ab";
const voice = () => new File([new Uint8Array([0x4f, 0x67, 0x67, 0x53, 1, 2, 3])], "PTT-20261228-WA0003.opus", { type: "audio/ogg" });

describe("readShareForm", () => {
  it("keeps the files and joins title, text and link once each", () => {
    const form = new FormData();
    form.append("files", voice());
    form.append("title", "Voice note");
    form.append("text", "Voice note");
    form.append("url", "https://example.org/x");
    const got = readShareForm(form);
    expect(got.files.map((f) => [f.name, f.type, f.size])).toEqual([["PTT-20261228-WA0003.opus", "audio/ogg", 7]]);
    expect(got.text).toBe("Voice note\nhttps://example.org/x");
    expect(got.dropped).toBe(0);
  });

  it("leaves out empty files, and files past the count or the byte cap", () => {
    const form = new FormData();
    form.append("files", new File([], "empty.ogg"));
    for (let i = 0; i < SHARE_MAX_FILES + 1; i++) form.append("files", voice());
    const got = readShareForm(form);
    expect(got.files).toHaveLength(SHARE_MAX_FILES);
    expect(got.dropped).toBe(1);
    const big = new FormData();
    big.append("files", new File([new Uint8Array(8)], "a.ogg"));
    big.append("files", new File([new Uint8Array(10)], "past-the-cap.ogg"));
    big.append("files", new File([new Uint8Array(2)], "b.ogg"));
    const capped = readShareForm(big, 12);
    expect(capped.files.map((f) => f.name)).toEqual(["a.ogg", "b.ogg"]);
    expect(capped.dropped).toBe(1);
    expect(SHARE_MAX_BYTES).toBe(100 * 1024 * 1024);
  });
});

describe("storeShare / takeShare", () => {
  it("gives back the files and words once, then nothing", async () => {
    const cache = new MapCache();
    const id = await storeShare(cache, BASE, { files: [voice()], text: "hi" }, 1_000, ID);
    expect(id).toBe(ID);
    const got = await takeShare(cache, BASE, ID, 2_000);
    expect(got?.text).toBe("hi");
    expect(got?.files.map((f) => [f.name, f.type, f.size])).toEqual([["PTT-20261228-WA0003.opus", "audio/ogg", 7]]);
    expect(new Uint8Array(await got!.files[0]!.arrayBuffer())).toEqual(new Uint8Array([0x4f, 0x67, 0x67, 0x53, 1, 2, 3]));
    expect(cache.map.size).toBe(0);
    expect(await takeShare(cache, BASE, ID, 2_000)).toBeNull();
  });

  it("an expired share is removed and not given back", async () => {
    const cache = new MapCache();
    await storeShare(cache, BASE, { files: [voice()], text: "" }, 1_000, ID);
    expect(await takeShare(cache, BASE, ID, 1_000 + SHARE_TTL_MS + 1)).toBeNull();
    expect(cache.map.size).toBe(0);
  });

  it("refuses an id it never minted", async () => {
    const cache = new MapCache();
    expect(await takeShare(cache, BASE, "../meta", 0)).toBeNull();
    expect(isShareId("none")).toBe(true);
    expect(isShareId("../x")).toBe(false);
  });

  it("the sweep removes old shares and keeps fresh ones", async () => {
    const cache = new MapCache();
    await storeShare(cache, BASE, { files: [voice()], text: "" }, 0, ID);
    const fresh = await storeShare(cache, BASE, { files: [voice()], text: "" }, SHARE_TTL_MS + 10);
    await sweepShares(cache, BASE, SHARE_TTL_MS + 20);
    expect([...cache.map.keys()].every((url) => url.includes(fresh))).toBe(true);
    expect(cache.map.size).toBe(2);
  });

  it("names one cache per mount", () => {
    expect(shareCacheName("/")).toBe("collie-share");
    expect(shareCacheName("/collie/")).toBe("collie-share:/collie/");
  });
});
