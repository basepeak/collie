import { afterEach, describe, expect, it } from "vitest";

import { listScope } from "./loaders";
import { internScope } from "./scope";
import { __resetSessionCards, noteSessionCards } from "./session-cards";
import type { SessionSummary } from "./types";

// THE LISTS INSIDE A DURABLE CONVERSATION (fork): they read the machine's default view, which carries the durable
// rows, so opening the Inbox never narrows the Dashboard, the switcher or the sidebar to its one group.

afterEach(() => __resetSessionCards());

const sessions: SessionSummary[] = [
  { name: "default", isPrimary: true, reachable: true, agents: 3, working: 0, blocked: 0, kind: "terminal" },
  { name: "work", isPrimary: false, reachable: true, agents: 1, working: 0, blocked: 0, kind: "terminal" },
  { name: "assistant", isPrimary: false, reachable: true, agents: 1, working: 0, blocked: 0, kind: "program" },
];

describe("listScope", () => {
  it("reads the default view inside a durable agent's pane", () => {
    noteSessionCards(sessions, undefined);
    expect(listScope(internScope({ session: "assistant" }), "http://x/pane/conv-1?s=assistant")).toEqual(internScope({}));
  });

  it("keeps a terminal session's pane, any non-pane address, and a scope it has no card for", () => {
    noteSessionCards(sessions, undefined);
    const work = internScope({ session: "work" });
    expect(listScope(work, "http://x/pane/w1%3Ap1?s=work")).toBe(work);
    const assistant = internScope({ session: "assistant" });
    expect(listScope(assistant, "http://x/?s=assistant")).toBe(assistant);
    __resetSessionCards();
    expect(listScope(assistant, "http://x/pane/conv-1?s=assistant")).toBe(assistant);
  });
});
