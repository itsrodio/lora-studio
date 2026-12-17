import type { Dispatch, SetStateAction } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { BaseModelOption, DatasetSummary, OptionCapability, TrainingConfig } from "@/lib/api";

interface TrainingIdentityCardProps {
  config: TrainingConfig;
  setConfig: Dispatch<SetStateAction<TrainingConfig>>;
  datasets: DatasetSummary[];
  selectedDataset?: DatasetSummary;
  models: BaseModelOption[];
  visibleModels: Array<BaseModelOption & { value: string }>;
  effectiveBaseModel: NonNullable<TrainingConfig["base_model"]>;
  selectedBaseModel?: BaseModelOption;
  baseModelCapMap: Map<string, OptionCapability>;
  selectedModelCap?: OptionCapability;
}

export function TrainingIdentityCard({
  config,
  setConfig,
  datasets,
  selectedDataset,
  models,
  visibleModels,
  effectiveBaseModel,
  selectedBaseModel,
  baseModelCapMap,
  selectedModelCap,
}: TrainingIdentityCardProps) {
  return (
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
                    ? `${selectedDataset.name} (${selectedDataset.item_count} img · ${selectedDataset.tagged_count} captioned)`
                    : "Select dataset..."}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {datasets.map((ds) => (
                  <SelectItem key={ds.id} value={ds.id}>
                    {ds.name} ({ds.item_count} img · {ds.tagged_count} captioned)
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
                {visibleModels.map((m) => {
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
  );
}
