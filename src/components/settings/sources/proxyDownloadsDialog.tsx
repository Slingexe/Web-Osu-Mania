import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useSettingsStore } from "@/stores/settingsStore";

const ProxyDownloadsDialog = ({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) => {
  const setSettings = useSettingsStore.use.setSettings();
  const storeDownloadedBeatmaps =
    useSettingsStore.use.storeDownloadedBeatmaps();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Turn on Proxy Downloads?</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-3">
              <p>
                Beatmaps will download through this website&apos;s server
                instead of straight from a beatmap provider. Only use this if
                the providers are blocked on your network.
              </p>
              <ul className="list-disc space-y-1 pl-5">
                <li>
                  The server picks the beatmap provider, and you can&apos;t
                  choose one yourself.
                </li>
                <li>
                  {storeDownloadedBeatmaps
                    ? "The IndexedDB cache stays on and is locked, so beatmaps you've downloaded are kept in your browser."
                    : "The IndexedDB cache gets turned on and locked, so beatmaps you download are kept in your browser."}
                </li>
                <li>You can download up to 5 new beatmaps every 5 minutes.</li>
              </ul>
              <p>Turning Proxy Downloads off unlocks both settings again.</p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Cancel</Button>
          </DialogClose>
          <Button
            onClick={() => {
              setSettings((draft) => {
                draft.proxyBeatmapDownloads = true;
                draft.storeDownloadedBeatmaps = true;
              });
              onOpenChange(false);
            }}
          >
            Turn On
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ProxyDownloadsDialog;
