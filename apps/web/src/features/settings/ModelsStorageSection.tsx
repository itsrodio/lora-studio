import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldSeparator,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { ExternalModelFoldersField } from "./models-storage/ExternalModelFoldersField";
import { IndexedModelsListField } from "./models-storage/IndexedModelsListField";
import { ModelCatalogField } from "./models-storage/ModelCatalogField";
import { useModelsStorage } from "./models-storage/useModelsStorage";

interface ModelsStorageSectionProps {
  backendReady: boolean;
}

export function ModelsStorageSection({ backendReady }: ModelsStorageSectionProps) {
  const {
    storage,
    loading,
    error,
    managedInput,
    setManagedInput,
    savingManaged,
    managedDirty,
    newPathInput,
    setNewPathInput,
    addingPath,
    discovering,
    scanning,
    busyPathId,
    handleSaveManagedDir,
    handleResetManagedDir,
    handleAddPath,
    handleDiscover,
    handleRescan,
    handleTogglePath,
    handleRemovePath,
  } = useModelsStorage(backendReady);

  if (!backendReady) {
    return (
      <Alert>
        <AlertCircle className="size-3.5" />
        <AlertDescription className="text-xs">
          Model storage settings become available once the local backend is connected.
        </AlertDescription>
      </Alert>
    );
  }

  if (loading && !storage) {
    return (
      <div className="flex items-center justify-center py-10 text-xs text-muted-foreground">
        <Spinner className="mr-2 size-4" />
        Loading model registry...
      </div>
    );
  }

  return (
    <FieldGroup>
      {/* 0. Declarative Model Catalog & Community Registry */}
      <ModelCatalogField backendReady={backendReady} />

      <FieldSeparator />

      {/* 1. Managed Storage (HF_HOME) */}
      <Field>
        <FieldLabel htmlFor="settings-managed-models-dir" className="text-xs font-medium">
          Managed Downloads Folder (HF_HOME)
        </FieldLabel>
        <div className="flex items-center gap-1.5">
          <Input
            id="settings-managed-models-dir"
            value={managedInput}
            onChange={(e) => setManagedInput(e.target.value)}
            placeholder={storage?.effective_hf_home ?? "~/.cache/huggingface"}
            className="flex-1 font-mono text-xs"
            spellCheck={false}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={savingManaged || !managedDirty}
            onClick={() => void handleSaveManagedDir()}
          >
            {savingManaged && <Spinner className="size-3.5" />}
            Save
          </Button>
          {storage?.managed_models_dir && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={savingManaged}
              onClick={() => void handleResetManagedDir()}
            >
              Reset
            </Button>
          )}
        </div>
        <FieldDescription className="text-xs leading-relaxed">
          Active cache:{" "}
          <code className="break-all">{storage?.effective_hf_home ?? "~/.cache/huggingface"}</code>.
          Stored outside the app binary so weights persist across updates and stay shared with{" "}
          <code>diffusers</code> and <code>ai-toolkit</code>.
        </FieldDescription>
      </Field>

      <FieldSeparator />

      {/* 2. External Search Paths (Hybrid Virtual Registry — no symlinks) */}
      <ExternalModelFoldersField
        paths={storage?.paths ?? []}
        newPathInput={newPathInput}
        onNewPathInputChange={setNewPathInput}
        addingPath={addingPath}
        discovering={discovering}
        scanning={scanning}
        busyPathId={busyPathId}
        onDiscover={() => void handleDiscover()}
        onRescan={() => void handleRescan()}
        onAddPath={() => void handleAddPath()}
        onTogglePath={(pathId, enabled) => void handleTogglePath(pathId, enabled)}
        onRemovePath={(pathId) => void handleRemovePath(pathId)}
      />

      <FieldSeparator />

      {/* 3. Virtual Model Registry (Header-indexed models) */}
      <IndexedModelsListField
        models={storage?.models ?? []}
        totalModels={storage?.total_models ?? 0}
        totalSizeBytes={storage?.total_size_bytes ?? 0}
      />

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="size-3.5" />
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
    </FieldGroup>
  );
}
