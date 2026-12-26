import { Copy, FileJson2, RefreshCw, Trash2, Upload } from "lucide-react";
import { useRef } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { formatLastChecked } from "@/features/settings/sections/settings-helpers";
import { useModelCatalog } from "./useModelCatalog";

interface ModelCatalogFieldProps {
  backendReady: boolean;
}

export function ModelCatalogField({ backendReady }: ModelCatalogFieldProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const {
    catalog,
    loading,
    syncing,
    savingUrl,
    togglingSync,
    importing,
    deletingFilename,
    registryUrlInput,
    setRegistryUrlInput,
    urlDirty,
    error,
    handleSyncNow,
    handleToggleSyncEnabled,
    handleSaveRegistryUrl,
    handleResetRegistryUrl,
    handleImportJsonFile,
    handleDeleteCustomPack,
  } = useModelCatalog(backendReady);

  const handleCopyCustomDir = () => {
    if (!catalog?.custom_dir) return;
    void navigator.clipboard
      .writeText(catalog.custom_dir)
      .then(() => toast.success("Copied custom catalog folder path."))
      .catch(() => toast.error("Could not copy path."));
  };

  if (loading && !catalog) {
    return (
      <Field>
        <FieldLabel className="text-xs font-medium">Model Catalog &amp; Registry</FieldLabel>
        <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
          <Spinner className="size-3.5" />
          Loading catalog status...
        </div>
      </Field>
    );
  }

  const customPacks = catalog?.custom_packs ?? [];

  return (
    <Field>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FieldLabel className="text-xs font-medium">Model Catalog &amp; Registry</FieldLabel>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={syncing || !backendReady}
            onClick={() => void handleSyncNow()}
          >
            {syncing ? (
              <Spinner className="size-3.5" />
            ) : (
              <RefreshCw className="size-3.5" aria-hidden="true" />
            )}
            Sync Now
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={importing || !backendReady}
            onClick={() => fileInputRef.current?.click()}
          >
            {importing ? (
              <Spinner className="size-3.5" />
            ) : (
              <Upload className="size-3.5" aria-hidden="true" />
            )}
            Import JSON
          </Button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void handleImportJsonFile(file);
            }}
          />
        </div>
      </div>

      {catalog && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <Badge variant="secondary" className="text-[10px] font-medium tabular-nums">
            Built-in: {catalog.bundled_count}
          </Badge>
          <Badge variant="outline" className="text-[10px] font-medium tabular-nums">
            Synced: {catalog.remote_count}
          </Badge>
          <Badge variant="outline" className="text-[10px] font-medium tabular-nums">
            Custom: {catalog.custom_count}
          </Badge>
          <Badge variant="default" className="text-[10px] font-medium tabular-nums">
            Total: {catalog.total_count}
          </Badge>
          <span className="ml-auto text-[11px] text-muted-foreground">
            Last synced: {formatLastChecked(catalog.last_synced_at ?? null)}
          </span>
        </div>
      )}

      <div className="mt-2 flex items-center justify-between gap-3 rounded-lg border bg-muted/20 px-3 py-2">
        <div className="min-w-0">
          <div className="text-xs font-medium">Auto-sync remote registry</div>
          <div className="text-[11px] text-muted-foreground">
            Checks for new base models in the background with ETag caching and offline fallback.
          </div>
        </div>
        <Switch
          checked={catalog?.sync_enabled ?? true}
          disabled={togglingSync || !catalog}
          onCheckedChange={(checked) => void handleToggleSyncEnabled(Boolean(checked))}
          aria-label="Auto-sync remote model registry"
        />
      </div>

      <div className="mt-2 flex items-center gap-1.5">
        <Input
          id="settings-model-registry-url"
          value={registryUrlInput}
          onChange={(e) => setRegistryUrlInput(e.target.value)}
          placeholder="https://lora-studio.github.io/lora-studio-registry/index.json"
          className="flex-1 font-mono text-xs"
          spellCheck={false}
          aria-label="Model registry URL"
        />
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={savingUrl || !urlDirty}
          onClick={() => void handleSaveRegistryUrl()}
        >
          {savingUrl && <Spinner className="size-3.5" />}
          Save
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={savingUrl}
          onClick={() => void handleResetRegistryUrl()}
        >
          Reset
        </Button>
      </div>

      <FieldDescription className="text-xs leading-relaxed">
        Local drop-in folder:{" "}
        <code className="break-all">{catalog?.custom_dir ?? "catalog/custom"}</code>
        {catalog?.custom_dir && (
          <button
            type="button"
            onClick={handleCopyCustomDir}
            className="ml-1.5 inline-flex cursor-pointer items-center gap-0.5 text-[11px] text-primary hover:underline"
          >
            <Copy className="size-3" aria-hidden="true" />
            Copy
          </button>
        )}
      </FieldDescription>

      {customPacks.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {customPacks.map((pack) => (
            <div
              key={pack.filename}
              className="flex items-center justify-between gap-2 rounded-md border bg-background px-2.5 py-1.5 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <FileJson2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate font-mono text-[11px]">{pack.filename}</span>
                <div className="flex flex-wrap gap-1">
                  {(pack.model_ids ?? []).slice(0, 3).map((id) => (
                    <Badge key={id} variant="outline" className="h-4 px-1.5 text-[10px]">
                      {id}
                    </Badge>
                  ))}
                  {(pack.model_count ?? 0) > 3 && (
                    <Badge variant="outline" className="h-4 px-1.5 text-[10px]">
                      +{(pack.model_count ?? 0) - 3}
                    </Badge>
                  )}
                </div>
              </div>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={deletingFilename === pack.filename}
                onClick={() => void handleDeleteCustomPack(pack.filename)}
                aria-label={`Remove ${pack.filename}`}
              >
                {deletingFilename === pack.filename ? (
                  <Spinner className="size-3" />
                ) : (
                  <Trash2 className="size-3 text-muted-foreground hover:text-destructive" />
                )}
              </Button>
            </div>
          ))}
        </div>
      )}

      {error && (
        <Alert variant="destructive" className="mt-2">
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}
    </Field>
  );
}
