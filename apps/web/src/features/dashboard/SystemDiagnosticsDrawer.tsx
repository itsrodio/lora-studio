import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { RemoteServerStatusState } from "@/hooks/useRemoteServerStatus";
import type { SystemInfoResponse } from "@/lib/api";
import { SystemDashboard } from "./SystemDashboard";

interface SystemDiagnosticsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  systemInfo: SystemInfoResponse | null;
  remoteStatus?: RemoteServerStatusState;
  onRefresh: () => void;
  onOpenRemoteSettings: () => void;
}

export function SystemDiagnosticsDrawer({
  open,
  onOpenChange,
  systemInfo,
  remoteStatus,
  onRefresh,
  onOpenRemoteSettings,
}: SystemDiagnosticsDrawerProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="w-full gap-0 p-0 data-[side=right]:sm:max-w-2xl"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>System &amp; Diagnostics</SheetTitle>
          <SheetDescription>
            Live GPU and system hardware telemetry, ML runtime readiness, and diagnostic report
            tools.
          </SheetDescription>
        </SheetHeader>
        {open && (
          <SystemDashboard
            variant="drawer"
            systemInfo={systemInfo}
            remoteStatus={remoteStatus}
            onRefresh={onRefresh}
            onOpenRemoteSettings={() => {
              onOpenChange(false);
              onOpenRemoteSettings();
            }}
            onClose={() => onOpenChange(false)}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}
