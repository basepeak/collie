import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetAcceptedShare, PENDING_KEY, shareAccepted, takeAcceptedShare } from "@/lib/share-inbox";
import { SHARE_TTL_MS, storeShare } from "@/lib/share-target";
import * as status from "@/lib/status";
import { ShareSheet } from "./share-sheet";

// THE CONFIRM SHEET OF A SHARE (fork): any page can POST to the share address, so nothing a share holds reaches a
// composer before the operator has seen it and tapped Attach.

const ID = "0123abcd-0123-4abc-8def-0123456789ab";

function mapCache() {
  const map = new Map<string, Response>();
  return {
    map,
    put: async (r: Request, res: Response) => void map.set(r.url, res),
    match: async (r: Request) => map.get(r.url)?.clone(),
    delete: async (r: Request) => map.delete(r.url),
    keys: async () => [...map.keys()].map((u) => new Request(u)),
  };
}

async function pending(text: string, dropped = 0) {
  const cache = mapCache();
  vi.stubGlobal("caches", { has: async () => true, open: async () => cache });
  const voice = new File([new Uint8Array(2048)], "PTT-20261228-WA0003.opus", { type: "audio/ogg" });
  await storeShare(cache, `${location.origin}/`, { files: [voice], text, dropped }, Date.now(), ID);
  sessionStorage.setItem(PENDING_KEY, ID);
  return cache;
}

let said: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  sessionStorage.clear();
  __resetAcceptedShare();
  said = vi.spyOn(status, "setStatus");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("ShareSheet", () => {
  it("shows what arrived, and hands it on only after Attach", async () => {
    await pending("from Anna");
    render(<ShareSheet />);
    expect(await screen.findByText("PTT-20261228-WA0003.opus")).toBeInTheDocument();
    expect(screen.getByText("2 KB")).toBeInTheDocument();
    expect(screen.getByText("from Anna")).toBeInTheDocument();
    expect(shareAccepted()).toBe(false);
    await userEvent.setup().click(screen.getByRole("button", { name: "Attach" }));
    expect(screen.queryByText("PTT-20261228-WA0003.opus")).not.toBeInTheDocument();
    const got = takeAcceptedShare();
    expect(got?.files.map((f) => f.name)).toEqual(["PTT-20261228-WA0003.opus"]);
    expect(got?.text).toBe("from Anna");
  });

  it("Discard hands on nothing, and the share is gone", async () => {
    const cache = await pending("");
    render(<ShareSheet />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Discard" }));
    expect(shareAccepted()).toBe(false);
    expect(cache.map.size).toBe(0);
    expect(sessionStorage.getItem(PENDING_KEY)).toBeNull();
  });

  it("says how many files were left out", async () => {
    await pending("", 3);
    render(<ShareSheet />);
    expect(await screen.findByText("Files left out: 3 (at most 4 files, 100 MB in all).")).toBeInTheDocument();
  });

  it("says when Attach found no composer to take the files", async () => {
    await pending("");
    render(<ShareSheet />);
    const button = await screen.findByRole("button", { name: "Attach" });
    vi.useFakeTimers();
    act(() => button.click());
    act(() => vi.advanceTimersByTime(2000));
    expect(said).toHaveBeenCalledWith("Shared files are waiting. Open a session to attach them.", "info", null);
  });

  it.each([
    ["none", "The share did not reach Collie. Open Collie once, then share again."],
    ["failed", "The share could not be kept on this device. Share it again."],
  ])("says what went wrong for %s, and opens no sheet", async (id, words) => {
    sessionStorage.setItem(PENDING_KEY, id);
    render(<ShareSheet />);
    await waitFor(() => expect(said).toHaveBeenCalledWith(words, "error"));
    expect(screen.queryByRole("button", { name: "Attach" })).not.toBeInTheDocument();
  });

  it("says an expired share is gone", async () => {
    const cache = mapCache();
    vi.stubGlobal("caches", { has: async () => true, open: async () => cache });
    await storeShare(cache, `${location.origin}/`, { files: [new File(["x"], "a.ogg")], text: "", dropped: 0 }, Date.now() - SHARE_TTL_MS - 1, ID);
    sessionStorage.setItem(PENDING_KEY, ID);
    render(<ShareSheet />);
    await waitFor(() => expect(said).toHaveBeenCalledWith("The shared files are gone (kept for one hour). Share them again.", "error"));
  });

  it("with nothing pending, sweeps shares nobody took", async () => {
    const cache = mapCache();
    vi.stubGlobal("caches", { has: async () => true, open: async () => cache });
    await storeShare(cache, `${location.origin}/`, { files: [new File(["x"], "a.ogg")], text: "", dropped: 0 }, Date.now() - SHARE_TTL_MS - 1, ID);
    render(<ShareSheet />);
    await waitFor(() => expect(cache.map.size).toBe(0));
    expect(said).not.toHaveBeenCalled();
  });
});
