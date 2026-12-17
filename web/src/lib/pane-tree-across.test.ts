import { describe, expect, it } from "vitest";

import { answerHasTree, foldedAncestors, hasRelatives, nestAcross, nestInPlace, parentRowOf, treeRelatives } from "./pane-tree";
import { paneRowKey } from "./hosts";
import type { AgentView } from "./types";

// The fork's tree order and tree moves, on top of the relation the bridge resolves (ADR 0204): one tree across
// spaces and machines, laid out from `relation` alone.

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

describe("nestAcross: the tree order nests across spaces and machines", () => {
  it("puts a child under a parent in another space", () => {
    const rows = [pane("p"), pane("q", { workspaceId: "w2" }), child("c", "p", { workspaceId: "w2" })];
    const out = nestAcross(rows, new Set());
    expect(ids(out)).toEqual(["p", "c", "q"]);
    expect(out.map((r) => r.guides.join(""))).toEqual(["", "└", ""]);
  });

  it("puts a child on a member under its parent on the lead", () => {
    const rows = [pane("p", { host: "lead" }), pane("x", { host: "box" }), child("c", "p", { host: "box" }, "lead")];
    const out = nestAcross(rows, new Set());
    expect(ids(out)).toEqual(["p", "c", "x"]);
  });

  it("folds a branch and counts what waits inside", () => {
    const rows = [pane("p"), child("c", "p", { status: "blocked" }), child("g", "c")];
    const out = nestAcross(rows, new Set([paneRowKey(rows[0]!)]));
    expect(ids(out)).toEqual(["p"]);
    expect(out[0]).toMatchObject({ folded: true, hidden: 2, waiting: 1 });
  });

  it("draws every row flat when nesting is off (a query)", () => {
    const rows = [pane("p"), child("c", "p", { workspaceId: "w2" })];
    expect(nestAcross(rows, new Set(), false).every((r) => r.guides.length === 0 && !r.branch)).toBe(true);
  });

  it("offers the order only while some row has a parent among the rows", () => {
    expect(answerHasTree([pane("a"), pane("b")])).toBe(false);
    expect(answerHasTree([pane("a"), child("b", "gone")])).toBe(false);
    expect(answerHasTree([pane("a"), child("b", "a", { workspaceId: "w9" })])).toBe(true);
  });

  it("finds a parent row on another machine whose row carries no session", () => {
    const parent = pane("p", { host: "lead" });
    const kid = pane("c", { host: "box", relation: { parent: { paneId: "p", host: "lead", session: "main" }, source: "tag" } });
    expect(parentRowOf(kid, [parent, kid])).toBe(parent);
  });
});

describe("treeRelatives: the moves from an open pane", () => {
  const rows = [
    pane("root"),
    child("a", "root"),
    child("a1", "a", { workspaceId: "w2" }),
    child("b", "root", { workspaceId: "w3" }),
    pane("other"),
    child("o1", "other"),
    pane("lone"),
  ];
  const at = (id: string) => rows.find((r) => r.paneId === id)!;

  it("names the parent, the siblings either side and the children", () => {
    const r = treeRelatives(rows, at("a"));
    expect(r.parent?.paneId).toBe("root");
    expect(r.previous).toBeNull();
    expect(r.next?.paneId).toBe("b");
    expect(r.children.map((p) => p.paneId)).toEqual(["a1"]);
  });

  it("steps across the roots that start something", () => {
    const r = treeRelatives(rows, at("root"));
    expect(r.parent).toBeNull();
    expect(r.next?.paneId).toBe("other");
    expect(treeRelatives(rows, at("other")).previous?.paneId).toBe("root");
  });

  it("gives a pane in no tree nothing to move to", () => {
    expect(hasRelatives(treeRelatives(rows, at("lone")))).toBe(false);
  });

  it("lists the folded rows above a pane, nearest first", () => {
    const folds = new Set([paneRowKey(at("root")), paneRowKey(at("a"))]);
    expect(foldedAncestors(rows, at("a1"), folds)).toEqual([paneRowKey(at("a")), paneRowKey(at("root"))]);
  });
});

describe("nestInPlace — what opening a folded row opens (fork)", () => {
  // root ─ mid ─ leaf (blocked), root ─ calm ─ quiet: two folded branches under one folded root.
  const rows = [
    pane("root"),
    child("mid", "root"),
    child("leaf", "mid", { status: "blocked" }),
    child("calm", "root"),
    child("quiet", "calm", { status: "idle" }),
  ];
  const key = (id: string) => paneRowKey(rows.find((r) => r.paneId === id)!);

  it("opens the row and every folded row on the way to a session that needs you, and no other", () => {
    const [top] = nestInPlace(rows, new Set([key("root"), key("mid"), key("calm")]));
    expect(top!.folded).toBe(true);
    expect(top!.opens).toEqual([key("root"), key("mid")]);
  });

  it("opens the row alone when nothing below it waits", () => {
    const calm = rows.map((r) => ({ ...r, status: "idle" as const }));
    const [top] = nestInPlace(calm, new Set([key("root"), key("mid")]));
    expect(top!.opens).toEqual([key("root")]);
  });

  it("names nothing to open on a row that is not folded", () => {
    expect(nestInPlace(rows, new Set()).every((e) => e.opens === undefined)).toBe(true);
  });
});
