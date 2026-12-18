import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeIDBFactory, uninstallFakeIndexedDB } from "@/test/fake-indexeddb";
import { server } from "@/test/setup";
import type { AgentView, SessionSummary, SnapshotResponse } from "./types";

// THE ASSISTANT OPENED COLD (fork): the first root read runs before any snapshot filed the session cards, so it
// cannot yet tell that the pane's session is a program's. Once the cards are in, the lists are read from the
// machine's default view, so a cold open of the assistant never starts the lists, or the group picker, in its group.

beforeEach(() => {
  vi.resetModules();
  new FakeIDBFactory().install();
});
afterEach(() => uninstallFakeIndexedDB());

const SESSIONS: SessionSummary[] = [
  { name: "default", isPrimary: true, reachable: true, agents: 1, working: 0, blocked: 0, kind: "terminal" },
  { name: "assistant", isPrimary: false, reachable: true, agents: 1, working: 0, blocked: 0, kind: "program" },
];

function pane(paneId: string, over: Partial<AgentView> = {}): AgentView {
  return { paneId, workspaceId: "w1", workspaceLabel: "w", workspaceNumber: 1, tabId: `${paneId}:t`, agent: "claude", status: "idle", cwd: "", focused: false, ...over };
}

function snapshot(agents: AgentView[]): SnapshotResponse {
  return { bridge: "connected", agents, shellPanes: [], workspaces: [], tabs: [], notifications: { snoozedUntil: null }, sessions: SESSIONS, ts: 0 };
}

describe("rootLoader on a cold open of a program's pane", () => {
  it("reads the default view once the cards say the session is a program's", async () => {
    const asked: Array<string | null> = [];
    server.use(
      http.get("/api/snapshot", ({ request }) => {
        const session = new URL(request.url).searchParams.get("session");
        asked.push(session);
        return HttpResponse.json(session === "assistant" ? snapshot([pane("conv-1")]) : snapshot([pane("w2:p1"), pane("conv-1", { session: "assistant" })]));
      }),
    );
    const { rootLoader } = await import("./loaders");
    const data = await rootLoader({ request: new Request("http://localhost/pane/conv-1?s=assistant") });
    expect(asked).toEqual(["assistant", null]);
    expect(data.scope.session).toBeUndefined();
    expect(data.agents.map((a) => a.paneId)).toEqual(["w2:p1", "conv-1"]);
  });

  it("asks once on a terminal session's pane", async () => {
    const asked: Array<string | null> = [];
    server.use(
      http.get("/api/snapshot", ({ request }) => {
        asked.push(new URL(request.url).searchParams.get("session"));
        return HttpResponse.json(snapshot([pane("w2:p1")]));
      }),
    );
    const { rootLoader } = await import("./loaders");
    await rootLoader({ request: new Request("http://localhost/pane/w2%3Ap1") });
    expect(asked).toEqual([null]);
  });
});
