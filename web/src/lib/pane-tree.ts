// CHILDREN UNDER THEIR PARENT, IN THE PLACE ORDER (ADR 0204).
//
// The bridge resolves who started whom and puts `relation` on each child: its parent is a row of the
// same answer. This module only DRAWS that: no join rule, no duplicate rule, no cycle rule lives here.
// It finds the parent row by the address the bridge named (`parentRowKey`) and lays one group's rows
// out so a child sits under its parent, in the order the bridge sent among siblings.
//
// Nesting is inside one group only (a space): a child whose parent stands in another space or on
// another machine stays where the bridge placed it and shows one "started by" line instead
// (`startedByOf`). The depth a row draws is capped at {@link TREE_DEPTH_MAX}: a drawing rule of this
// app, not of the contract.
//
// A fold never hides a need: a folded parent counts what waits on the person inside it
// (`TreeEntry.waiting`, by the one triage rule), and that child stays in the Needs you lists, which
// never fold.
import { paneRowKey } from "./hosts";
import { paneSiblings, type SpaceRow } from "./order-move";
import { workspaceGroupKey } from "./pane-groups";
import { needsYou } from "./triage";
import type { AgentView, TabView } from "./types";

/** The deepest indent a row draws. A deeper row draws at this depth, still under its parent. */
export const TREE_DEPTH_MAX = 4;

/** A guide cell in front of a nested row: a line on, a branch, the last branch, or empty. */
export type TreeGuide = "│" | "├" | "└" | " ";

/** One row of a group laid out as a tree. */
export interface TreeEntry {
  readonly pane: AgentView;
  /** The row's depth, 0 for a root, capped at {@link TREE_DEPTH_MAX}. */
  readonly depth: number;
  /** One guide per depth step, for the box lines in front of the row. Empty for a root. */
  readonly guides: readonly TreeGuide[];
  /** True when the row has children in this group, so it can fold. */
  readonly branch: boolean;
  /** True when the person folded this row and its children are hidden. */
  readonly folded: boolean;
  /** How many rows the fold hides (0 when open). */
  readonly hidden: number;
  /** How many of the hidden rows need the person (the triage rule's attention buckets). */
  readonly waiting: number;
  /**
   * The folded rows to open when the person opens this one (fork): this row, and every folded row below it whose
   * branch holds a row that needs the person, so one tap shows the session that waits. Absent when not folded.
   */
  readonly opens?: readonly string[];
}

/** A row drawn flat: a root with no children, nothing folded. */
function flat(pane: AgentView): TreeEntry {
  return { pane, depth: 0, guides: [], branch: false, folded: false, hidden: 0, waiting: 0 };
}

/** The address of the pane's parent row, as the bridge named it; `null` for a row with no relation. */
function parentAddress(pane: AgentView): { host?: string; session?: string; paneId: string } | null {
  const parent = pane.relation?.parent;
  if (parent === undefined) return null;
  // On ANOTHER machine the bridge names the parent's host and session itself, and the child's own session
  // names nothing there; on the child's machine an absent field is the child's own (ADR 0204).
  if (parent.host !== undefined && parent.host !== pane.host) return { host: parent.host, session: parent.session, paneId: parent.paneId };
  return { host: pane.host, session: parent.session ?? pane.session, paneId: parent.paneId };
}

/** The row key of the pane's parent, by the address the bridge named; `null` for a row with no relation. */
export function parentRowKey(pane: AgentView): string | null {
  const address = parentAddress(pane);
  return address === null ? null : paneRowKey(address);
}

/**
 * Whether `row` is the parent the address names. A row with no `session` key matches the address on its
 * host and pane id alone: that machine's part of the answer was not widened, so it shows one session, the
 * one the bridge named (a parent on another machine always carries its session, its row may not).
 */
function isAddressed(row: AgentView, address: { host?: string; session?: string; paneId: string }): boolean {
  if (paneRowKey(row) === paneRowKey(address)) return true;
  return row.session === undefined && paneRowKey(row) === paneRowKey({ host: address.host, paneId: address.paneId });
}

/** How a layout finds a row's parent row key: by default the address the bridge named ({@link parentRowKey}). */
export type ParentKeyOf = (pane: AgentView) => string | null;

/** The row keys among `rows` that draw under a parent that is also among `rows`: the rule {@link nestInPlace} nests by. */
export function nestedRowKeys(rows: readonly AgentView[], parentOf: ParentKeyOf = parentRowKey): Set<string> {
  const keys = new Set(rows.map(paneRowKey));
  const out = new Set<string>();
  for (const pane of rows) {
    const parent = parentOf(pane);
    const key = paneRowKey(pane);
    if (parent !== null && parent !== key && keys.has(parent)) out.add(key);
  }
  return out;
}

/**
 * THE IDS A PANE'S MOVE ENTRIES STEP THROUGH IN A LIST THAT NESTS (ADR 0202 with ADR 0204). The bridge keeps one
 * flat order per tab, and a child draws under its parent whatever its place in it, so a move that names a child,
 * or counts one as a step, promises a change the screen never shows. So only the ROOTS of the pane's tab take
 * part, in their place order (the order they draw in), and a root moves with every child under it. A child that
 * draws under its parent gets no ids, so no Move entry: it moves with its parent.
 *
 * `nestGroup` names the list the view nests in: a space on the Dashboard and in the sidebar, a tab in a space's
 * own view. The drag follows the same rule: a nested row carries no order key (components/place-tree.tsx, `TreeMarks.nested`).
 */
export function treeMoveIds(panes: readonly AgentView[], pane: AgentView, nestGroup: (p: AgentView) => string): string[] {
  const groups = new Map<string, AgentView[]>();
  for (const p of panes) {
    const g = nestGroup(p);
    groups.set(g, [...(groups.get(g) ?? []), p]);
  }
  const nested = new Set<string>();
  for (const rows of groups.values()) for (const key of nestedRowKeys(rows)) nested.add(key);
  if (nested.has(paneRowKey(pane))) return [];
  return paneSiblings(panes.filter((p) => !nested.has(paneRowKey(p))), pane);
}

/**
 * THE ROWS A PANE'S MOVE ENTRIES STEP THROUGH ACROSS ITS WHOLE SPACE (ADR 0202 with ADR 0204). Only the movable
 * roots of `pane`'s own space (same machine, session and workspaceId) take part, ordered by tab order (from `tabs`
 * when given, else first-seen order in `panes`) and then by position in each tab. A child drawn under its parent
 * gets no rows: it moves with its parent, never alone.
 */
export function treeSpaceMoveRows(
  panes: readonly AgentView[],
  pane: AgentView,
  nestGroup: (p: AgentView) => string,
  tabs?: readonly TabView[],
): SpaceRow[] {
  const groups = new Map<string, AgentView[]>();
  for (const p of panes) {
    const g = nestGroup(p);
    groups.set(g, [...(groups.get(g) ?? []), p]);
  }
  const nested = new Set<string>();
  for (const rows of groups.values()) for (const key of nestedRowKeys(rows)) nested.add(key);
  if (nested.has(paneRowKey(pane))) return [];
  const sameSpace = panes.filter(
    (p) =>
      !nested.has(paneRowKey(p)) &&
      p.workspaceId === pane.workspaceId &&
      (p.host ?? "") === (pane.host ?? "") &&
      (p.session ?? "") === (pane.session ?? ""),
  );
  const tabRank = new Map<string, number>();
  if (tabs !== undefined) {
    tabs.forEach((t, i) => {
      if (t.workspaceId === pane.workspaceId && (t.host ?? "") === (pane.host ?? "") && !tabRank.has(t.tabId)) {
        tabRank.set(t.tabId, i);
      }
    });
  }
  const firstSeen = new Map<string, number>();
  sameSpace.forEach((p, i) => {
    if (!firstSeen.has(p.tabId)) firstSeen.set(p.tabId, i);
  });
  const rankOf = (tabId: string) => tabRank.get(tabId) ?? Number.MAX_SAFE_INTEGER;
  return sameSpace
    .toSorted(
      (a, b) =>
        rankOf(a.tabId) - rankOf(b.tabId) ||
        (firstSeen.get(a.tabId) ?? 0) - (firstSeen.get(b.tabId) ?? 0) ||
        (a.tabPosition ?? Number.MAX_SAFE_INTEGER) - (b.tabPosition ?? Number.MAX_SAFE_INTEGER) ||
        a.paneId.localeCompare(b.paneId),
    )
    .map((p) => ({ id: p.paneId, tabId: p.tabId }));
}

/** One row of the picker "Move under" (ADR 0205): a session of the pane's own space, as the tree draws it. */
export interface PlaceTarget {
  readonly pane: AgentView;
  /** The guides of its depth, as the tree draws them (`TreeGuides`). */
  readonly guides: readonly TreeGuide[];
  /** The pane stands under this row now: shown, marked, and not a choice. */
  readonly current: boolean;
}

/**
 * THE ROWS A SESSION CAN BE PUT UNDER (ADR 0205): every session of its own space (same machine, session and space),
 * in the place order, each child under its parent, with `pane` itself and everything under it left out. A pane is
 * never put under itself or under what hangs from it. The row it stands under now stays, marked `current`.
 * Folds are not applied: the picker shows the whole tree. `tabs` orders the space's tabs, as {@link treeSpaceMoveRows} does.
 */
export function placeTargets(panes: readonly AgentView[], pane: AgentView, tabs?: readonly TabView[]): PlaceTarget[] {
  const space = panes.filter(
    (p) => p.workspaceId === pane.workspaceId && (p.host ?? "") === (pane.host ?? "") && (p.session ?? "") === (pane.session ?? ""),
  );
  const own = new Set([paneRowKey(pane)]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of space) {
      const parent = parentRowKey(p);
      if (parent === null || !own.has(parent) || own.has(paneRowKey(p))) continue;
      own.add(paneRowKey(p));
      grew = true;
    }
  }
  const tabRank = new Map<string, number>();
  tabs?.forEach((t, i) => {
    if (t.workspaceId === pane.workspaceId && (t.host ?? "") === (pane.host ?? "") && !tabRank.has(t.tabId)) tabRank.set(t.tabId, i);
  });
  const rankOf = (tabId: string) => tabRank.get(tabId) ?? Number.MAX_SAFE_INTEGER;
  const firstSeen = new Map<string, number>();
  space.forEach((p, i) => {
    if (!firstSeen.has(p.tabId)) firstSeen.set(p.tabId, i);
  });
  const placed = space
    .filter((p) => !own.has(paneRowKey(p)))
    .toSorted(
      (a, b) =>
        rankOf(a.tabId) - rankOf(b.tabId) ||
        (firstSeen.get(a.tabId) ?? 0) - (firstSeen.get(b.tabId) ?? 0) ||
        (a.tabPosition ?? Number.MAX_SAFE_INTEGER) - (b.tabPosition ?? Number.MAX_SAFE_INTEGER) ||
        a.paneId.localeCompare(b.paneId),
    );
  const now = parentRowKey(pane);
  return nestInPlace(placed, new Set(), true).map((entry) => ({ pane: entry.pane, guides: entry.guides, current: now !== null && paneRowKey(entry.pane) === now }));
}

/** The nest group of a space's own view, which nests inside one tab: the tab, on its machine, in its session. */
export function tabNestKey(pane: AgentView): string {
  return `${pane.host ?? ""}\u0000${pane.session ?? ""}\u0000${pane.tabId}`;
}

/**
 * Lay out one group's rows (already in the bridge's place order) with every child under its parent. A row
 * whose parent is not among `rows` is a root here. Rows hidden by a fold are left out; the folded parent
 * says how many, and how many of those need the person.
 */
export function nestInPlace(
  rows: readonly AgentView[],
  folded: ReadonlySet<string>,
  nest = true,
  parentOf: ParentKeyOf = parentRowKey,
): TreeEntry[] {
  if (!nest) return rows.map(flat);
  const isChild = nestedRowKeys(rows, parentOf);
  const children = new Map<string, AgentView[]>();
  for (const pane of rows) {
    const parent = parentOf(pane);
    if (parent === null || !isChild.has(paneRowKey(pane))) continue;
    children.set(parent, [...(children.get(parent) ?? []), pane]);
  }
  if (children.size === 0) return rows.map(flat);

  const out: TreeEntry[] = [];
  const placed = new Set<string>();
  const below = (key: string, seen: Set<string>): AgentView[] => {
    const kids = (children.get(key) ?? []).filter((k) => !seen.has(paneRowKey(k)));
    for (const k of kids) seen.add(paneRowKey(k));
    const rowsBelow: AgentView[] = [];
    for (const k of kids) rowsBelow.push(k, ...below(paneRowKey(k), seen));
    return rowsBelow;
  };
  // The folded rows among `hidden` whose own branch holds a row that needs the person: opened with their folded
  // ancestor, so the tap lands where the wait is. A branch with nothing waiting keeps its fold.
  const foldedOnTheWay = (hidden: readonly AgentView[]): string[] =>
    hidden
      .map(paneRowKey)
      .filter((k) => folded.has(k) && children.has(k) && below(k, new Set([k])).some(needsYou));
    const emit = (pane: AgentView, guides: readonly TreeGuide[]): void => {
    const key = paneRowKey(pane);
    if (placed.has(key)) return;
    placed.add(key);
    const kids = children.get(key) ?? [];
    const isFolded = kids.length > 0 && folded.has(key);
    const hiddenRows = isFolded ? below(key, new Set([key])) : [];
    const entry: TreeEntry = {
      pane,
      depth: Math.min(guides.length, TREE_DEPTH_MAX),
      guides: guides.slice(-TREE_DEPTH_MAX),
      branch: kids.length > 0,
      folded: isFolded,
      hidden: hiddenRows.length,
      waiting: hiddenRows.filter(needsYou).length,
    };
    out.push(isFolded ? { ...entry, opens: [key, ...foldedOnTheWay(hiddenRows)] } : entry);
    if (isFolded) {
      for (const hiddenRow of hiddenRows) placed.add(paneRowKey(hiddenRow));
      return;
    }
    const lead: TreeGuide[] = guides.map((g) => (g === "├" ? "│" : g === "└" ? " " : g));
    kids.forEach((kid, i) => emit(kid, [...lead, i === kids.length - 1 ? "└" : "├"]));
  };
  for (const pane of rows) {
    if (!isChild.has(paneRowKey(pane))) emit(pane, []);
  }
  // A row the walk never reached (a cycle the bridge would have cut; kept so no row can vanish).
  for (const pane of rows) emit(pane, []);
  return out;
}

/**
 * The parent row of a child whose parent stands in ANOTHER SPACE or on another machine, for the "started by"
 * line; `undefined` when the parent is in the same space (it nests there, or sits in another tab of it) or
 * not in the answer.
 */
export function startedByOf(pane: AgentView, all: readonly AgentView[]): AgentView | undefined {
  const found = parentRowOf(pane, all);
  if (found === undefined || workspaceGroupKey(found) === workspaceGroupKey(pane)) return undefined;
  return found;
}

/** The row among `all` that the pane's relation names, on any machine and in any space; `undefined` when absent. */
export function parentRowOf(pane: AgentView, all: readonly AgentView[]): AgentView | undefined {
  const address = parentAddress(pane);
  if (address === null) return undefined;
  return all.find((p) => isAddressed(p, address));
}

// ── THE TREE ORDER AND THE TREE MOVES (fork, on top of ADR 0204) ─────────────────────────────────────────────────
// The place order nests inside one space. The tree order lays the whole answer out as ONE tree, so a child sits
// under its parent on another machine or in another space too; the bridge already resolved that parent across the
// crew (`relation`), so this joins nothing new: it only lets the parent be found outside the group.

/** A parent-key function over the whole answer: a row's parent wherever it stands among `all`. */
function crewParentKeys(all: readonly AgentView[]): ParentKeyOf {
  const keys = new Map<string, string>();
  for (const pane of all) {
    const parent = parentRowOf(pane, all);
    if (parent !== undefined) keys.set(paneRowKey(pane), paneRowKey(parent));
  }
  return (pane) => keys.get(paneRowKey(pane)) ?? null;
}

/**
 * Every row laid out as one tree across spaces and machines (the tree order), in the order given among siblings.
 * The trees come first and the rows in no tree after them, so what an orchestrator started leads the list.
 */
export function nestAcross(rows: readonly AgentView[], folded: ReadonlySet<string>, nest = true): TreeEntry[] {
  if (!nest) return nestInPlace(rows, folded, false);
  const parentOf = crewParentKeys(rows);
  const parents = new Set(rows.map(parentOf).filter((k): k is string => k !== null));
  const inTree = (p: AgentView) => parentOf(p) !== null || parents.has(paneRowKey(p));
  return nestInPlace([...rows.filter(inTree), ...rows.filter((p) => !inTree(p))], folded, true, parentOf);
}

/** The longest role a row draws, in characters: the bridge's own limit (bridge/mux/pane-tree.ts `TREE_ROLE_MAX`). */
export const TREE_ROLE_MAX = 24;

// The bridge's rule for a role, kept here too: a peer one release apart may send what this one would not.
const ROLE = new RegExp(`^[\\p{L}\\p{N}_.-](?:[\\p{L}\\p{N} _.-]{0,${TREE_ROLE_MAX - 2}}[\\p{L}\\p{N}_.-])?$`, "u");

/**
 * The role word the starter gave this pane (the `collie_role` tag, carried on `relation.role`), checked by the same
 * rule the bridge applies; `null` when there is none or it does not pass.
 */
export function paneRole(pane: Pick<AgentView, "relation">): string | null {
  const trimmed = pane.relation?.role?.trim();
  if (trimmed === undefined) return null;
  return ROLE.test(trimmed) ? trimmed : null;
}

/** Whether some row of the answer has a resolved parent among the rows: when the tree order is worth offering. */
export function answerHasTree(all: readonly AgentView[]): boolean {
  return all.some((pane) => parentRowOf(pane, all) !== undefined);
}

/** Where an open pane can move in the tree: its parent, its siblings either side, and its children. */
export interface TreeRelatives {
  readonly parent: AgentView | null;
  readonly children: readonly AgentView[];
  readonly previous: AgentView | null;
  readonly next: AgentView | null;
}

const NO_RELATIVES: TreeRelatives = { parent: null, children: [], previous: null, next: null };

/**
 * The pane's relatives over the whole answer, in the order the tree order draws them. A root's siblings are the
 * other roots that start something; a pane in no tree has none, so the header offers no tree button for it.
 */
export function treeRelatives(all: readonly AgentView[], pane: AgentView): TreeRelatives {
  const parentOf = crewParentKeys(all);
  const key = paneRowKey(pane);
  const startsSomething = (k: string) => all.some((p) => parentOf(p) === k);
  const parentKey = parentOf(pane);
  if (parentKey === null && !startsSomething(key)) return NO_RELATIVES;
  const parent = parentKey === null ? null : (all.find((p) => paneRowKey(p) === parentKey) ?? null);
  const children = all.filter((p) => parentOf(p) === key);
  const siblings = all.filter((p) =>
    parentKey === null ? parentOf(p) === null && startsSomething(paneRowKey(p)) : parentOf(p) === parentKey,
  );
  const at = siblings.findIndex((p) => paneRowKey(p) === key);
  return {
    parent,
    children,
    previous: at > 0 ? (siblings[at - 1] ?? null) : null,
    next: at >= 0 ? (siblings[at + 1] ?? null) : null,
  };
}

/** Whether a pane has any relative to move to, which is when the header offers the tree button. */
export function hasRelatives(r: TreeRelatives): boolean {
  return r.parent !== null || r.previous !== null || r.next !== null || r.children.length > 0;
}

/** The folded rows above `pane` in the tree order, to open so a move shows where it went. */
export function foldedAncestors(all: readonly AgentView[], pane: AgentView, folded: ReadonlySet<string>): string[] {
  const parentOf = crewParentKeys(all);
  const out: string[] = [];
  const seen = new Set<string>();
  for (let k = parentOf(pane); k !== null && !seen.has(k); ) {
    seen.add(k);
    if (folded.has(k)) out.push(k);
    const row = all.find((p) => paneRowKey(p) === k);
    k = row === undefined ? null : parentOf(row);
  }
  return out;
}

// ── THE WHOLE TREE AROUND AN OPEN PANE (fork, the header's tree sheet) ───────────────────────────────────────────

/** The root above `pane` in the crew-wide tree: the pane itself when it has no parent among `all`. */
function rootKeyOf(all: readonly AgentView[], pane: AgentView, parentOf: ParentKeyOf): string {
  let key = paneRowKey(pane);
  const seen = new Set<string>([key]);
  for (let up = parentOf(pane); up !== null && !seen.has(up); ) {
    seen.add(up);
    key = up;
    const row = all.find((p) => paneRowKey(p) === up);
    up = row === undefined ? null : parentOf(row);
  }
  return key;
}

/**
 * The tree `pane` belongs to, laid out from its root down over the whole answer (across spaces and machines, as the
 * tree order nests), in `all`'s order among siblings. Rows under a key in `folded` are left out and counted on it.
 */
export function paneTreeEntries(all: readonly AgentView[], pane: AgentView, folded: ReadonlySet<string>): TreeEntry[] {
  const parentOf = crewParentKeys(all);
  const root = rootKeyOf(all, pane, parentOf);
  const inTree = new Set<string>([root]);
  // `all` may list a child before its parent, so walk until no row joins.
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of all) {
      const key = paneRowKey(p);
      const up = parentOf(p);
      if (!inTree.has(key) && up !== null && inTree.has(up)) {
        inTree.add(key);
        grew = true;
      }
    }
  }
  const rows = all.filter((p) => inTree.has(paneRowKey(p)));
  return nestInPlace(rows, folded, true, (p) => (paneRowKey(p) === root ? null : parentOf(p)));
}

/**
 * The folds the sheet opens with: every branch of the pane's tree but the ones on the way down to the pane and the
 * pane's own, so the pane, its parent, its siblings and its children show and everything else is one folded row.
 */
export function paneTreeFolds(all: readonly AgentView[], pane: AgentView): Set<string> {
  const parentOf = crewParentKeys(all);
  const open = new Set<string>([paneRowKey(pane)]);
  const seen = new Set<string>();
  for (let up = parentOf(pane); up !== null && !seen.has(up); ) {
    seen.add(up);
    open.add(up);
    const row = all.find((p) => paneRowKey(p) === up);
    up = row === undefined ? null : parentOf(row);
  }
  const branches = new Set(all.map(parentOf).filter((k): k is string => k !== null));
  return new Set([...branches].filter((k) => !open.has(k)));
}
