import { useState, type ReactNode } from "react";

import { Icon } from "@/components/icons/icon";
import type { IconKey } from "@/components/icons/keys";
import { PaneBadge } from "@/components/pane-badge";
import { StatusDot } from "@/components/status-badge";
import { BottomSheet } from "@/components/ui/sheet";
import { FoldSummary, TreeRow } from "@/components/ui/tree-row";
import { useLocale } from "@/hooks/use-locale";
import { paneRowKey } from "@/lib/hosts";
import { t } from "@/lib/i18n";
import { paneName } from "@/lib/pane-name";
import { paneRole, paneTreeEntries, paneTreeFolds, type TreeRelatives } from "@/lib/pane-tree";
import { shortcutTarget, type ShortcutTarget } from "@/lib/shortcuts/target";
import type { AgentView } from "@/lib/types";
import { cn } from "@/lib/utils";

// MOVING THROUGH THE TREE FROM AN OPEN PANE (fork; lib/pane-tree.ts, over the parents the bridge resolved, ADR 0204).
// The header's tree button opens `TreeNavSheet`: the WHOLE tree this pane belongs to, from its root down, across
// spaces and machines as the tree order nests. The way down to this pane and its own branch are open, every other
// branch is folded with its counts, and a tap on a row opens that pane. A bar above it holds the four moves the
// keyboard has (`tree_parent`, `tree_previous`, `tree_next`, `tree_first_child`, lib/shortcuts/actions.ts), with
// their key hints, so folding a branch never hides a hint. A move is the caller's: sideways, like the switcher
// (ADR 0067).
//
// The sheet keeps its folds to itself, set fresh each time it opens: its defaults are about where you stand now,
// and folding here must not fold the rows of your lists (lib/tree-fold.ts keeps those).

/** One move of the bar: its icon, its key's action and its words; absent when the pane has no such relative. */
function MoveButton({
  to,
  icon,
  label,
  target,
  onMove,
}: {
  to: AgentView | null | undefined;
  icon: IconKey;
  label: (name: string) => string;
  target: ShortcutTarget;
  onMove: (pane: AgentView) => void;
}) {
  if (to === null || to === undefined) return null;
  const words = label(paneName(to));
  return (
    <button
      type="button"
      {...target}
      onClick={() => onMove(to)}
      aria-label={words}
      title={words}
      className="flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border text-muted-foreground active:bg-muted"
    >
      <Icon name={icon} className="size-5" aria-hidden />
    </button>
  );
}

/** A row of the tree: the pane's status, its name, the role its starter gave it, and what a fold hides. */
function TreeSheetRow({
  pane,
  current,
  hidden,
  waiting,
  onOpen,
}: {
  pane: AgentView;
  current: boolean;
  hidden: number;
  waiting: number;
  onOpen: () => void;
}): ReactNode {
  const role = paneRole(pane);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={current ? "true" : undefined}
      data-slot="tree-sheet-row"
      className={cn(
        "flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left active:bg-muted",
        current && "bg-accent font-medium text-accent-foreground",
      )}
    >
      <StatusDot status={pane.status} className="size-2.5 shrink-0" />
      <span className="min-w-0 truncate">{paneName(pane)}</span>
      {role !== null && <PaneBadge pane={{ badge: { text: role } }} className="shrink-0" />}
      {current && <span className="sr-only">{t("treeNav.current")}</span>}
      <FoldSummary hidden={hidden} waiting={waiting} className="ml-auto" />
    </button>
  );
}

/**
 * THE WHOLE TREE A PANE BELONGS TO, AS ROWS (fork): from its root down, the pane marked, each branch with its
 * chevron and fold counts, a child with its role. The tree sheet and a pinned row's inline tree draw it. The caller
 * owns the folds: the sheet resets them on each open, the inline tree keeps them while it stays open.
 */
export function PaneTreeList({
  all,
  pane,
  folds,
  onFoldsChange,
  onOpen,
  className,
}: {
  all: readonly AgentView[];
  pane: AgentView;
  folds: ReadonlySet<string>;
  onFoldsChange: (update: (was: ReadonlySet<string>) => ReadonlySet<string>) => void;
  onOpen: (pane: AgentView) => void;
  className?: string;
}) {
  useLocale();
  const here = paneRowKey(pane);
  const entries = paneTreeEntries(all, pane, folds);
  return (
    <div role="list" aria-label={t("treeNav.tree")} className={cn("flex flex-col", className)}>
      {entries.map((entry) => {
        const key = paneRowKey(entry.pane);
        return (
          <div role="listitem" key={key}>
            <TreeRow
              guides={entry.guides}
              branch={entry.branch}
              folded={entry.folded}
              name={paneName(entry.pane)}
              onToggle={() =>
                onFoldsChange((was) => {
                  const now = new Set(was);
                  // Opening also opens the folds below that hold a session waiting for you (the tree order's rule).
                  if (entry.folded) for (const k of entry.opens ?? [key]) now.delete(k);
                  else now.add(key);
                  return now;
                })
              }
            >
              <TreeSheetRow
                pane={entry.pane}
                current={key === here}
                hidden={entry.hidden}
                waiting={entry.waiting}
                onOpen={() => onOpen(entry.pane)}
              />
            </TreeRow>
          </div>
        );
      })}
    </div>
  );
}

/**
 * The tree under a pinned row (fork): {@link PaneTreeList} with folds of its own, set to the sheet's defaults when it
 * opens and kept while it stays open; never the lists' folds (lib/tree-fold.ts).
 */
export function PaneTreeInline({ all, pane, onOpen }: { all: readonly AgentView[]; pane: AgentView; onOpen: (pane: AgentView) => void }) {
  const [folds, setFolds] = useState<ReadonlySet<string>>(() => paneTreeFolds(all, pane));
  return <PaneTreeList all={all} pane={pane} folds={folds} onFoldsChange={setFolds} onOpen={onOpen} className="pb-1" />;
}

/** The sheet the header's tree button opens: the moves, then the whole tree the pane belongs to. */
export function TreeNavSheet({
  open,
  onClose,
  all,
  pane,
  relatives,
  onMove,
}: {
  open: boolean;
  onClose: () => void;
  /** Every row the tree can draw from, in the order the tree order draws siblings. */
  all: readonly AgentView[];
  /** The open pane: highlighted, and the way down to it starts open. */
  pane: AgentView;
  relatives: TreeRelatives;
  onMove: (pane: AgentView) => void;
}) {
  useLocale();
  const here = paneRowKey(pane);
  const [folds, setFolds] = useState<ReadonlySet<string>>(() => paneTreeFolds(all, pane));
  // Fresh each time the sheet opens, or the pane under it changes: the defaults follow where you stand. Set while
  // rendering when that changes (React's own way to reset state on a prop), so a poll that only brings new rows
  // never undoes a fold the person just made.
  const openedOn = open ? here : null;
  const [seenOn, setSeenOn] = useState<string | null>(openedOn);
  if (seenOn !== openedOn) {
    setSeenOn(openedOn);
    if (openedOn !== null) setFolds(paneTreeFolds(all, pane));
  }
  const { parent, previous, next, children } = relatives;
  return (
    <BottomSheet open={open} onClose={onClose} title={t("treeNav.title")}>
      <div className="flex flex-col gap-2 pb-2">
        <div className="flex gap-2 px-1" role="group" aria-label={t("treeNav.moves")}>
          <MoveButton to={parent} icon="folder-up" label={(name) => t("treeNav.parent", { name })} target={shortcutTarget("tree_parent")} onMove={onMove} />
          <MoveButton to={previous} icon="space-prev" label={(name) => t("treeNav.previous", { name })} target={shortcutTarget("tree_previous")} onMove={onMove} />
          <MoveButton to={next} icon="space-next" label={(name) => t("treeNav.next", { name })} target={shortcutTarget("tree_next")} onMove={onMove} />
          <MoveButton to={children[0]} icon="tree-child" label={(name) => t("treeNav.firstChild", { name })} target={shortcutTarget("tree_first_child")} onMove={onMove} />
        </div>
        <PaneTreeList
          all={all}
          pane={pane}
          folds={folds}
          onFoldsChange={setFolds}
          onOpen={(row) => (paneRowKey(row) === here ? onClose() : onMove(row))}
        />
      </div>
    </BottomSheet>
  );
}
