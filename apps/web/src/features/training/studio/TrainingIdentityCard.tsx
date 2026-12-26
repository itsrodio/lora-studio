import { Pencil } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { ModalityBadge } from "@/components/ModalityBadge";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ModelSelectItemContent, ModelSelectValue } from "@/features/dataset/ModelOptionRow";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import type {
  BaseModelOption,
  DatasetSummary,
  IndexedModelInfo,
  OptionCapability,
  TrainingConfig,
} from "@/lib/api";
import { CustomModelSourceField } from "./CustomModelSourceField";
import {
  applyBaseModelSelection,
  buildBaseModelChips,
  formatBaseModelDisplayName,
} from "./trainingConfigHelpers";

const BASE_MODEL_GROUP_ORDER: readonly string[] = [
  "flux",
  "flux2",
  "sdxl",
  "sd35",
  "sd15",
  "moss",
  "qwen",
  "zimage",
  "chroma",
  "hidream",
  "wan",
  "ltx",
  "hunyuan",
  "custom",
];

const BASE_MODEL_GROUP_LABELS: Record<string, string> = {
  flux: "FLUX.1 (12–24 GB VRAM)",
  flux2: "FLUX.2 (24+ GB VRAM)",
  sdxl: "SDXL & Community Finetunes (8–12 GB VRAM)",
  sd35: "Stable Diffusion 3.5",
  sd15: "Stable Diffusion 1.5 (6–8 GB VRAM)",
  moss: "MOSS-Image (OpenMOSS DiT)",
  qwen: "Qwen-Image",
  zimage: "Z-Image (Tongyi-MAI)",
  chroma: "Chroma (Apache-2.0 DiT)",
  hidream: "HiDream-I1",
  wan: "Wan 2.1 / 2.2 Video (16 fps)",
  ltx: "LTX-Video (24 fps)",
  hunyuan: "HunyuanVideo (24 fps)",
  custom: "Custom / Local Checkpoint",
};

function formatGroupLabel(group: string): string {
  return (
    BASE_MODEL_GROUP_LABELS[group] ??
    group
      .split(/[-_]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ")
  );
}

interface TrainingIdentityCardProps {
  modality: "image" | "video";
  config: TrainingConfig;
  setConfig: Dispatch<SetStateAction<TrainingConfig>>;
  selectedDataset?: DatasetSummary;
  models: BaseModelOption[];
  visibleModels: Array<BaseModelOption & { value: string }>;
  indexedModels: IndexedModelInfo[];
  effectiveBaseModel: NonNullable<TrainingConfig["base_model"]>;
  selectedBaseModel?: BaseModelOption;
  baseModelCapMap: Map<string, OptionCapability>;
  selectedModelCap?: OptionCapability;
  onSelectBaseModel?: (modelId: NonNullable<TrainingConfig["base_model"]>) => void;
  onEditProject?: () => void;
  onOpenSettings?: (scope: SettingsScope) => void;
}

export function TrainingIdentityCard({
  modality,
  config,
  setConfig,
  selectedDataset,
  models,
  visibleModels,
  indexedModels,
  effectiveBaseModel,
  selectedBaseModel,
  baseModelCapMap,
  selectedModelCap,
  onSelectBaseModel,
  onEditProject,
  onOpenSettings,
}: TrainingIdentityCardProps) {
  const isVideo = modality === "video";
  const trimmedTrigger = selectedDataset?.trigger_word.trim() ?? "";

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-sm">Run Identity &amp; Model</CardTitle>
              <ModalityBadge modality={modality} />
            </div>
            {selectedDataset &&
              (trimmedTrigger ? (
                <Badge
                  variant="outline"
                  render={
                    onEditProject ? <button type="button" onClick={onEditProject} /> : undefined
                  }
                  className={
                    onEditProject
                      ? "h-5 max-w-52 cursor-pointer gap-1 truncate px-1.5 text-[10px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                      : "h-5 max-w-52 gap-1 truncate px-1.5 text-[10px] font-medium text-muted-foreground"
                  }
                  title={
                    onEditProject
                      ? `Project trigger word: ${trimmedTrigger} (click to edit)`
                      : `Project trigger word: ${trimmedTrigger}`
                  }
                >
                  <span className="truncate">trigger: {trimmedTrigger}</span>
                  {onEditProject && (
                    <Pencil className="size-2.5 shrink-0 opacity-70" aria-hidden="true" />
                  )}
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  render={
                    onEditProject ? <button type="button" onClick={onEditProject} /> : undefined
                  }
                  className={
                    onEditProject
                      ? "h-5 cursor-pointer gap-1 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] font-medium text-amber-700 hover:bg-amber-500/20 dark:text-amber-300"
                      : "h-5 gap-1 border-amber-500/40 bg-amber-500/10 px-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-300"
                  }
                  title="Set project trigger word"
                >
                  <span>Set trigger word</span>
                  {onEditProject && (
                    <Pencil className="size-2.5 shrink-0 opacity-75" aria-hidden="true" />
                  )}
                </Badge>
              ))}
          </div>
          <CardDescription className="text-xs">
            {isVideo
              ? "Name this training run and choose the target Video LoRA foundation model."
              : "Name this training run and choose the target base architecture."}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid items-start gap-4 sm:grid-cols-2">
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
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor="train-base-model" className="text-xs">
                Base Model
              </FieldLabel>
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={() => onOpenSettings("models")}
                  className="cursor-pointer text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline"
                >
                  Catalog
                </button>
              )}
            </div>
            <Select
              value={effectiveBaseModel}
              onValueChange={(value) => {
                if (!value) return;
                const modelId = value as NonNullable<TrainingConfig["base_model"]>;
                if (onSelectBaseModel) {
                  onSelectBaseModel(modelId);
                  return;
                }
                const nextModel = models.find((m) => m.id === modelId);
                setConfig((c) => applyBaseModelSelection(c, nextModel, modelId, modality));
              }}
            >
              <SelectTrigger id="train-base-model" className="w-full">
                <SelectValue>
                  {selectedBaseModel ? (
                    <ModelSelectValue
                      name={formatBaseModelDisplayName(selectedBaseModel)}
                      chips={buildBaseModelChips(selectedBaseModel, selectedModelCap)}
                    />
                  ) : (
                    effectiveBaseModel
                  )}
                </SelectValue>
              </SelectTrigger>
              <SelectContent
                align="start"
                className="w-auto min-w-(--anchor-width) max-w-[min(34rem,calc(100vw-2rem))]"
              >
                {(() => {
                  const seen = new Set(visibleModels.map((m) => m.group ?? "sdxl"));
                  const knownNonCustom = BASE_MODEL_GROUP_ORDER.filter(
                    (g) => g !== "custom" && seen.has(g),
                  );
                  const extraGroups = [...seen]
                    .filter((g) => !BASE_MODEL_GROUP_ORDER.includes(g))
                    .sort();
                  const orderedGroups = [
                    ...knownNonCustom,
                    ...extraGroups,
                    ...(seen.has("custom") ? ["custom"] : []),
                  ];
                  return orderedGroups.map((group) => {
                    const groupItems = visibleModels.filter((m) => (m.group ?? "sdxl") === group);
                    if (groupItems.length === 0) return null;
                    return (
                      <SelectGroup key={group}>
                        <SelectLabel>{formatGroupLabel(group)}</SelectLabel>
                        {groupItems.map((m) => (
                          <SelectItem key={m.id} value={m.id}>
                            <ModelSelectItemContent
                              name={formatBaseModelDisplayName(m)}
                              chips={buildBaseModelChips(m, baseModelCapMap.get(m.id), {
                                includeSize: true,
                              })}
                            />
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    );
                  });
                })()}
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
        </div>

        <CustomModelSourceField
          modality={modality}
          config={config}
          setConfig={setConfig}
          selectedBaseModel={selectedBaseModel}
          indexedModels={indexedModels}
          onOpenSettings={onOpenSettings}
        />
      </CardContent>
    </Card>
  );
}
