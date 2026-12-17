import type { ReactNode } from "react";

import { Icon } from "@/components/icons/icon";
import { PaneTreeInline } from "@/components/tree-nav";
import { useLocale } from "@/hooks/use-locale";
import { paneRowKey } from "@/lib/hosts";
import { t } from "@/lib/i18n";
import { paneName } from "@/lib/pane-name";
import { hasRelatives, treeRelatives } from "@/lib/pane-tree";
import { togglePinnedTree, usePinnedTreeOpen } from "@/lib/pinned-tree";
import type { AgentView } from "@/lib/types";
import { cn } from "@/lib/utils";

// A PINNED ROW AND ITS TREE (fork). A pin that sits in a tree gets a chevron beside its row, a sibling and never inside
// the row's button (DESIGN.md), that opens the whole tree the pane belongs to under the pin: the same rows as the
// header's tree sheet. Closed by default; one pin's tree at a time in the Pinned section (lib/pinned-tree.ts).

/** Whether a pinned pane sits in a tree among `all`: it has a parent there, or it started a pane there. */
export function pinInTree(all: readonly AgentView[], pane: AgentView): boolean {
  return hasRelatives(treeRelatives(all, pane));
}

export function PinnedTreeRow({
  pane,
  all,
  gutter,
  onOpen,
  children,
}: {
  pane: AgentView;
  /** Every row the tree can draw from, in place order. */
  all: readonly AgentView[];
  /** True when some pin in the section has a tree: a pin without one keeps the chevron's width, so the rows line up. */
  gutter: boolean;
  onOpen: (pane: AgentView) => void;
  /** The list's own row for the pin. */
  children: ReactNode;
}) {
  useLocale();
  const key = paneRowKey(pane);
  const inTree = pinInTree(all, pane);
  const open = usePinnedTreeOpen() === key && inTree;
  const name = paneName(pane);
  return (
    <div data-slot="pinned-tree-row" className="flex flex-col">
      <div className="flex min-w-0 items-stretch">
        {inTree ? (
          <button
            type="button"
            data-slot="pinned-tree-toggle"
            aria-expanded={open}
            aria-label={t(open ? "pinnedTree.hide" : "pinnedTree.show", { name })}
            onClick={() => togglePinnedTree(key)}
            className="flex min-h-11 w-7 shrink-0 items-center justify-center rounded-sm text-muted-foreground active:bg-muted"
          >
            <Icon name="disclosure" className={cn("size-4 motion-safe:transition-transform", open && "rotate-90")} aria-hidden />
          </button>
        ) : (
          gutter && <span aria-hidden className="w-7 shrink-0" />
        )}
        <div className="min-w-0 flex-1">{children}</div>
      </div>
      {open && (
        <div className="pl-7">
          <PaneTreeInline all={all} pane={pane} onOpen={onOpen} />
        </div>
      )}
    </div>
  );
}
