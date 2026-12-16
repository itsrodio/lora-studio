import { AlertTriangle, FileCode2, Flame, PanelLeft, Play, Plus, Trash2 } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { HardwareFilterNotice } from "@/components/HardwareFilterNotice";
import { QualitySpeedControl } from "@/components/QualitySpeedControl";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@/components/ui/item";
import { Kbd } from "@/components/ui/kbd";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import { TrainingEngineCard } from "@/features/training/TrainingEngineCard";
import { TrainingMonitor } from "@/features/training/TrainingMonitor";
import { TrainingPreflightCard } from "@/features/training/TrainingPreflightCard";
import { YamlCodeBlock } from "@/features/training/YamlCodeBlock";
import { useMediaQuery } from "@/hooks/use-mobile";
import type { TrainingConfig } from "@/lib/api";
import { formatGb } from "@/lib/format";
import type { StudioRoute } from "@/lib/router";
import { useSyncedResizablePanel } from "@/lib/workspace-layout";
import {
  DTYPE_OPTIONS,
  OPTIMIZER_OPTIONS,
  recommendStepsForDataset,
  statusDotClass,
  STEP_PRESETS,
} from "./studio/trainingConfigHelpers";
import { useTrainingCapabilities } from "./studio/useTrainingCapabilities";
import { useTrainingStudioState } from "./studio/useTrainingStudioState";

interface TrainingStudioProps {
  initialDatasetId?: string | null;
  routeJobId: string | null;
  isActiveTab: boolean;
  onNavigateRoute: (route: StudioRoute, options?: { replace?: boolean }) => void;
  onOpenSettings?: (scope: SettingsScope) => void;
  settingsVersion?: number;
}

export function TrainingStudio({
  initialDatasetId,
  routeJobId,
  isActiveTab,
  onNavigateRoute,
  onOpenSettings,
  settingsVersion = 0,
}: TrainingStudioProps) {
  const isMdUp = useMediaQuery("(min-width: 768px)", true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const appliedSmartDefaultRef = useRef(false);

  const leftPanel = useSyncedResizablePanel({
    side: "left",
    isActive: isActiveTab,
    enabled: isMdUp,
  });

  const onCloseMobileSidebar = useCallback(() => setMobileSidebarOpen(false), []);

  const {
    datasets,
    presetsData,
    jobs,
    selectedJobId,
    mode,
    config,
    setConfig,
    customPromptsText,
    setCustomPromptsText,
    effectivePromptsText,
    activePresetId,
    setActivePresetId,
    yamlPreview,
    yamlOpen,
    setYamlOpen,
    deleteJobTarget,
    setDeleteJobTarget,
    starting,
    error,
    preflight,
    setPreflight,
    engineRefreshNonce,
    handleEngineHealthChanged,
    handleJobUpdated,
    applyPreset,
    openConfigureMode,
    openMonitorJob,
    handleEditJobConfig,
    handleApplyQuickFix,
    handlePreflightAction,
    handlePreviewYaml,
    handleStartTraining,
    handleConfirmDeleteJob,
  } = useTrainingStudioState({
    initialDatasetId,
    routeJobId,
    onNavigateRoute,
    appliedSmartDefaultRef,
    onCloseMobileSidebar,
  });

  const {
    capabilities,
    hideUnsupported,
    qualityTier,
    activeTrainingProfile,
    handleQualityTierChange,
    baseModelCapMap,
    presetCapMap,
    dtypeCapMap,
    optimizerCapMap,
    filteredModels,
    filteredPresets,
    filteredDtypes,
    filteredOptimizers,
    effectiveBaseModel,
    effectiveDtype,
    effectiveOptimizer,
    effectiveConfig,
    selectedModelCap,
    selectedDtypeCap,
    selectedOptimizerCap,
    totalHiddenCount,
    totalUnsupportedCount,
  } = useTrainingCapabilities({
    isActiveTab,
    presetsData,
    config,
    setConfig,
    setActivePresetId,
    appliedSmartDefaultRef,
  });

  const selectedJob = jobs.find((j) => j.id === selectedJobId) ?? null;
  const selectedDataset = datasets.find((d) => d.id === config.dataset_id);
  const selectedBaseModel = (presetsData?.models ?? []).find((m) => m.id === effectiveBaseModel);
  const recommendedSteps = recommendStepsForDataset(
    selectedDataset?.item_count,
    selectedBaseModel?.default_steps ?? 1000,
  );
  const isMonitorMode = mode === "monitor" && Boolean(selectedJob);

  const leftSidebarContent = (
    <div className="flex h-full min-h-0 flex-col bg-card/40">
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="truncate text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Training Runs
          </h2>
          <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] tabular-nums">
            {jobs.length}
          </Badge>
        </div>
        <Button type="button" size="xs" onClick={openConfigureMode}>
          <Plus className="size-3.5" />
          New Run
        </Button>
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="p-2">
          {jobs.length === 0 ? (
            <Empty className="border border-dashed border-border/70 p-4">
              <EmptyHeader>
                <EmptyDescription className="text-xs">
                  No LoRA training runs yet. Configure your first photo LoRA on the right.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ItemGroup className="gap-1">
              {jobs.map((job) => {
                const active = isMonitorMode && selectedJobId === job.id;
                return (
                  <Item
                    key={job.id}
                    size="xs"
                    className={`group flex-nowrap items-start transition ${
                      active
                        ? "border-primary/40 bg-accent text-accent-foreground"
                        : "hover:bg-muted/60"
                    }`}
                  >
                    <ItemContent className="min-w-0">
                      <button
                        type="button"
                        onClick={() => openMonitorJob(job.id)}
                        className="w-full cursor-pointer text-left outline-none focus-visible:underline"
                      >
                        <ItemTitle className="w-full truncate text-xs font-medium">
                          {job.name}
                        </ItemTitle>
                        <ItemDescription className="mt-0.5 flex items-center gap-1.5 text-[11px] tabular-nums">
                          <span
                            className={`inline-block size-1.5 shrink-0 rounded-full ${statusDotClass(job.status)}`}
                          />
                          {job.status === "running" &&
                          job.current_step === 0 &&
                          job.phase === "downloading" ? (
                            <>
                              <span>Downloading</span>
                              {job.phase_progress !== null && job.phase_progress !== undefined && (
                                <>
                                  <span>·</span>
                                  <span>{job.phase_progress}%</span>
                                </>
                              )}
                            </>
                          ) : (
                            <>
                              <span className="capitalize">{job.status}</span>
                              <span>·</span>
                              <span>
                                {job.current_step}/{job.total_steps}
                              </span>
                            </>
                          )}
                        </ItemDescription>
                      </button>
                    </ItemContent>
                    {job.status !== "running" && (
                      <ItemActions>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={`Delete run ${job.name}`}
                          onClick={() => setDeleteJobTarget(job)}
                          className="text-muted-foreground opacity-0 hover:bg-destructive/15 hover:text-destructive group-hover:opacity-100 focus-visible:opacity-100"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </ItemActions>
                    )}
                  </Item>
                );
              })}
            </ItemGroup>
          )}
        </div>
      </ScrollArea>
    </div>
  );

  const workspaceMain = (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      {/* Unified Studio Workspace Toolbar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-background/80 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant={(isMdUp ? leftPanel.isOpen : mobileSidebarOpen) ? "secondary" : "ghost"}
                  aria-label="Toggle training runs sidebar"
                  onClick={() => {
                    if (isMdUp) leftPanel.toggle();
                    else setMobileSidebarOpen((v) => !v);
                  }}
                />
              }
            >
              <PanelLeft className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent className="flex items-center gap-2">
              <span>{leftPanel.isOpen ? "Hide sidebar" : "Show sidebar"}</span>
              <Kbd>Ctrl+B</Kbd>
            </TooltipContent>
          </Tooltip>

          <Flame className="size-4 shrink-0 text-amber-500" />
          <h1 className="truncate text-sm font-semibold tracking-tight">
            {isMonitorMode && selectedJob ? selectedJob.name : "New Photo LoRA Run"}
          </h1>

          {isMonitorMode && selectedJob ? (
            <Badge
              variant={selectedJob.status === "failed" ? "destructive" : "secondary"}
              className={
                selectedJob.status === "running"
                  ? "bg-sky-500/15 text-[10px] uppercase text-sky-600 dark:text-sky-400"
                  : selectedJob.status === "completed"
                    ? "bg-emerald-500/15 text-[10px] uppercase text-emerald-600 dark:text-emerald-400"
                    : "text-[10px] uppercase"
              }
            >
              {selectedJob.status}
            </Badge>
          ) : (
            presetsData?.detected_gpu && (
              <Badge variant="outline" className="hidden text-[11px] sm:inline-flex">
                {presetsData.detected_gpu} · {formatGb(presetsData.detected_vram_mb, 1)}
              </Badge>
            )
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isMonitorMode ? (
            <Button type="button" size="sm" variant="outline" onClick={openConfigureMode}>
              <Plus className="size-3.5" />
              <span className="hidden sm:inline">Configure New Run</span>
              <span className="sm:hidden">New</span>
            </Button>
          ) : (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handlePreviewYaml(effectiveConfig)}
              >
                <FileCode2 className="size-3.5" />
                <span className="hidden sm:inline">Preview YAML</span>
                <span className="sm:hidden">YAML</span>
              </Button>
              <Button
                type="submit"
                form="training-config-form"
                size="sm"
                disabled={starting || (preflight !== null && !preflight.can_start)}
              >
                {starting ? <Spinner className="size-3.5" /> : <Play className="size-3.5" />}
                {starting ? "Launching..." : "Start Training"}
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Main Scrollable Viewport */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto max-w-5xl p-4 sm:p-6">
          {isMonitorMode && selectedJob ? (
            <TrainingMonitor
              key={selectedJob.id}
              job={selectedJob}
              onJobUpdated={handleJobUpdated}
              onEditConfig={handleEditJobConfig}
              onApplyQuickFix={handleApplyQuickFix}
              onOpenSettings={onOpenSettings}
              onRequestDelete={setDeleteJobTarget}
            />
          ) : (
            <form
              id="training-config-form"
              onSubmit={(e) => void handleStartTraining(e, effectiveConfig)}
              className="space-y-5"
            >
              {error && (
                <Alert variant="destructive">
                  <AlertDescription className="text-xs">{error}</AlertDescription>
                </Alert>
              )}

              {/* Engine readiness & one-click installer */}
              <TrainingEngineCard
                initialHealth={presetsData?.engine_health ?? null}
                customPath={config.ai_toolkit_path ?? undefined}
                onHealthChanged={handleEngineHealthChanged}
              />

              {/* Smart hardware capability filter bar */}
              <HardwareFilterNotice
                hardware={capabilities?.hardware}
                hideUnsupported={hideUnsupported}
                hiddenCount={totalHiddenCount}
                unsupportedCount={totalUnsupportedCount}
                onOpenSettings={onOpenSettings}
              />

              {/* Smart Speed/Quality rig optimizer OR full VRAM Hardware Presets in Advanced Mode */}
              {hideUnsupported && activeTrainingProfile ? (
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-sm">Rig-Optimized Profile</CardTitle>
                    <CardDescription className="text-xs">
                      Automatically tuned to squeeze maximum quality out of{" "}
                      {presetsData?.detected_gpu
                        ? `${presetsData.detected_gpu} (${formatGb(presetsData.detected_vram_mb, 1)})`
                        : "your system"}
                      . Slide between Speed and Max Quality to adjust model, rank, and resolution.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <QualitySpeedControl
                      value={qualityTier}
                      onChange={handleQualityTierChange}
                      description={activeTrainingProfile.description}
                      hardware={capabilities?.hardware}
                    />
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <Badge variant="secondary" className="h-5 px-2 text-[10px]">
                        {selectedBaseModel?.name ?? effectiveBaseModel}
                      </Badge>
                      <Badge variant="outline" className="h-5 px-2 text-[10px] tabular-nums">
                        Rank {config.lora_rank}/{config.lora_alpha}
                      </Badge>
                      <Badge variant="outline" className="h-5 px-2 text-[10px] tabular-nums">
                        {(config.resolution ?? []).join(" / ")}px
                      </Badge>
                      <Badge variant="outline" className="h-5 px-2 text-[10px]">
                        {effectiveDtype} · {effectiveOptimizer}
                      </Badge>
                    </div>
                  </CardContent>
                </Card>
              ) : (
                presetsData && (
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-sm">VRAM Hardware Presets</CardTitle>
                      <CardDescription className="text-xs">
                        Choose a hardware profile to auto-tune precision, quantization, and
                        offloading for{" "}
                        {presetsData.detected_gpu
                          ? `${presetsData.detected_gpu} (${formatGb(presetsData.detected_vram_mb, 1)})`
                          : "CPU mode"}
                        .
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <div
                        className={`grid gap-2.5 sm:grid-cols-2 ${
                          filteredPresets.visible.length >= 4
                            ? "lg:grid-cols-4"
                            : filteredPresets.visible.length === 3
                              ? "lg:grid-cols-3"
                              : "lg:grid-cols-2"
                        }`}
                      >
                        {filteredPresets.visible.map((preset) => {
                          const active = activePresetId === preset.id;
                          const cap = presetCapMap.get(preset.id);
                          const isUnsupported = cap?.support === "unsupported";
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              aria-pressed={active}
                              title={cap?.reason ?? undefined}
                              onClick={() => applyPreset(preset)}
                              className={`flex cursor-pointer flex-col gap-1.5 rounded-lg border p-3 text-left transition outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                active
                                  ? "border-primary bg-primary/10 ring-1 ring-primary"
                                  : isUnsupported
                                    ? "border-destructive/30 bg-destructive/5 opacity-80 hover:border-destructive/50"
                                    : "border-border bg-muted/20 hover:border-foreground/25 hover:bg-muted/40"
                              }`}
                            >
                              <div className="flex w-full items-center justify-between gap-1">
                                <span className="text-xs font-semibold">{preset.label}</span>
                                {isUnsupported ? (
                                  <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
                                    Unsupported
                                  </Badge>
                                ) : (
                                  preset.recommended && (
                                    <Badge
                                      variant="outline"
                                      className="h-4 border-emerald-500/30 bg-emerald-500/15 px-1.5 text-[10px] text-emerald-600 dark:text-emerald-400"
                                    >
                                      Auto
                                    </Badge>
                                  )
                                )}
                              </div>
                              <p className="text-[11px] leading-snug text-muted-foreground">
                                {isUnsupported && cap?.reason ? cap.reason : preset.description}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </CardContent>
                  </Card>
                )
              )}

              {/* Run Identity & Dataset */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Run Identity &amp; Source</CardTitle>
                  <CardDescription className="text-xs">
                    Select the curated photo dataset and target base architecture.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="train-name" className="text-xs">
                        Run Name
                      </FieldLabel>
                      <Input
                        id="train-name"
                        type="text"
                        required
                        value={config.name}
                        onChange={(e) => setConfig((c) => ({ ...c, name: e.target.value }))}
                      />
                    </Field>

                    <Field>
                      <FieldLabel htmlFor="train-dataset" className="text-xs">
                        Source Dataset
                      </FieldLabel>
                      <Select
                        value={config.dataset_id}
                        onValueChange={(value) => {
                          if (!value) return;
                          const ds = datasets.find((d) => d.id === value);
                          setConfig((c) => ({
                            ...c,
                            dataset_id: value,
                            trigger_word: ds?.trigger_word ?? "",
                          }));
                        }}
                      >
                        <SelectTrigger id="train-dataset" className="w-full">
                          <SelectValue placeholder="Select dataset...">
                            {selectedDataset
                              ? `${selectedDataset.name} (${selectedDataset.item_count} images)`
                              : "Select dataset..."}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {datasets.map((ds) => (
                            <SelectItem key={ds.id} value={ds.id}>
                              {ds.name} ({ds.item_count} images)
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>

                    <Field>
                      <FieldLabel htmlFor="train-base-model" className="text-xs">
                        Base Model
                      </FieldLabel>
                      <Select
                        value={effectiveBaseModel}
                        onValueChange={(value) => {
                          if (!value) return;
                          const modelId = value as TrainingConfig["base_model"];
                          const nextModel = (presetsData?.models ?? []).find(
                            (m) => m.id === modelId,
                          );
                          setConfig((c) => ({
                            ...c,
                            base_model: modelId,
                            steps: nextModel?.default_steps ?? c.steps,
                            learning_rate: nextModel?.default_lr ?? c.learning_rate,
                          }));
                        }}
                      >
                        <SelectTrigger id="train-base-model" className="w-full">
                          <SelectValue>
                            {selectedBaseModel
                              ? `${selectedBaseModel.name} (min ${selectedBaseModel.min_vram_gb} GB${selectedBaseModel.approx_size_gb ? ` · ~${selectedBaseModel.approx_size_gb} GB` : ""}${selectedBaseModel.gated ? " · Gated" : ""})`
                              : effectiveBaseModel}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {filteredModels.visible.map((m) => {
                            const cap = baseModelCapMap.get(m.id);
                            const tag =
                              cap?.support === "unsupported"
                                ? " · Unsupported"
                                : cap?.support === "warning"
                                  ? " · Tight fit"
                                  : "";
                            return (
                              <SelectItem key={m.id} value={m.id}>
                                {m.name} (min {m.min_vram_gb} GB
                                {m.approx_size_gb ? ` · ~${m.approx_size_gb} GB` : ""}
                                {m.gated ? " · Gated" : ""}){tag}
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                      {selectedModelCap?.reason && (
                        <p
                          className={`text-[11px] leading-snug ${
                            selectedModelCap.support === "unsupported"
                              ? "text-destructive"
                              : "text-amber-600 dark:text-amber-400"
                          }`}
                        >
                          {selectedModelCap.reason}
                        </p>
                      )}
                    </Field>

                    <Field>
                      <FieldLabel htmlFor="train-trigger" className="text-xs">
                        Trigger Word
                      </FieldLabel>
                      <Input
                        id="train-trigger"
                        type="text"
                        value={config.trigger_word ?? ""}
                        onChange={(e) => setConfig((c) => ({ ...c, trigger_word: e.target.value }))}
                        placeholder="e.g. ohwx person"
                      />
                    </Field>
                  </div>
                </CardContent>
              </Card>

              {/* Pre-flight readiness & model weight cache status */}
              <TrainingPreflightCard
                config={effectiveConfig}
                refreshSignal={engineRefreshNonce + settingsVersion}
                onPreflightChange={setPreflight}
                onOpenSettings={onOpenSettings}
                onAction={handlePreflightAction}
              />

              {/* Hyperparameters & Memory Optimization */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Hyperparameters &amp; Memory</CardTitle>
                  <CardDescription className="text-xs">
                    Configure LoRA network capacity, learning schedule, and VRAM optimizations.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <FieldGroup className="gap-5">
                    <div className="grid gap-4 sm:grid-cols-3">
                      <Field>
                        <FieldLabel htmlFor="train-rank" className="text-xs">
                          LoRA Rank (linear)
                        </FieldLabel>
                        <Input
                          id="train-rank"
                          type="number"
                          min={4}
                          max={128}
                          step={4}
                          value={config.lora_rank ?? 16}
                          onChange={(e) =>
                            setConfig((c) => ({ ...c, lora_rank: Number(e.target.value) }))
                          }
                        />
                      </Field>

                      <Field>
                        <FieldLabel htmlFor="train-alpha" className="text-xs">
                          LoRA Alpha
                        </FieldLabel>
                        <Input
                          id="train-alpha"
                          type="number"
                          min={4}
                          max={128}
                          step={4}
                          value={config.lora_alpha ?? 16}
                          onChange={(e) =>
                            setConfig((c) => ({ ...c, lora_alpha: Number(e.target.value) }))
                          }
                        />
                      </Field>

                      <Field>
                        <div className="flex items-center justify-between gap-2">
                          <FieldLabel htmlFor="train-steps" className="text-xs">
                            Total Steps
                          </FieldLabel>
                          <button
                            type="button"
                            onClick={() => setConfig((c) => ({ ...c, steps: recommendedSteps }))}
                            className="cursor-pointer text-[11px] font-medium text-primary hover:underline"
                          >
                            Auto ({recommendedSteps})
                          </button>
                        </div>
                        <Input
                          id="train-steps"
                          type="number"
                          min={10}
                          max={50000}
                          step={1}
                          value={config.steps ?? 1000}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            setConfig((c) => ({
                              ...c,
                              steps: Number.isFinite(val) ? Math.trunc(val) : c.steps,
                            }));
                          }}
                        />
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {STEP_PRESETS.map((preset) => {
                            const active = config.steps === preset;
                            return (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => setConfig((c) => ({ ...c, steps: preset }))}
                                className={`cursor-pointer rounded border px-1.5 py-0.5 text-[10px] font-medium tabular-nums transition ${
                                  active
                                    ? "border-primary bg-primary/15 text-primary"
                                    : "border-border bg-muted/40 text-muted-foreground hover:border-foreground/30 hover:text-foreground"
                                }`}
                              >
                                {preset}
                              </button>
                            );
                          })}
                        </div>
                      </Field>

                      <Field>
                        <FieldLabel htmlFor="train-lr" className="text-xs">
                          Learning Rate
                        </FieldLabel>
                        <Input
                          id="train-lr"
                          type="number"
                          min={0.0000001}
                          max={1}
                          step="any"
                          value={config.learning_rate ?? 0.0001}
                          onChange={(e) =>
                            setConfig((c) => ({ ...c, learning_rate: Number(e.target.value) }))
                          }
                        />
                      </Field>

                      <Field>
                        <FieldLabel htmlFor="train-optimizer" className="text-xs">
                          Optimizer
                        </FieldLabel>
                        <Select
                          value={effectiveOptimizer}
                          onValueChange={(value) => {
                            if (!value) return;
                            setConfig((c) => ({
                              ...c,
                              optimizer: value as TrainingConfig["optimizer"],
                            }));
                          }}
                          disabled={hideUnsupported && filteredOptimizers.visible.length <= 1}
                        >
                          <SelectTrigger id="train-optimizer" className="w-full">
                            <SelectValue>
                              {OPTIMIZER_OPTIONS.find((o) => o.value === effectiveOptimizer)
                                ?.label ?? effectiveOptimizer}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {filteredOptimizers.visible.map((opt) => {
                              const cap = optimizerCapMap.get(opt.value);
                              const tag =
                                cap?.support === "unsupported"
                                  ? " · Unsupported"
                                  : cap?.support === "warning"
                                    ? " · Higher VRAM"
                                    : "";
                              return (
                                <SelectItem key={opt.value} value={opt.value}>
                                  {opt.label}
                                  {tag}
                                </SelectItem>
                              );
                            })}
                          </SelectContent>
                        </Select>
                        {selectedOptimizerCap?.reason && (
                          <p
                            className={`text-[11px] leading-snug ${
                              selectedOptimizerCap.support === "unsupported"
                                ? "text-destructive"
                                : "text-amber-600 dark:text-amber-400"
                            }`}
                          >
                            {selectedOptimizerCap.reason}
                          </p>
                        )}
                      </Field>

                      <Field>
                        <FieldLabel htmlFor="train-dtype" className="text-xs">
                          Precision
                        </FieldLabel>
                        <Select
                          value={effectiveDtype}
                          onValueChange={(value) => {
                            if (!value) return;
                            setConfig((c) => ({
                              ...c,
                              dtype: value as TrainingConfig["dtype"],
                            }));
                          }}
                          disabled={hideUnsupported && filteredDtypes.visible.length <= 1}
                        >
                          <SelectTrigger id="train-dtype" className="w-full">
                            <SelectValue>
                              {DTYPE_OPTIONS.find((o) => o.value === effectiveDtype)?.label ??
                                effectiveDtype}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {filteredDtypes.visible.map((opt) => {
                              const cap = dtypeCapMap.get(opt.value);
                              const tag = cap?.support === "unsupported" ? " · Unsupported" : "";
                              return (
                                <SelectItem key={opt.value} value={opt.value}>
                                  {opt.label}
                                  {tag}
                                </SelectItem>
                              );
                            })}
                          </SelectContent>
                        </Select>
                        {selectedDtypeCap?.reason && (
                          <p
                            className={`text-[11px] leading-snug ${
                              selectedDtypeCap.support === "unsupported"
                                ? "text-destructive"
                                : "text-amber-600 dark:text-amber-400"
                            }`}
                          >
                            {selectedDtypeCap.reason}
                          </p>
                        )}
                      </Field>
                    </div>

                    <FieldSeparator />

                    <div className="grid gap-3.5 sm:grid-cols-2">
                      <Field orientation="horizontal" className="justify-between gap-3">
                        <FieldContent>
                          <FieldLabel htmlFor="opt-quantize" className="text-xs font-medium">
                            Quantize base model
                          </FieldLabel>
                          <FieldDescription className="text-xs">
                            4-bit / 8-bit quantization for lower VRAM footprint.
                          </FieldDescription>
                        </FieldContent>
                        <Switch
                          id="opt-quantize"
                          size="sm"
                          checked={Boolean(config.quantize)}
                          onCheckedChange={(checked) =>
                            setConfig((c) => ({ ...c, quantize: checked }))
                          }
                        />
                      </Field>

                      <Field orientation="horizontal" className="justify-between gap-3">
                        <FieldContent>
                          <FieldLabel htmlFor="opt-low-vram" className="text-xs font-medium">
                            Low-VRAM offloading
                          </FieldLabel>
                          <FieldDescription className="text-xs">
                            Offload inactive layers to system RAM during training.
                          </FieldDescription>
                        </FieldContent>
                        <Switch
                          id="opt-low-vram"
                          size="sm"
                          checked={Boolean(config.low_vram)}
                          onCheckedChange={(checked) =>
                            setConfig((c) => ({ ...c, low_vram: checked }))
                          }
                        />
                      </Field>

                      <Field orientation="horizontal" className="justify-between gap-3">
                        <FieldContent>
                          <FieldLabel htmlFor="opt-grad-ckpt" className="text-xs font-medium">
                            Gradient checkpointing
                          </FieldLabel>
                          <FieldDescription className="text-xs">
                            Trades small compute overhead for substantial VRAM savings.
                          </FieldDescription>
                        </FieldContent>
                        <Switch
                          id="opt-grad-ckpt"
                          size="sm"
                          checked={Boolean(config.gradient_checkpointing)}
                          onCheckedChange={(checked) =>
                            setConfig((c) => ({ ...c, gradient_checkpointing: checked }))
                          }
                        />
                      </Field>

                      <Field orientation="horizontal" className="justify-between gap-3">
                        <FieldContent>
                          <FieldLabel htmlFor="opt-dry-run" className="text-xs font-medium">
                            Dry-Run Verification
                          </FieldLabel>
                          <FieldDescription className="text-xs">
                            Test crop export, YAML generation, and telemetry without GPU training.
                          </FieldDescription>
                        </FieldContent>
                        <Switch
                          id="opt-dry-run"
                          size="sm"
                          checked={Boolean(config.dry_run)}
                          onCheckedChange={(checked) =>
                            setConfig((c) => ({ ...c, dry_run: checked }))
                          }
                        />
                      </Field>
                    </div>
                  </FieldGroup>
                </CardContent>
              </Card>

              {/* Sample Prompts & Engine Path */}
              <Card>
                <CardHeader>
                  <CardTitle className="text-sm">Validation Samples &amp; Engine</CardTitle>
                  <CardDescription className="text-xs">
                    Preview prompts rendered periodically to spot overfitting early.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <FieldGroup className="gap-4">
                    <Field>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <FieldLabel htmlFor="train-prompts" className="text-xs">
                          Validation Sample Prompts (one per line)
                        </FieldLabel>
                        <div className="flex items-center gap-2">
                          {config.trigger_word?.trim() && (
                            <Badge variant="secondary" className="h-5 px-1.5 font-mono text-[10px]">
                              trigger: {config.trigger_word.trim()}
                            </Badge>
                          )}
                          {customPromptsText !== null && (
                            <button
                              type="button"
                              onClick={() => setCustomPromptsText(null)}
                              className="cursor-pointer text-[11px] font-medium text-primary hover:underline"
                            >
                              Reset defaults
                            </button>
                          )}
                        </div>
                      </div>
                      <Textarea
                        id="train-prompts"
                        rows={3}
                        value={effectivePromptsText}
                        onChange={(e) => setCustomPromptsText(e.target.value)}
                        className="text-xs"
                      />
                      {config.trigger_word?.trim() ? (
                        <FieldDescription className="text-[11px]">
                          Trigger word <code>{config.trigger_word.trim()}</code> is synced from the
                          dataset and automatically prepended to any prompt line that omits it.
                        </FieldDescription>
                      ) : (
                        <FieldDescription className="text-[11px]">
                          Set a Trigger Word above (or in your dataset) to include it in validation
                          samples automatically.
                        </FieldDescription>
                      )}
                    </Field>

                    <Field>
                      <FieldLabel htmlFor="train-toolkit-path" className="text-xs">
                        Custom ostris/ai-toolkit Path (optional)
                      </FieldLabel>
                      <Input
                        id="train-toolkit-path"
                        type="text"
                        value={config.ai_toolkit_path ?? ""}
                        onChange={(e) =>
                          setConfig((c) => ({ ...c, ai_toolkit_path: e.target.value || undefined }))
                        }
                        placeholder={presetsData?.ai_toolkit_path ?? "C:\\ml\\ai-toolkit"}
                        className="font-mono text-xs"
                      />
                    </Field>
                  </FieldGroup>
                </CardContent>
              </Card>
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

      {/* Mobile Left Sidebar Sheet (<md) */}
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

      {/* YAML Preview Modal */}
      <Dialog open={yamlOpen} onOpenChange={setYamlOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>ostris/ai-toolkit YAML Preview</DialogTitle>
            <DialogDescription>
              Auto-generated from your Pydantic training configuration.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {(yamlPreview?.warnings ?? []).length > 0 && (
              <Alert className="border-amber-500/30 bg-amber-500/10">
                <AlertTriangle className="text-amber-500 dark:text-amber-400" />
                <AlertDescription className="space-y-1 text-xs text-amber-600 dark:text-amber-300">
                  {(yamlPreview?.warnings ?? []).map((w) => (
                    <div key={w}>• {w}</div>
                  ))}
                </AlertDescription>
              </Alert>
            )}
            <YamlCodeBlock value={yamlPreview?.yaml_content ?? ""} className="max-h-[60vh]" />
          </div>
        </DialogContent>
      </Dialog>

      {/* Confirm Delete Run */}
      <AlertDialog
        open={Boolean(deleteJobTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteJobTarget(null);
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete training run?</AlertDialogTitle>
            <AlertDialogDescription>
              This will remove &ldquo;{deleteJobTarget?.name}&rdquo; and its run history from LoRA
              Studio.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="sm">Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              onClick={() => void handleConfirmDeleteJob()}
            >
              Delete Run
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
