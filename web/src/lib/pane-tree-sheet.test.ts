import { describe, expect, it } from "vitest";

import { paneTreeEntries, paneTreeFolds } from "./pane-tree";
import { paneRowKey } from "./hosts";
import type { AgentView } from "./types";

// The header's tree sheet (fork): the whole tree an open pane belongs to, from its root down, across spaces and
// machines, with every branch folded but the way down to the pane and the pane's own.

function pane(paneId: string, over: Partial<AgentView> = {}): AgentView {
  return {
    paneId,
    workspaceId: "w1",
    workspaceLabel: "work",
    workspaceNumber: 1,
    tabId: "w1:t1",
    agent: "claude",
    status: "working",
    cwd: "/srv/work",
    focused: false,
    ...over,
  };
}

function child(paneId: string, parent: string, over: Partial<AgentView> = {}, parentHost?: string): AgentView {
  const at = parentHost === undefined ? { paneId: parent } : { paneId: parent, host: parentHost };
  return pane(paneId, { relation: { parent: at, source: "tag" }, ...over });
}

const ids = (rows: readonly { pane: AgentView }[]) => rows.map((r) => r.pane.paneId);
const keyOf = (all: readonly AgentView[], id: string) => paneRowKey(all.find((p) => p.paneId === id)!);

//   root
//   ├ a          (a worker that started its own helper)
//   │ └ a1
//   ├ b          (the open pane)
//   │ ├ b1
//   │ └ b2 ── b2x
//   └ c ── c1    (blocked inside)
//   other        (another tree, not this one)
const ALL: AgentView[] = [
  pane("root"),
  child("a", "root"),
  child("a1", "a"),
  child("b", "root", { workspaceId: "w2" }),
  child("b1", "b"),
  child("b2", "b"),
  child("b2x", "b2"),
  child("c", "root"),
  child("c1", "c", { status: "blocked" }),
  pane("other"),
  child("o1", "other"),
];
const B = ALL.find((p) => p.paneId === "b")!;

describe("paneTreeEntries: the whole tree an open pane belongs to", () => {
  it("lays out the pane's tree from its root down, and leaves other trees out", () => {
    expect(ids(paneTreeEntries(ALL, B, new Set()))).toEqual(["root", "a", "a1", "b", "b1", "b2", "b2x", "c", "c1"]);
  });

  it("finds the root from a leaf deep down, on another machine too", () => {
    const rows = [pane("r", { host: "lead" }), child("m", "r", { host: "box" }, "lead"), child("leaf", "m", { host: "box" })];
    expect(ids(paneTreeEntries(rows, rows[2]!, new Set()))).toEqual(["r", "m", "leaf"]);
  });

  it("finds a child listed before its parent", () => {
    const rows = [child("k", "p"), child("g", "k"), pane("p")];
    expect(ids(paneTreeEntries(rows, rows[2]!, new Set()))).toEqual(["p", "k", "g"]);
  });

  it("draws the guides of a nested row", () => {
    const out = paneTreeEntries(ALL, B, new Set());
    // b sits above c, so its column runs on; b2 is b's last child, so the column under it is empty.
    expect(out.find((e) => e.pane.paneId === "b2x")?.guides).toEqual(["│", " ", "└"]);
  });
});

describe("paneTreeFolds: the sheet opens on the way down to the pane", () => {
  it("folds every branch but the pane's ancestors and the pane itself", () => {
    const folds = paneTreeFolds(ALL, B);
    expect([...folds].toSorted()).toEqual(["a", "b2", "c", "other"].map((id) => keyOf(ALL, id)).toSorted());
  });

  it("shows the pane, its parent, its siblings and its children; a folded sibling counts what waits", () => {
    const out = paneTreeEntries(ALL, B, paneTreeFolds(ALL, B));
    expect(ids(out)).toEqual(["root", "a", "b", "b1", "b2", "c"]);
    expect(out.find((e) => e.pane.paneId === "c")).toMatchObject({ folded: true, hidden: 1, waiting: 1 });
    expect(out.find((e) => e.pane.paneId === "a")).toMatchObject({ folded: true, hidden: 1, waiting: 0 });
  });

  it("opening a fold also opens the branches under it that hold a waiting row", () => {
    const rows = [pane("r"), child("x", "r"), child("x1", "x"), child("x2", "x1", { status: "blocked" }), child("me", "r")];
    const me = rows[4]!;
    const folded = paneTreeFolds(rows, me);
    const x = paneTreeEntries(rows, me, folded).find((e) => e.pane.paneId === "x");
    expect(x?.opens).toEqual([keyOf(rows, "x"), keyOf(rows, "x1")]);
  });
});
