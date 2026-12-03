import type { ReactNode } from "react";

import { StartedByLine, TreeRow } from "@/components/ui/tree-row";
import { paneRowKey } from "@/lib/hosts";
import { paneName } from "@/lib/pane-name";
import { nestInPlace, paneRole, startedByOf, type TreeEntry } from "@/lib/pane-tree";
import { foldBranch, unfoldBranches, useTreeFolds } from "@/lib/tree-fold";
import type { AgentView } from "@/lib/types";

/**
 * What a row in a nesting list draws on its own line 1: the role its starter gave it (`role`, fork) and what a fold hides. `nested` is true for a row drawn under
 * its parent: it moves with its parent, so the list gives it no order key (lib/pane-tree.ts `treeMoveIds`).
 */
export interface TreeMarks {
  readonly hidden: number;
  readonly waiting: number;
  readonly nested: boolean;
  /** The role word its starter gave the row (`paneRole`), drawn as a pill beside the name; absent with none. */
  readonly role?: string;
}

const NO_FOLDS: ReadonlySet<string> = new Set();

/**
 * ONE GROUP'S ROWS WITH EVERY CHILD UNDER ITS PARENT (ADR 0204), in the place order the bridge sent. Each row
 * is the list's own row (`render`), wrapped in a {@link TreeRow} only when it sits in a tree: a list with no
 * relation draws exactly what it drew before. A child whose parent stands in another space or on another
 * machine keeps its place and gets one "Started by" line that opens the parent (`onOpenParent`).
 *
 * `all` is every row the list holds (to find a parent outside the group); `nest` off (a query, a flat order)
 * draws every row bare, with no fold, so a match is never folded away.
 */
export function PlaceTreeRows({
  rows,
  all,
  render,
  onOpenParent,
  nest = true,
}: {
  rows: readonly AgentView[];
  all: readonly AgentView[];
  render: (pane: AgentView, marks: TreeMarks | undefined) => ReactNode;
  onOpenParent: (parent: AgentView) => void;
  nest?: boolean;
}) {
  const folds = useTreeFolds();
  const entries = nestInPlace(rows, nest ? folds : NO_FOLDS, nest);
  return (
    <>
      {entries.map((entry) => (
        <TreeEntryRow
          key={paneRowKey(entry.pane)}
          entry={entry}
          outside={nest ? startedByOf(entry.pane, all) : undefined}
          render={render}
          onOpenParent={onOpenParent}
        />
      ))}
    </>
  );
}

/**
 * ONE ROW OF A NESTING LIST: the list's own row, in a {@link TreeRow} only when it sits in a tree, and the "Started
 * by" line under it when its parent stands outside the list (`outside`). The place order and the tree order both
 * draw a row through this, so the two look the same.
 */
export function TreeEntryRow({
  entry,
  outside,
  render,
  onOpenParent,
}: {
  entry: TreeEntry;
  outside?: AgentView | undefined;
  render: (pane: AgentView, marks: TreeMarks | undefined) => ReactNode;
  onOpenParent?: ((parent: AgentView) => void) | undefined;
}) {
  const { pane } = entry;
  const key = paneRowKey(pane);
  const nested = entry.guides.length > 0;
  const inTree = nested || entry.branch || outside !== undefined;
  if (!inTree) return <>{render(pane, undefined)}</>;
  const role = paneRole(pane);
  const marks: TreeMarks = role === null ? { hidden: entry.hidden, waiting: entry.waiting, nested } : { hidden: entry.hidden, waiting: entry.waiting, nested, role };
  return (
    <>
      <TreeRow
        guides={entry.guides}
        branch={entry.branch}
        folded={entry.folded}
        name={paneName(pane)}
        onToggle={() => (entry.folded ? unfoldBranches(entry.opens ?? [key]) : foldBranch(key))}
      >
        {render(pane, marks)}
      </TreeRow>
      {outside !== undefined && onOpenParent !== undefined && (
        <StartedByLine name={paneName(outside)} onOpen={() => onOpenParent(outside)} />
      )}
    </>
  );
}
