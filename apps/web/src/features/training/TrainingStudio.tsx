import { useCallback, useRef, useState } from "react";
import { HardwareFilterNotice } from "@/components/HardwareFilterNotice";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { TrainingEngineCard } from "@/features/training/TrainingEngineCard";
import { TrainingMonitor } from "@/features/training/TrainingMonitor";
import type { RemoteServerStatusState } from "@/hooks/useRemoteServerStatus";
import { useMediaQuery } from "@/hooks/use-mobile";
import { isHeadlessWebRuntime } from "@/lib/backend-lifecycle";
import { type StudioRoute } from "@/lib/router";
import { useSyncedResizablePanel } from "@/lib/workspace-layout";
import { recommendStepsForDataset } from "./studio/trainingConfigHelpers";
import { ExecutionTargetCard } from "./studio/ExecutionTargetCard";
import { TrainingAdvancedSection } from "./studio/TrainingAdvancedSection";
import { TrainingHyperparamsCard } from "./studio/TrainingHyperparamsCard";
import { TrainingIdentityCard } from "./studio/TrainingIdentityCard";
import { TrainingLaunchSidebar } from "./studio/TrainingLaunchSidebar";
import { TrainingProfileCard } from "./studio/TrainingProfileCard";
import { TrainingRunsSidebar } from "./studio/TrainingRunsSidebar";
import { TrainingSamplesCard } from "./studio/TrainingSamplesCard";
import { TrainingStudioDialogs } from "./studio/TrainingStudioDialogs";
import { TrainingWorkspaceToolbar } from "./studio/TrainingWorkspaceToolbar";
import { useTrainingCapabilities } from "./studio/useTrainingCapabilities";
import { useTrainingStudioState } from "./studio/useTrainingStudioState";
import { VideoTrainingParamsCard } from "./studio/VideoTrainingParamsCard";

interface TrainingStudioProps {
  projectId: string;
  routeJobId: string | null;
  isActiveTab: boolean;
  remoteStatus?: RemoteServerStatusState;
  onNavigateRoute: (route: StudioRoute, options?: { replace?: boolean }) => void;
  onOpenSettings?: (scope: SettingsScope) => void;
  settingsVersion?: number;
}

export function TrainingStudio({
  projectId,
  routeJobId,
  isActiveTab,
  remoteStatus,
  onNavigateRoute,
  onOpenSettings,
  settingsVersion = 0,
}: TrainingStudioProps) {
  const isMdUp = useMediaQuery("(min-width: 768px)", true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [advancedOverride, setAdvancedOverride] = useState<boolean | null>(null);
  const appliedSmartDefaultRef = useRef(false);

  const leftPanel = useSyncedResizablePanel({
    side: "left",
    isActive: isActiveTab,
    enabled: isMdUp,
  });

  const onCloseMobileSidebar = useCallback(() => setMobileSidebarOpen(false), []);

  const studio = useTrainingStudioState({
    projectId,
    routeJobId,
    isActiveTab,
    settingsVersion,
    onNavigateRoute,
    appliedSmartDefaultRef,
    onCloseMobileSidebar,
  });

  const selectedDataset = studio.datasets.find((d) => d.id === studio.config.dataset_id);
  const activeModality: "image" | "video" =
    selectedDataset?.modality === "video" ? "video" : "image";

  const caps = useTrainingCapabilities({
    isActiveTab,
    modality: activeModality,
    presetsData: studio.presetsData,
    config: studio.config,
    setConfig: studio.setConfig,
    setActivePresetId: studio.setActivePresetId,
    appliedSmartDefaultRef,
  });

  const selectedJob = studio.jobs.find((j) => j.id === studio.selectedJobId) ?? null;
  const selectedBaseModel = (studio.presetsData?.models ?? []).find(
    (m) => m.id === caps.effectiveBaseModel,
  );
  const recommendedSteps = recommendStepsForDataset(
    selectedDataset?.item_count,
    selectedBaseModel?.default_steps ?? 1000,
  );
  const isMonitorMode = studio.mode === "monitor" && Boolean(selectedJob);
  const advancedOpen = advancedOverride ?? !caps.hideUnsupported;
  const canStart =
    studio.preflight !== null
      ? studio.preflight.can_start
      : Boolean(selectedDataset && selectedDataset.tagged_count > 0);
  const isRemoteTarget = studio.config.engine === "remote";
  const isAppleGpu = caps.capabilities?.hardware.gpu_vendor === "apple";
  const showEnginePath =
    (!caps.effectiveHideUnsupported || Boolean(studio.config.ai_toolkit_path?.trim())) &&
    !isRemoteTarget &&
    !isAppleGpu;
  const hw = caps.capabilities?.hardware;
  const autoManagedMemoryCount =
    caps.effectiveHideUnsupported &&
    hw &&
    (hw.gpu_vendor === "cpu" ||
      (hw.gpu_vendor !== "apple" && hw.vram_total_mb > 0 && hw.vram_total_mb < 14.5 * 1024) ||
      (hw.gpu_vendor === "apple" && hw.ram_total_mb > 0 && hw.ram_total_mb < 32 * 1024))
      ? 3
      : 0;
  const samplesHiddenCount =
    caps.filteredPreviewModes.hiddenCount +
    (caps.effectiveHideUnsupported && !showEnginePath && !isRemoteTarget && !isAppleGpu ? 1 : 0);
  const samplesUnsupportedCount = caps.filteredPreviewModes.unsupportedCount;
  const remoteGpu = remoteStatus?.probe?.gpus?.[0];
  const availableVramMb = isRemoteTarget
    ? (remoteGpu?.vram_total_mb ?? 0)
    : (studio.presetsData?.detected_vram_mb ?? 0);
  const targetLabel = isRemoteTarget
    ? (remoteGpu?.name ?? "Remote GPU")
    : (studio.presetsData?.detected_gpu ?? "CPU mode");

  const leftSidebarContent = (
    <TrainingRunsSidebar
      jobs={studio.jobs}
      isMonitorMode={isMonitorMode}
      selectedJobId={studio.selectedJobId}
      onNewRun={studio.openConfigureMode}
      onSelectJob={studio.openMonitorJob}
      onDeleteJob={studio.setDeleteJobTarget}
    />
  );

  const workspaceMain = (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <TrainingWorkspaceToolbar
        isSidebarOpen={isMdUp ? leftPanel.isOpen : mobileSidebarOpen}
        isDesktopSidebarOpen={leftPanel.isOpen}
        onToggleSidebar={() => {
          if (isMdUp) leftPanel.toggle();
          else setMobileSidebarOpen((v) => !v);
        }}
        isMonitorMode={isMonitorMode}
        jobs={studio.jobs}
        selectedJob={selectedJob}
        presetsData={studio.presetsData}
        config={studio.config}
        remoteProbe={remoteStatus?.probe ?? null}
        starting={studio.starting}
        canStart={canStart}
        onNewRun={studio.openConfigureMode}
        onSelectJob={studio.openMonitorJob}
        onPreviewYaml={() => void studio.handlePreviewYaml(caps.effectiveConfig)}
      />

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-6xl p-4 sm:p-6">
          {isMonitorMode && selectedJob ? (
            <TrainingMonitor
              key={selectedJob.id}
              job={selectedJob}
              onJobUpdated={studio.handleJobUpdated}
              onEditConfig={studio.handleEditJobConfig}
              onApplyQuickFix={studio.handleApplyQuickFix}
              onOpenSettings={onOpenSettings}
              onRequestDelete={studio.setDeleteJobTarget}
            />
          ) : (
            <form
              id="training-config-form"
              onSubmit={(e) => void studio.handleStartTraining(e, caps.effectiveConfig)}
              className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start xl:grid-cols-[minmax(0,1fr)_360px]"
            >
              <div className="min-w-0 space-y-5">
                {studio.error && (
                  <Alert variant="destructive">
                    <AlertDescription className="text-xs">{studio.error}</AlertDescription>
                  </Alert>
                )}

                {!isHeadlessWebRuntime() && (
                  <ExecutionTargetCard
                    config={studio.config}
                    remoteConfig={remoteStatus?.config ?? studio.remoteConfig}
                    remoteProbe={remoteStatus?.probe ?? null}
                    hasLocalGpu={(caps.capabilities?.hardware.gpu_vendor ?? "cpu") !== "cpu"}
                    onSelectTarget={(target) => {
                      studio.setConfig((prev) => ({
                        ...prev,
                        engine: target === "remote" ? "remote" : undefined,
                        dry_run:
                          target === "remote" ? false : !studio.presetsData?.engine_health?.ready,
                      }));
                    }}
                    onOpenSettings={onOpenSettings}
                  />
                )}

                {studio.config.engine !== "remote" && (
                  <TrainingEngineCard
                    initialHealth={studio.presetsData?.engine_health ?? null}
                    customPath={studio.config.ai_toolkit_path ?? undefined}
                    onHealthChanged={studio.handleEngineHealthChanged}
                  />
                )}

                <TrainingProfileCard
                  hideUnsupported={caps.hideUnsupported}
                  activeTrainingProfile={caps.activeTrainingProfile}
                  qualityTier={caps.qualityTier}
                  onQualityTierChange={caps.handleQualityTierChange}
                  hardware={caps.capabilities?.hardware}
                  presetsData={studio.presetsData}
                  selectedBaseModelName={selectedBaseModel?.name}
                  effectiveBaseModel={caps.effectiveBaseModel}
                  effectiveDtype={caps.effectiveDtype}
                  effectiveOptimizer={caps.effectiveOptimizer}
                  effectivePreviewMode={caps.effectivePreviewMode}
                  config={studio.config}
                  visiblePresets={caps.filteredPresets.visible}
                  activePresetId={studio.activePresetId}
                  presetCapMap={caps.presetCapMap}
                  onApplyPreset={studio.applyPreset}
                  headerNotice={
                    studio.config.engine !== "remote" ? (
                      <HardwareFilterNotice
                        variant="inline"
                        hardware={caps.capabilities?.hardware}
                        hideUnsupported={caps.hideUnsupported}
                        hiddenCount={caps.totalHiddenCount}
                        unsupportedCount={caps.totalUnsupportedCount}
                        onOpenSettings={onOpenSettings}
                      />
                    ) : undefined
                  }
                />

                <TrainingIdentityCard
                  modality={activeModality}
                  config={studio.config}
                  setConfig={studio.setConfig}
                  datasets={studio.datasets}
                  selectedDataset={selectedDataset}
                  models={studio.presetsData?.models ?? []}
                  visibleModels={caps.filteredModels.visible}
                  indexedModels={studio.indexedModels}
                  effectiveBaseModel={caps.effectiveBaseModel}
                  selectedBaseModel={selectedBaseModel}
                  baseModelCapMap={caps.baseModelCapMap}
                  selectedModelCap={caps.selectedModelCap}
                  onOpenSettings={onOpenSettings}
                />

                {activeModality === "video" && (
                  <VideoTrainingParamsCard
                    config={studio.config}
                    setConfig={studio.setConfig}
                    selectedBaseModel={selectedBaseModel}
                  />
                )}

                <TrainingAdvancedSection
                  open={advancedOpen}
                  onOpenChange={setAdvancedOverride}
                  config={studio.config}
                  effectiveOptimizer={caps.effectiveOptimizer}
                  effectiveDtype={caps.effectiveDtype}
                  effectivePreviewMode={caps.effectivePreviewMode}
                >
                  <TrainingHyperparamsCard
                    config={studio.config}
                    setConfig={studio.setConfig}
                    recommendedSteps={recommendedSteps}
                    hideUnsupported={caps.effectiveHideUnsupported}
                    hardware={caps.capabilities?.hardware}
                    loraRankMax={caps.loraRankMax}
                    loraAlphaMax={caps.loraAlphaMax}
                    effectiveOptimizer={caps.effectiveOptimizer}
                    effectiveDtype={caps.effectiveDtype}
                    visibleOptimizers={caps.filteredOptimizers.visible}
                    visibleDtypes={caps.filteredDtypes.visible}
                    optimizerCapMap={caps.optimizerCapMap}
                    dtypeCapMap={caps.dtypeCapMap}
                    selectedOptimizerCap={caps.selectedOptimizerCap}
                    selectedDtypeCap={caps.selectedDtypeCap}
                    headerNotice={
                      studio.config.engine !== "remote" ? (
                        <HardwareFilterNotice
                          variant="inline"
                          hardware={caps.capabilities?.hardware}
                          hideUnsupported={caps.effectiveHideUnsupported}
                          hiddenCount={
                            caps.filteredOptimizers.hiddenCount +
                            caps.filteredDtypes.hiddenCount +
                            autoManagedMemoryCount
                          }
                          unsupportedCount={
                            caps.filteredOptimizers.unsupportedCount +
                            caps.filteredDtypes.unsupportedCount
                          }
                          onOpenSettings={onOpenSettings}
                        />
                      ) : undefined
                    }
                  />

                  <TrainingSamplesCard
                    config={studio.config}
                    setConfig={studio.setConfig}
                    datasetItemCount={selectedDataset?.item_count}
                    effectivePromptsText={studio.effectivePromptsText}
                    customPromptsText={studio.customPromptsText}
                    onPromptsChange={studio.setCustomPromptsText}
                    defaultToolkitPath={studio.presetsData?.ai_toolkit_path}
                    hideUnsupported={caps.effectiveHideUnsupported}
                    effectivePreviewMode={caps.effectivePreviewMode}
                    visiblePreviewModes={caps.filteredPreviewModes.visible}
                    previewModeCapMap={caps.previewModeCapMap}
                    selectedPreviewModeCap={caps.selectedPreviewModeCap}
                    showEnginePath={showEnginePath}
                    headerNotice={
                      studio.config.engine !== "remote" ? (
                        <HardwareFilterNotice
                          variant="inline"
                          hardware={caps.capabilities?.hardware}
                          hideUnsupported={caps.effectiveHideUnsupported}
                          hiddenCount={samplesHiddenCount}
                          unsupportedCount={samplesUnsupportedCount}
                          onOpenSettings={onOpenSettings}
                        />
                      ) : undefined
                    }
                  />
                </TrainingAdvancedSection>
              </div>

              <TrainingLaunchSidebar
                config={studio.config}
                effectiveConfig={caps.effectiveConfig}
                selectedDataset={selectedDataset}
                selectedBaseModel={selectedBaseModel}
                preflight={studio.preflight}
                refreshSignal={studio.engineRefreshNonce + settingsVersion}
                availableVramMb={availableVramMb}
                targetLabel={targetLabel}
                starting={studio.starting}
                canStart={canStart}
                onPreflightChange={studio.setPreflight}
                onOpenSettings={onOpenSettings}
                onPreflightAction={studio.handlePreflightAction}
                onPreviewYaml={() => void studio.handlePreviewYaml(caps.effectiveConfig)}
              />
            </form>
          )}
        </div>
      </ScrollArea>
    </section>
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {isMdUp ? (
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel
            id="training-left-sidebar"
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
          <ResizablePanel id="training-main" minSize="40%" className="min-h-0 overflow-hidden">
            {workspaceMain}
          </ResizablePanel>
        </ResizablePanelGroup>
      ) : (
        workspaceMain
      )}

      {!isMdUp && (
        <Sheet open={mobileSidebarOpen} onOpenChange={setMobileSidebarOpen}>
          <SheetContent side="left" className="w-72 gap-0 p-0" showCloseButton={false}>
            <SheetHeader className="sr-only">
              <SheetTitle>Training Runs</SheetTitle>
            </SheetHeader>
            {leftSidebarContent}
          </SheetContent>
        </Sheet>
      )}

      <TrainingStudioDialogs
        yamlOpen={studio.yamlOpen}
        onYamlOpenChange={studio.setYamlOpen}
        yamlPreview={studio.yamlPreview}
        deleteJobTarget={studio.deleteJobTarget}
        onCloseDeleteDialog={() => studio.setDeleteJobTarget(null)}
        onConfirmDeleteJob={() => void studio.handleConfirmDeleteJob()}
      />
    </div>
  );
}
