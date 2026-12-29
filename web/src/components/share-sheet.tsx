import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { BottomSheet } from "@/components/ui/sheet";
import { useLocale } from "@/hooks/use-locale";
import { basePath } from "@/lib/base-path";
import { formatBytes } from "@/lib/files-view";
import { t } from "@/lib/i18n";
import { acceptShare, shareAccepted, sharePending, sweepOldShares, takePendingShare } from "@/lib/share-inbox";
import type { SharedItems } from "@/lib/share-target";
import { setStatus } from "@/lib/status";

// THE CONFIRM SHEET OF A SHARE (fork, lib/share-target.ts). A share from the phone's share sheet opens the app
// with its files kept on the device; this sheet shows what arrived, names, sizes and words, with Attach and
// Discard. Nothing is uploaded and nothing is written into a draft before Attach.
//
// THE SHEET IS THE SECURITY BOUNDARY. Any web page can POST a form to the share address, and the service worker
// cannot tell that from the phone's share sheet. So a share never reaches a composer by itself: the operator sees
// it and says yes. Mounted once beside the router (App.tsx), so it opens on whatever screen the boot landed on.

/** How long Attach waits for a composer to take the files before it says they are waiting. */
const WAITING_AFTER_MS = 1500;

export function ShareSheet() {
  useLocale();
  const [items, setItems] = useState<SharedItems | null>(null);

  useEffect(() => {
    const open = async () => {
      if (!sharePending()) {
        await sweepOldShares(basePath());
        return;
      }
      const share = await takePendingShare(basePath());
      await sweepOldShares(basePath());
      if (share === null) return;
      if (share === "none") setStatus(t("share.notReceived"), "error");
      else if (share === "failed") setStatus(t("share.failed"), "error");
      else if (share === "expired") setStatus(t("share.expired"), "error");
      else if (share.files.length === 0 && share.text === "") setStatus(share.dropped > 0 ? t("share.dropped", { count: share.dropped }) : t("share.expired"), "error");
      else setItems(share);
    };
    void open();
  }, []);

  function attach() {
    if (items === null) return;
    acceptShare(items);
    setItems(null);
    // A screen with a ready composer takes it at once; anywhere else, say where it went.
    setTimeout(() => {
      if (shareAccepted()) setStatus(t("share.waiting"), "info", null);
    }, WAITING_AFTER_MS);
  }

  return (
    <BottomSheet open={items !== null} onClose={() => setItems(null)} title={t("share.sheet.title")}>
      {items !== null && (
        <div data-slot="share-sheet" className="flex flex-col gap-3">
          {items.files.length > 0 && (
            <ul aria-label={t("share.sheet.files")} className="flex flex-col gap-1.5">
              {items.files.map((file, n) => (
                <li key={`${String(n)}:${file.name}`} className="flex items-baseline justify-between gap-3 rounded-md border border-border px-3 py-2">
                  <span className="min-w-0 break-all text-[15px] text-foreground">{file.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(file.size)}</span>
                </li>
              ))}
            </ul>
          )}
          {items.text !== "" && (
            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-muted-foreground">{t("share.sheet.text")}</span>
              <p data-slot="share-sheet-text" className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border px-3 py-2 text-[15px] text-foreground">
                {items.text}
              </p>
            </div>
          )}
          {items.dropped > 0 && <p className="text-sm text-status-blocked">{t("share.dropped", { count: items.dropped })}</p>}
          <p className="text-sm text-muted-foreground">{t("share.sheet.note")}</p>
          <div className="flex flex-col gap-2">
            <Button type="button" data-slot="share-sheet-attach" className="h-11 w-full" onClick={attach}>
              {t("share.sheet.attach")}
            </Button>
            <Button type="button" variant="outline" data-slot="share-sheet-discard" className="h-11 w-full" onClick={() => setItems(null)}>
              {t("share.sheet.discard")}
            </Button>
          </div>
        </div>
      )}
    </BottomSheet>
  );
}
