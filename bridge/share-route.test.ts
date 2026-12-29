import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ActivityLedger } from "./activity.ts";
import { AuditLog } from "./audit.ts";
import { loadConfig } from "./config.ts";
import { declareCapabilities } from "./mux/capabilities.ts";
import { muxRefused } from "./mux/types.ts";
import { NotifyPrefsStore } from "./notify-prefs.ts";
import { filePairingIo, PairingStore } from "./pairing.ts";
import { Push } from "./push.ts";
import { startServer } from "./server.ts";
import { SessionRegistry, type SessionParts } from "./sessions.ts";
import { Snooze } from "./snooze.ts";
import type { AgentView } from "./types.ts";
import type { UpdateMonitor } from "./update.ts";

// SHARE TO COLLIE WITH NO SERVICE WORKER (fork, web/src/lib/share-target.ts): the share sheet's POST reaches the
// bridge only when no worker took it. The bridge reads nothing of it and opens the app with `?share=none`.

function stubPart<T>(impl: Partial<T>): T {
  // SAFETY: the routes asked here reach only the members each stub names.
  return impl as T;
}

// SAFETY: the routes asked here read only these fields of a pane.
const PANE = { paneId: "w1:p1", tabId: "w1:t1", workspaceId: "w1", workspaceNumber: 1, agent: "claude", kind: "agent", status: "done" } as AgentView;

function parts(): SessionParts {
  return {
    herdr: stubPart<SessionParts["herdr"]>({
      capabilities: declareCapabilities({ supports: [], topologyLatency: { kind: "push" } }),
      // A multiplexer that refuses the rename: the write is answered, and nothing else of the pane is asked.
      renamePane: async () => muxRefused("not in this test"),
    }),
    engine: stubPart<SessionParts["engine"]>({
      current: () => ({ agents: [PANE], shellPanes: [], workspaces: [], tabs: [], bridge: "connected" }),
      noteAttention: () => undefined,
      noteInput: () => undefined,
      onUpdate: () => () => undefined,
      pokeNow: () => undefined,
      stop: () => undefined,
    }),
    poker: stubPart<SessionParts["poker"]>({ stop: () => undefined }),
    notifications: stubPart<SessionParts["notifications"]>({ clearAll: () => undefined }),
  };
}

const updateMonitor: Pick<UpdateMonitor, "status"> = {
  status: () => ({ current: "1.0.0", latest: "1.0.0", latestUrl: null, releaseAvailable: false, majorAvailable: null, majorUrl: null, installKind: "binary", dismissedVersion: null, dismissedCrewVersion: null, bridgeStale: false, restartNeeded: false, checkedAt: null }),
};

describe("POST /share with no service worker", () => {
  const stateDir = mkdtempSync(join(tmpdir(), "collie-share-route-"));
  let base = "";
  let stop = () => {};

  beforeAll(() => {
    const cfg = { ...loadConfig({ HOME: stateDir, COLLIE_STATE_DIR: stateDir }), host: "127.0.0.1", port: 0 };
    const server = startServer({
      cfg,
      registry: new SessionRegistry({ configRoot: stateDir, primarySocketPath: join(stateDir, "herdr.sock"), factory: parts, multiSession: false }),
      push: new Push(cfg),
      snooze: new Snooze(cfg),
      notifyPrefs: new NotifyPrefsStore(cfg),
      // SAFETY: the routes asked here never read the monitor.
      updateMonitor: updateMonitor as UpdateMonitor,
      version: "1.0.0",
      audit: new AuditLog(() => {}),
      activity: new ActivityLedger(cfg, () => 1_000, 60_000),
      crew: { mode: "solo", peerServesBrowser: false, conflict: null, trickReads: false },
      pairing: new PairingStore(filePairingIo(stateDir)),
    });
    base = `http://127.0.0.1:${String(server.port)}`;
    stop = () => void server.stop(true);
  });

  afterAll(() => {
    stop();
    rmSync(stateDir, { recursive: true, force: true });
  });

  test("redirects to the app with share=none, and keeps nothing", async () => {
    const form = new FormData();
    form.append("files", new File([new Uint8Array([0x4f, 0x67, 0x67, 0x53])], "PTT-WA0001.opus", { type: "audio/ogg" }));
    const res = await fetch(`${base}/share`, { method: "POST", body: form, redirect: "manual" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("./?share=none");
    expect(new URL(res.headers.get("location")!, `${base}/share`).href).toBe(`${base}/?share=none`);
    expect(existsSync(join(stateDir, "uploads"))).toBe(false);
  });

  test("a GET of /share is the app shell's business, not this route's", async () => {
    // The same answer as any other app path: the shell, or its 503 build hint where web/dist was not built (CI).
    const res = await fetch(`${base}/share`, { redirect: "manual" });
    const other = await fetch(`${base}/some-app-path`, { redirect: "manual" });
    await res.body?.cancel();
    await other.body?.cancel();
    expect(res.headers.get("location")).toBeNull();
    expect(res.status).toBe(other.status);
  });
});
