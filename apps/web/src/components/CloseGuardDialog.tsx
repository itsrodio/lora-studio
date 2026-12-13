import { AlertTriangle, Flame, Minimize2, Package, Power, Sparkles } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import { type ActiveTaskInfo, api } from "@/lib/api";
import { type BackendLifecycleStatus, isTauriRuntime } from "@/lib/backend-lifecycle";
import { readStoredBoolean, UI_STORAGE_KEYS } from "@/lib/ui-state";

interface CloseGuardDialogProps {
  backendStatus: BackendLifecycleStatus;
}

function TaskIcon({ kind }: { kind: ActiveTaskInfo["kind"] }) {
  switch (kind) {
    case "training":
      return <Flame className="size-3.5 shrink-0 text-orange-500" />;
    case "autotag":
      return <Sparkles className="size-3.5 shrink-0 text-sky-500" />;
    case "runtime_install":
      return <Package className="size-3.5 shrink-0 text-amber-500" />;
  }
}

export function CloseGuardDialog({ backendStatus }: CloseGuardDialogProps) {
  const [open, setOpen] = useState(false);
  const [tasks, setTasks] = useState<ActiveTaskInfo[]>([]);
  const [stopping, setStopping] = useState(false);
  const statusRef = useRef(backendStatus);
  const checkingRef = useRef(false);

  useEffect(() => {
    statusRef.current = backendStatus;
  }, [backendStatus]);

  const exitApp = useCallback(async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("confirm_exit");
  }, []);

  const handleMinimizeToTray = useCallback(async () => {
    setOpen(false);
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("hide_to_tray");
  }, []);

  const handleStopAndQuit = useCallback(async () => {
    setStopping(true);
    try {
      if (statusRef.current.state === "ready") {
        await api.stopActiveTasks().catch(() => {
          // Proceed with exit even if backend stop call fails
        });
      }
      await exitApp();
    } finally {
      setStopping(false);
    }
  }, [exitApp]);

  useEffect(() => {
    if (!isTauriRuntime()) return;

    let active = true;
    let unlisten: (() => void) | undefined;

    async function setupListener() {
      const [{ invoke }, { listen }] = await Promise.all([
        import("@tauri-apps/api/core"),
        import("@tauri-apps/api/event"),
      ]);

      if (!active) return;

      unlisten = await listen<string>("app-close-requested", async (event) => {
        if (!active || checkingRef.current) return;
        checkingRef.current = true;

        try {
          if (event.payload === "window" && readStoredBoolean(UI_STORAGE_KEYS.closeToTray, false)) {
            await invoke("hide_to_tray");
            return;
          }

          const currentStatus = statusRef.current;
          const activeTasks: ActiveTaskInfo[] = [];

          if (currentStatus.state === "bootstrapping") {
            activeTasks.push({
              kind: "runtime_install",
              id: "backend-bootstrap",
              label: "Bootstrapping Local Python Engine",
              detail: currentStatus.message,
            });
          } else if (currentStatus.state === "ready") {
            try {
              const res = await api.getActiveTasks();
              if (res.tasks) {
                activeTasks.push(...res.tasks);
              }
            } catch {
              // If backend is unreachable, allow immediate exit
            }
          }

          if (!active) return;

          if (activeTasks.length === 0) {
            await invoke("confirm_exit");
            return;
          }

          if (event.payload === "tray") {
            await invoke("show_main_window");
          }

          setTasks(activeTasks);
          setOpen(true);
        } finally {
          checkingRef.current = false;
        }
      });
    }

    void setupListener();

    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, []);

  if (!isTauriRuntime()) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !stopping) setOpen(false);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-amber-500" />
            Background tasks are still running
          </DialogTitle>
          <DialogDescription>
            Closing LoRA Studio will terminate the local engine and interrupt active tasks. You can
            minimize to the system tray to keep them running in the background.
          </DialogDescription>
        </DialogHeader>

        <ItemGroup className="gap-2">
          {tasks.map((task) => (
            <Item
              key={`${task.kind}-${task.id}`}
              variant="muted"
              size="xs"
              className="border-border"
            >
              <ItemMedia variant="icon">
                <TaskIcon kind={task.kind} />
              </ItemMedia>
              <ItemContent className="min-w-0">
                <ItemTitle className="w-full truncate text-xs">
                  {task.kind === "training"
                    ? `Training: ${task.label}`
                    : task.kind === "autotag"
                      ? `Auto-Tagging (${task.subtitle || "VLM"}): ${task.label}`
                      : task.label}
                </ItemTitle>
              </ItemContent>
              {task.detail && (
                <ItemActions>
                  <Badge variant="secondary" className="shrink-0 text-[11px] font-normal">
                    {task.detail}
                  </Badge>
                </ItemActions>
              )}
            </Item>
          ))}
        </ItemGroup>

        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={stopping}
            onClick={() => setOpen(false)}
          >
            Cancel
          </Button>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={stopping}
              onClick={() => void handleMinimizeToTray()}
            >
              <Minimize2 className="size-3.5" />
              Minimize to Tray
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={stopping}
              onClick={() => void handleStopAndQuit()}
            >
              {stopping ? <Spinner className="size-3.5" /> : <Power className="size-3.5" />}
              Stop &amp; Quit
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
