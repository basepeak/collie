import { useEffect, useRef } from "react";

import { t } from "@/lib/i18n";
import { takeAcceptedShare, useAcceptedShareVersion } from "@/lib/share-inbox";
import type { SharedItems } from "@/lib/share-target";
import { setStatus } from "@/lib/status";

/**
 * Hand a share the operator confirmed with Attach (fork, components/share-sheet.tsx) to this composer, once,
 * when it is `ready` to attach (online, not locked, the host's upload list read). `take` gets the files and the
 * shared words; it attaches them through the composer's own path, so every check and the upload are the ones a
 * picked file gets. Nothing reaches a composer before the operator confirmed it.
 */
export function useSharedFiles(ready: boolean, take: (items: SharedItems) => void | Promise<void>): void {
  const latest = useRef(take);
  latest.current = take;
  const version = useAcceptedShareVersion();
  useEffect(() => {
    if (!ready) return;
    const items = takeAcceptedShare();
    if (items === null) return;
    const attach = async () => {
      try {
        await latest.current(items);
      } catch {
        setStatus(t("share.failed"), "error");
      }
    };
    void attach();
  }, [ready, version]);
}
