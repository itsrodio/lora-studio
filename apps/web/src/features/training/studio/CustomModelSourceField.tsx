import type { Dispatch, SetStateAction } from "react";
import { FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { SettingsScope } from "@/features/settings/SettingsModal";
import type { BaseModelOption, IndexedModelInfo, TrainingConfig } from "@/lib/api";
import {
  KNOWN_CUSTOM_ARCHES,
  isIndexedModelCompatibleWithModality,
  isKnownCustomArch,
  normalizeIndexedArchToCustomArch,
  resolveCustomModelArch,
} from "./trainingConfigHelpers";

const CUSTOM_DIT_SENTINEL = "__custom_dit__";
const DEFAULT_OVERRIDE_SENTINEL = "__default__";

interface CustomModelSourceFieldProps {
  modality: "image" | "video";
  config: TrainingConfig;
  setConfig: Dispatch<SetStateAction<TrainingConfig>>;
  selectedBaseModel?: BaseModelOption;
  indexedModels: IndexedModelInfo[];
  onOpenSettings?: (scope: SettingsScope) => void;
}

function formatBytesGb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function formatIndexedLabel(m: IndexedModelInfo): string {
  const arch =
    m.architecture && m.architecture !== "unknown" ? m.architecture.toUpperCase() : "MODEL";
  const prec = m.precision && m.precision !== "unknown" ? ` · ${m.precision.toUpperCase()}` : "";
  return `${m.filename} (${arch}${prec} · ${formatBytesGb(m.size_bytes)})`;
}

export function CustomModelSourceField({
  modality,
  config,
  setConfig,
  selectedBaseModel,
  indexedModels,
  onOpenSettings,
}: CustomModelSourceFieldProps) {
  const isCustomMode = (selectedBaseModel?.id ?? config.base_model) === "custom";

  if (!isCustomMode) {
    const targetArch = selectedBaseModel?.arch;
    const matching = indexedModels.filter(
      (m) =>
        isIndexedModelCompatibleWithModality(m.architecture, modality) &&
        (!targetArch ||
          m.architecture === targetArch ||
          (targetArch === "wan21" && m.architecture === "wan") ||
          m.architecture === "unknown"),
    );
    const hasOverride = Boolean(config.custom_model_path);
    if (matching.length === 0 && !hasOverride) return null;

    const currentValue = config.custom_model_path || DEFAULT_OVERRIDE_SENTINEL;
    const currentMatch = matching.find((m) => m.path === config.custom_model_path);

    return (
      <div className="mt-4 rounded-lg border bg-muted/20 p-3">
        <Field>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor="train-local-override" className="text-xs text-muted-foreground">
              Local Checkpoint Override (Optional)
            </FieldLabel>
            {onOpenSettings && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="h-5 px-1.5 text-[11px]"
                onClick={() => onOpenSettings("models")}
              >
                <FolderOpen className="size-3" />
                Manage Folders
              </Button>
            )}
          </div>
          <Select
            value={currentValue}
            onValueChange={(value) => {
              if (!value) return;
              setConfig((c) => ({
                ...c,
                custom_model_path: value === DEFAULT_OVERRIDE_SENTINEL ? undefined : value,
              }));
            }}
          >
            <SelectTrigger id="train-local-override" className="w-full">
              <SelectValue>
                {currentValue === DEFAULT_OVERRIDE_SENTINEL
                  ? "Default (Hugging Face / Auto Cache)"
                  : currentMatch
                    ? formatIndexedLabel(currentMatch)
                    : currentValue}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT_OVERRIDE_SENTINEL}>
                Default (Hugging Face / Auto Cache)
              </SelectItem>
              {matching.map((m) => (
                <SelectItem key={m.id} value={m.path}>
                  {formatIndexedLabel(m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription className="text-[11px]">
            Use a locally indexed ComfyUI / Forge / Stability Matrix checkpoint instead of
            downloading from Hugging Face.
          </FieldDescription>
        </Field>
      </div>
    );
  }

  const visibleArches = KNOWN_CUSTOM_ARCHES.filter((a) => a.modality === modality);
  const modalityIndexedModels = indexedModels.filter((m) =>
    isIndexedModelCompatibleWithModality(m.architecture, modality),
  );
  const rawArch = resolveCustomModelArch(config.custom_model_arch, modality);
  const isCustomDit = rawArch !== "" && !visibleArches.some((a) => a.value === rawArch);
  const archSelectValue = isCustomDit ? CUSTOM_DIT_SENTINEL : rawArch;
  const matchedIndexed = modalityIndexedModels.find((m) => m.path === config.custom_model_path);

  return (
    <div className="mt-4 space-y-3 rounded-lg border bg-muted/20 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="train-custom-arch" className="text-xs text-muted-foreground">
            Model Architecture
          </FieldLabel>
          <Select
            value={archSelectValue}
            onValueChange={(value) => {
              if (!value) return;
              if (value === CUSTOM_DIT_SENTINEL) {
                const defaultDit = modality === "video" ? "ltx2" : "moss_image";
                setConfig((c) => ({
                  ...c,
                  custom_model_arch:
                    !c.custom_model_arch || isKnownCustomArch(c.custom_model_arch)
                      ? defaultDit
                      : c.custom_model_arch,
                }));
              } else {
                setConfig((c) => ({ ...c, custom_model_arch: value }));
              }
            }}
          >
            <SelectTrigger id="train-custom-arch" className="w-full">
              <SelectValue>
                {isCustomDit
                  ? `Custom DiT (${rawArch})`
                  : (visibleArches.find((a) => a.value === archSelectValue)?.label ??
                    archSelectValue)}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {visibleArches.map((arch) => (
                <SelectItem key={arch.value} value={arch.value}>
                  {arch.label}
                </SelectItem>
              ))}
              <SelectItem value={CUSTOM_DIT_SENTINEL}>Custom DiT Architecture ID...</SelectItem>
            </SelectContent>
          </Select>
        </Field>

        <Field>
          <div className="flex items-center justify-between gap-2">
            <FieldLabel htmlFor="train-custom-pick" className="text-xs text-muted-foreground">
              Pick from Indexed Models
            </FieldLabel>
            {onOpenSettings && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="h-5 px-1.5 text-[11px]"
                onClick={() => onOpenSettings("models")}
              >
                <FolderOpen className="size-3" />
                Folders
              </Button>
            )}
          </div>
          <Select
            value={matchedIndexed?.path ?? DEFAULT_OVERRIDE_SENTINEL}
            onValueChange={(value) => {
              if (!value || value === DEFAULT_OVERRIDE_SENTINEL) return;
              const picked = modalityIndexedModels.find((m) => m.path === value);
              setConfig((c) => ({
                ...c,
                custom_model_path: value,
                custom_model_arch:
                  normalizeIndexedArchToCustomArch(picked?.architecture, modality) ??
                  c.custom_model_arch,
              }));
            }}
            disabled={modalityIndexedModels.length === 0}
          >
            <SelectTrigger id="train-custom-pick" className="w-full">
              <SelectValue>
                {modalityIndexedModels.length === 0
                  ? modality === "video"
                    ? "No local video checkpoints indexed yet"
                    : "No local checkpoints indexed yet"
                  : matchedIndexed
                    ? formatIndexedLabel(matchedIndexed)
                    : "Choose local checkpoint..."}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT_OVERRIDE_SENTINEL}>
                Enter path or HF repo manually
              </SelectItem>
              {modalityIndexedModels.map((m) => (
                <SelectItem key={m.id} value={m.path}>
                  {formatIndexedLabel(m)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>

      {isCustomDit && (
        <Field>
          <FieldLabel htmlFor="train-custom-dit-arch" className="text-xs text-muted-foreground">
            ai-toolkit Architecture Identifier
          </FieldLabel>
          <Input
            id="train-custom-dit-arch"
            type="text"
            value={config.custom_model_arch ?? ""}
            onChange={(e) => setConfig((c) => ({ ...c, custom_model_arch: e.target.value }))}
            placeholder={
              modality === "video"
                ? "e.g. ltx2, wan22, cogvideox"
                : "e.g. moss_image, lumina2, qwen_image, hidream"
            }
          />
        </Field>
      )}

      <Field>
        <FieldLabel htmlFor="train-custom-path" className="text-xs text-muted-foreground">
          Local Path or Hugging Face Repo ID
        </FieldLabel>
        <Input
          id="train-custom-path"
          type="text"
          value={config.custom_model_path ?? ""}
          onChange={(e) => setConfig((c) => ({ ...c, custom_model_path: e.target.value }))}
          placeholder={
            modality === "video"
              ? "e.g. D:/ComfyUI/models/diffusion_models/wan2.1.safetensors or org/model-repo"
              : "e.g. D:/ComfyUI/models/checkpoints/ponyV6.safetensors or org/model-repo"
          }
        />
        <FieldDescription className="text-[11px]">
          Point to any single-file <code>.safetensors</code>, Diffusers directory, or Hugging Face{" "}
          <code>org/repo</code>.
        </FieldDescription>
      </Field>
    </div>
  );
}
