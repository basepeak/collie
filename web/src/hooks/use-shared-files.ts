import { useEffect, useRef } from "react";

import { basePath } from "@/lib/base-path";
import { t } from "@/lib/i18n";
import { sharePending, takePendingShare } from "@/lib/share-inbox";
import type { SharedItems } from "@/lib/share-target";
import { setStatus } from "@/lib/status";

/**
 * Hand a share from the phone's share sheet (fork, lib/share-target.ts) to this composer, once, when it is
 * `ready` to attach (online, not locked). `take` gets the files and the shared words; it attaches them through
 * the composer's own path, so every check and the upload are the ones a picked file gets. A share that never
 * reached the service worker is said once, as an error.
 */
export function useSharedFiles(ready: boolean, take: (items: SharedItems) => void | Promise<void>): void {
  const latest = useRef(take);
  latest.current = take;
  useEffect(() => {
    if (!ready || !sharePending()) return;
    void takePendingShare(basePath()).then(
      (items) => {
        if (items === "none") setStatus(t("share.notReceived"), "error");
        else if (items === null) setStatus(t("share.expired"), "error");
        else void latest.current(items);
      },
      () => setStatus(t("share.notReceived"), "error"),
    );
  }, [ready]);
}
