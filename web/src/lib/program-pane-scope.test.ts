import { describe, expect, it } from "vitest";

import { paneHome, strayPaneScope } from "./program-pane-scope";
import { internScope } from "./scope";
import type { AgentView, SessionSummary } from "./types";

// THE ASSISTANT NEVER MOVES THE GROUP (fork): up from a program pane lands on the lists' home, and a pane the
// lists place in another session than the URL names is re-addressed there.

const sessions: SessionSummary[] = [
  { name: "default", isPrimary: true, reachable: true, agents: 2, working: 0, blocked: 0, kind: "terminal" },
  { name: "assistant", isPrimary: false, reachable: true, agents: 1, working: 0, blocked: 0, kind: "program" },
];

function pane(paneId: string, over: Partial<AgentView> = {}): AgentView {
  return { paneId, workspaceId: "w1", workspaceLabel: "w", workspaceNumber: 1, tabId: "w1:t1", agent: "claude", status: "idle", cwd: "", focused: false, ...over };
}

const DEFAULT = internScope({});
const ASSISTANT = internScope({ session: "assistant" });
// The machine's default view: terminal rows bare, the program's rows tagged with their session.
const LISTS = [pane("w2:p1"), pane("conv-1", { session: "assistant", agent: "pi" })];

describe("paneHome", () => {
  it("is the lists' home on a program pane, so up never lands in the program's group", () => {
    expect(paneHome(ASSISTANT, DEFAULT)).toBe("/");
  });

  it("is the pane's own home when the lists read the pane's session", () => {
    const work = internScope({ session: "work" });
    expect(paneHome(work, work)).toBe("/?s=work");
    expect(paneHome(DEFAULT, DEFAULT)).toBe("/");
  });
});

describe("strayPaneScope", () => {
  const ask = (paneId: string, scope = ASSISTANT, listScope = DEFAULT) =>
    strayPaneScope({ paneId, scope, listScope, panes: LISTS, servers: undefined, sessions });

  it("re-addresses an agent opened under the assistant's group to its own session", () => {
    expect(ask("w2:p1")).toEqual(DEFAULT);
  });

  it("leaves the program's own pane where it is", () => {
    expect(ask("conv-1")).toBeNull();
  });

  it("leaves a pane the lists do not hold, and any pane whose lists read its own session", () => {
    expect(ask("w9:p9")).toBeNull();
    expect(ask("w2:p1", DEFAULT, DEFAULT)).toBeNull();
  });
});
