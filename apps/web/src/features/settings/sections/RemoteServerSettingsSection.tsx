import { KeyRound, Server } from "lucide-react";
import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { SystemInfoResponse } from "@/lib/api";
import { isHeadlessWebRuntime, isTauriRuntime } from "@/lib/backend-lifecycle";
import { RemoteClientPanel } from "./RemoteClientPanel";
import { RemoteHostPanel } from "./RemoteHostPanel";

interface RemoteServerSettingsSectionProps {
  backendReady: boolean;
  systemInfo: SystemInfoResponse | null;
}

export function RemoteServerSettingsSection({
  backendReady,
  systemInfo,
}: RemoteServerSettingsSectionProps) {
  const [mode, setMode] = useState<"client" | "host">("client");

  if (isTauriRuntime()) {
    return <RemoteClientPanel backendReady={backendReady} />;
  }

  if (isHeadlessWebRuntime()) {
    return <RemoteHostPanel backendReady={backendReady} systemInfo={systemInfo} />;
  }

  return (
    <Tabs
      value={mode}
      onValueChange={(next) => {
        if (next === "client" || next === "host") setMode(next);
      }}
      className="space-y-4"
    >
      <TabsList className="grid w-full grid-cols-2">
        <TabsTrigger value="client" className="gap-1.5 text-xs">
          <Server className="size-3.5" />
          Connect to Remote GPU
        </TabsTrigger>
        <TabsTrigger value="host" className="gap-1.5 text-xs">
          <KeyRound className="size-3.5" />
          Host Access Key
        </TabsTrigger>
      </TabsList>

      <TabsContent value="client" className="mt-0">
        <RemoteClientPanel backendReady={backendReady} />
      </TabsContent>

      <TabsContent value="host" className="mt-0">
        <RemoteHostPanel backendReady={backendReady} systemInfo={systemInfo} />
      </TabsContent>
    </Tabs>
  );
}
