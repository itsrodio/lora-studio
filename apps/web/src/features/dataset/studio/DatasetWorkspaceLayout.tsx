import type { ReactNode } from "react";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { useSyncedResizablePanel } from "@/lib/workspace-layout";

type ResizablePanelController = ReturnType<typeof useSyncedResizablePanel>;

interface DatasetWorkspaceLayoutProps {
  isXlUp: boolean;
  hasActiveDataset: boolean;
  rightPanel: ResizablePanelController;
  inspectorSheetOpen: boolean;
  onInspectorSheetOpenChange: (open: boolean) => void;
  workspaceMain: ReactNode;
  inspectorPanelNode: ReactNode;
  dialogsAndModals: ReactNode;
}

export function DatasetWorkspaceLayout({
  isXlUp,
  hasActiveDataset,
  rightPanel,
  inspectorSheetOpen,
  onInspectorSheetOpenChange,
  workspaceMain,
  inspectorPanelNode,
  dialogsAndModals,
}: DatasetWorkspaceLayoutProps) {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {isXlUp && hasActiveDataset ? (
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel id="datasets-main" minSize="35%" className="min-h-0 overflow-hidden">
            {workspaceMain}
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel
            id="datasets-right-inspector"
            panelRef={rightPanel.panelRef}
            defaultSize={rightPanel.defaultSize}
            minSize={rightPanel.minSize}
            maxSize={rightPanel.maxSize}
            collapsedSize={0}
            collapsible
            groupResizeBehavior="preserve-pixel-size"
            onResize={rightPanel.onResize}
            className="min-h-0 overflow-hidden bg-card/40"
          >
            {inspectorPanelNode}
          </ResizablePanel>
        </ResizablePanelGroup>
      ) : (
        workspaceMain
      )}

      {!isXlUp && hasActiveDataset && (
        <Sheet open={inspectorSheetOpen} onOpenChange={onInspectorSheetOpenChange}>
          <SheetContent side="right" className="w-80 gap-0 p-0 sm:max-w-sm" showCloseButton={false}>
            <SheetHeader className="sr-only">
              <SheetTitle>Dataset Inspector</SheetTitle>
            </SheetHeader>
            {inspectorPanelNode}
          </SheetContent>
        </Sheet>
      )}

      {dialogsAndModals}
    </div>
  );
}
