import { afterEach, describe, expect, it, vi } from "vitest";

import { applyShare, PENDING_KEY, shareIdOf, sharePending, takePendingShare } from "./share-inbox";
import { shareCacheName, storeShare } from "./share-target";

// The app's half of Share to Collie (fork): the id leaves the address at boot, the app opens the launch session,
// and the first composer takes the share exactly once.

const ID = "0123abcd-0123-4abc-8def-0123456789ab";

afterEach(() => {
  sessionStorage.clear();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

describe("shareIdOf", () => {
  it("reads ?share=<id> alone, and nothing else", () => {
    expect(shareIdOf(`?share=${ID}`)).toBe(ID);
    expect(shareIdOf("?share=none")).toBe("none");
    expect(shareIdOf(`?share=${ID}&x=1`)).toBeNull();
    expect(shareIdOf("?share=../../x")).toBeNull();
    expect(shareIdOf("")).toBeNull();
  });
});

describe("applyShare", () => {
  it("moves the id to sessionStorage and opens the launch session", () => {
    history.replaceState(null, "", `/?share=${ID}`);
    applyShare("/", "/pane/assistant%3Ainbox");
    expect(sessionStorage.getItem(PENDING_KEY)).toBe(ID);
    expect(location.pathname + location.search).toBe("/pane/assistant%3Ainbox");
  });

  it("opens the mount's root when no launch session is set", () => {
    history.replaceState(null, "", `/collie/?share=none`);
    applyShare("/collie/", null);
    expect(sharePending()).toBe(true);
    expect(location.pathname + location.search).toBe("/collie/");
  });

  it("leaves any other address alone", () => {
    history.replaceState(null, "", "/pane/x?share=nope");
    applyShare("/", null);
    expect(sharePending()).toBe(false);
    expect(location.pathname + location.search).toBe("/pane/x?share=nope");
  });
});

describe("takePendingShare", () => {
  it("takes the share once, from the mount's cache", async () => {
    const map = new Map<string, Response>();
    const cache = {
      put: async (r: Request, res: Response) => void map.set(r.url, res),
      match: async (r: Request) => map.get(r.url)?.clone(),
      delete: async (r: Request) => map.delete(r.url),
      keys: async () => [...map.keys()].map((u) => new Request(u)),
    };
    const opened: string[] = [];
    vi.stubGlobal("caches", { open: async (name: string) => (opened.push(name), cache) });
    await storeShare(cache, `${location.origin}/`, { files: [new File(["x"], "a.ogg", { type: "audio/ogg" })], text: "" }, Date.now(), ID);
    sessionStorage.setItem(PENDING_KEY, ID);
    const got = await takePendingShare("/");
    expect(opened).toEqual([shareCacheName("/")]);
    expect(got !== null && got !== "none" ? got.files.map((f) => f.name) : got).toEqual(["a.ogg"]);
    expect(sharePending()).toBe(false);
    expect(await takePendingShare("/")).toBeNull();
  });

  it("says none when the bridge answered the share", async () => {
    sessionStorage.setItem(PENDING_KEY, "none");
    expect(await takePendingShare("/")).toBe("none");
    expect(sharePending()).toBe(false);
  });
});
