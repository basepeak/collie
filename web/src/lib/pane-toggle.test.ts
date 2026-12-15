import type { AgentView } from "./types";
import { paneRowKey } from "./hosts";
import { panePlaceParts } from "./pane-name";
import { paneToggleTarget, programPaneCheck } from "./pane-toggle";
import { noteSessionCards } from "./session-cards";
import type { SessionSummary } from "./types";
import type { RecentPane } from "./recent-panes";

// THE ONE-TAP TOGGLE between the assistant (a program pane) and the agents.

function pane(id: string, space = "webapp"): AgentView {
  return {
    paneId: `w1:${id}`,
    workspaceId: "w1",
    workspaceLabel: space,
    workspaceNumber: 1,
    tabId: "w1:t1",
    agent: "claude",
    status: "idle",
    cwd: "/home/you/webapp",
    focused: false,
  };
}

const inbox = pane("inbox", "Assistant");
const a = pane("a");
const b = pane("b");
const c = pane("c");
const isProgram = (p: AgentView) => p.paneId === inbox.paneId;
const seen = (...panes: AgentView[]): RecentPane[] => panes.map((p, i) => ({ row: paneRowKey(p), space: panePlaceParts(p).space, at: 100 - i }));

describe("pane toggle", () => {
  it("from an agent opens the assistant, even when another agent was opened in between", () => {
    const t = paneToggleTarget({ here: b, panes: [inbox, a, b, c], recent: seen(b, a, inbox), isProgram });
    expect(t).toEqual({ pane: inbox, toAssistant: true });
  });

  it("from an agent opens the assistant even when it was never opened on this device", () => {
    expect(paneToggleTarget({ here: a, panes: [a, inbox], recent: [], isProgram })).toEqual({ pane: inbox, toAssistant: true });
  });

  it("from the assistant goes back to the agent opened last", () => {
    const t = paneToggleTarget({ here: inbox, panes: [inbox, a, b, c], recent: seen(inbox, c, a), isProgram });
    expect(t).toEqual({ pane: c, toAssistant: false });
  });

  it("from the assistant with no agent opened before offers nothing", () => {
    expect(paneToggleTarget({ here: inbox, panes: [inbox, a], recent: seen(inbox), isProgram })).toBeNull();
  });

  it("skips a recent agent pane that is gone", () => {
    const t = paneToggleTarget({ here: inbox, panes: [inbox, a], recent: seen(inbox, c, a), isProgram });
    expect(t?.pane).toBe(a);
  });

  it("offers nothing outside a pane, or with no assistant at all", () => {
    expect(paneToggleTarget({ here: undefined, panes: [inbox, a], recent: [], isProgram })).toBeNull();
    expect(paneToggleTarget({ here: a, panes: [a, b], recent: seen(a, b), isProgram })).toBeNull();
  });
});

describe("program pane check", () => {
  const card = (name: string, kind: "terminal" | "program", isPrimary = false): SessionSummary => ({ name, kind, isPrimary, reachable: true, agents: 1, working: 0, blocked: 0 });
  const sessions = [card("main", "terminal", true), card("assistant", "program")];
  beforeEach(() => noteSessionCards(sessions, undefined));

  it("reads an untagged primary pane as an agent and the program's pane as the assistant", () => {
    const isProgram = programPaneCheck({}, undefined, sessions);
    expect(isProgram(a)).toBe(false);
    expect(isProgram({ ...inbox, session: "assistant" })).toBe(true);
  });

  it("would read every untagged pane as the program from the program pane's own scope (why the list scope is used)", () => {
    expect(programPaneCheck({ session: "assistant" }, undefined, sessions)(a)).toBe(true);
  });
});
