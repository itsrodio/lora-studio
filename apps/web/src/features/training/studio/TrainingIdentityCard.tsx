import { Film, Image as ImageIcon } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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

type BaseModelGroupKey = NonNullable<BaseModelOption["group"]>;

const BASE_MODEL_GROUP_ORDER: readonly BaseModelGroupKey[] = [
  "flux",
  "sdxl",
  "sd35",
  "sd15",
  "wan",
  "ltx",
  "hunyuan",
  "custom",
];

const BASE_MODEL_GROUP_LABELS: Record<BaseModelGroupKey, string> = {
  flux: "FLUX.1 (12–24 GB VRAM)",
  sdxl: "SDXL & Community Finetunes (8–12 GB VRAM)",
  sd35: "Stable Diffusion 3.5",
  sd15: "Stable Diffusion 1.5 (6–8 GB VRAM)",
  wan: "Wan 2.1 Video (16 fps)",
  ltx: "LTX-Video (24 fps)",
  hunyuan: "HunyuanVideo (24 fps)",
  custom: "Custom / Local Checkpoint",
};

interface TrainingIdentityCardProps {
  modality: "image" | "video";
  onModalityChange?: (modality: "image" | "video") => void;
  config: TrainingConfig;
  setConfig: Dispatch<SetStateAction<TrainingConfig>>;
  datasets: DatasetSummary[];
  selectedDataset?: DatasetSummary;
  models: BaseModelOption[];
  visibleModels: Array<BaseModelOption & { value: string }>;
  indexedModels: IndexedModelInfo[];
  effectiveBaseModel: NonNullable<TrainingConfig["base_model"]>;
  selectedBaseModel?: BaseModelOption;
  baseModelCapMap: Map<string, OptionCapability>;
  selectedModelCap?: OptionCapability;
  onOpenSettings?: (scope: SettingsScope) => void;
}

export function TrainingIdentityCard({
  modality,
  onModalityChange,
  config,
  setConfig,
  datasets,
  selectedDataset,
  models,
  visibleModels,
  indexedModels,
  effectiveBaseModel,
  selectedBaseModel,
  baseModelCapMap,
  selectedModelCap,
  onOpenSettings,
}: TrainingIdentityCardProps) {
  const isVideo = modality === "video";
  const hasImageDatasets = datasets.some((d) => d.modality !== "video");
  const hasVideoDatasets = datasets.some((d) => d.modality === "video");
  const modalityDatasets = datasets.filter((d) => (d.modality ?? "image") === modality);
  const selectableDatasets = modalityDatasets.length > 0 ? modalityDatasets : datasets;

  return (
    <Card>
      <CardHeader className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-sm">Run Identity &amp; Source</CardTitle>
            <CardDescription className="text-xs">
              {isVideo
                ? "Select the video clip project and target Video LoRA foundation model."
                : "Select the curated photo dataset and target base architecture."}
            </CardDescription>
          </div>
          <div
            role="group"
            aria-label="Training modality"
            className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5"
          >
            <Button
              type="button"
              size="xs"
              variant={!isVideo ? "secondary" : "ghost"}
              aria-pressed={!isVideo}
              disabled={!hasImageDatasets && isVideo}
              className="h-7 gap-1.5 px-2.5 text-xs"
              onClick={() => onModalityChange?.("image")}
            >
              <ImageIcon className="size-3.5" aria-hidden="true" />
              Image (SDXL / Flux)
            </Button>
            <Button
              type="button"
              size="xs"
              variant={isVideo ? "secondary" : "ghost"}
              aria-pressed={isVideo}
              disabled={!hasVideoDatasets && !isVideo}
              className="h-7 gap-1.5 px-2.5 text-xs"
              onClick={() => onModalityChange?.("video")}
            >
              <Film className="size-3.5" aria-hidden="true" />
              Video (Wan / LTX / Hunyuan)
            </Button>
          </div>
        </div>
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
                    ? `${selectedDataset.name} (${selectedDataset.item_count} ${selectedDataset.modality === "video" ? "clips" : "img"} · ${selectedDataset.tagged_count} captioned)`
                    : "Select dataset..."}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {selectableDatasets.map((ds) => (
                  <SelectItem key={ds.id} value={ds.id}>
                    {ds.name} ({ds.item_count} {ds.modality === "video" ? "clips" : "img"} ·{" "}
                    {ds.tagged_count} captioned)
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
                const nextModel = models.find((m) => m.id === modelId);
                setConfig((c) => applyBaseModelSelection(c, nextModel, modelId));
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
                {BASE_MODEL_GROUP_ORDER.map((group) => {
                  const groupItems = visibleModels.filter((m) => (m.group ?? "sdxl") === group);
                  if (groupItems.length === 0) return null;
                  return (
                    <SelectGroup key={group}>
                      <SelectLabel>{BASE_MODEL_GROUP_LABELS[group]}</SelectLabel>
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
                })}
              </SelectContent>
            </Select>
            {selectedBaseModel && (
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                  {selectedBaseModel.recommended_captioner === "wd14"
                    ? "Recommended captioner: WD14 Tagger"
                    : "Recommended captioner: VLM"}
                </Badge>
                {selectedBaseModel.captioner_hint && (
                  <span className="leading-snug">{selectedBaseModel.captioner_hint}</span>
                )}
              </div>
            )}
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

        <CustomModelSourceField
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
