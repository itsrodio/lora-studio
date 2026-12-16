import type { ReactNode } from "react";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { useSyncedResizablePanel } from "@/lib/workspace-layout";

type ResizablePanelController = ReturnType<typeof useSyncedResizablePanel>;

interface DatasetWorkspaceLayoutProps {
  isMdUp: boolean;
  isXlUp: boolean;
  hasActiveDataset: boolean;
  leftPanel: ResizablePanelController;
  rightPanel: ResizablePanelController;
  mobileSidebarOpen: boolean;
  onMobileSidebarOpenChange: (open: boolean) => void;
  inspectorSheetOpen: boolean;
  onInspectorSheetOpenChange: (open: boolean) => void;
  leftSidebarContent: ReactNode;
  workspaceMain: ReactNode;
  inspectorPanelNode: ReactNode;
  dialogsAndModals: ReactNode;
}

export function DatasetWorkspaceLayout({
  isMdUp,
  isXlUp,
  hasActiveDataset,
  leftPanel,
  rightPanel,
  mobileSidebarOpen,
  onMobileSidebarOpenChange,
  inspectorSheetOpen,
  onInspectorSheetOpenChange,
  leftSidebarContent,
  workspaceMain,
  inspectorPanelNode,
  dialogsAndModals,
}: DatasetWorkspaceLayoutProps) {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {isMdUp ? (
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel
            id="datasets-left-sidebar"
            panelRef={leftPanel.panelRef}
            defaultSize={leftPanel.defaultSize}
            minSize={leftPanel.minSize}
            maxSize={leftPanel.maxSize}
            collapsedSize={0}
            collapsible
            groupResizeBehavior="preserve-pixel-size"
            onResize={leftPanel.onResize}
            className="min-h-0 overflow-hidden"
          >
            {leftSidebarContent}
          </ResizablePanel>
          <ResizableHandle withHandle />

          <ResizablePanel id="datasets-main" minSize="35%" className="min-h-0 overflow-hidden">
            {workspaceMain}
          </ResizablePanel>

          {isXlUp && hasActiveDataset && (
            <>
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
            </>
          )}
        </ResizablePanelGroup>
      ) : (
        workspaceMain
      )}

      {!isMdUp && (
        <Sheet open={mobileSidebarOpen} onOpenChange={onMobileSidebarOpenChange}>
          <SheetContent side="left" className="w-72 gap-0 p-0" showCloseButton={false}>
            <SheetHeader className="sr-only">
              <SheetTitle>Datasets</SheetTitle>
            </SheetHeader>
            {leftSidebarContent}
          </SheetContent>
        </Sheet>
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
