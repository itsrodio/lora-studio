import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { api, type CatalogStatusResponse } from "@/lib/api";
import { notifyModelCatalogChanged } from "@/lib/jobs-events";

const MAX_IMPORT_BYTES = 1_048_576;

export function useModelCatalog(backendReady: boolean) {
  const [catalog, setCatalog] = useState<CatalogStatusResponse | null>(null);
  const [loading, setLoading] = useState(backendReady);
  const [syncing, setSyncing] = useState(false);
  const [savingUrl, setSavingUrl] = useState(false);
  const [togglingSync, setTogglingSync] = useState(false);
  const [importing, setImporting] = useState(false);
  const [deletingFilename, setDeletingFilename] = useState<string | null>(null);
  const [registryUrlInput, setRegistryUrlInput] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loadCatalog = useCallback(async () => {
    try {
      const data = await api.getTrainingCatalogStatus();
      setCatalog(data);
      setRegistryUrlInput(data.registry_url);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load model catalog status.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!backendReady) return;
    void loadCatalog();
  }, [backendReady, loadCatalog]);

  const urlDirty = catalog !== null && registryUrlInput.trim() !== catalog.registry_url;

  const handleSyncNow = useCallback(async () => {
    setSyncing(true);
    setError(null);
    try {
      const res = await api.syncTrainingCatalog();
      if (res.status === "updated") {
        toast.success(res.message);
        notifyModelCatalogChanged();
      } else if (res.status === "not_modified") {
        toast.info("Model catalog is already up to date.");
      } else if (res.status === "disabled") {
        toast.info(res.message);
      } else {
        toast.warning(res.message);
      }
      await loadCatalog();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Catalog sync failed.";
      setError(msg);
      toast.error(msg);
    } finally {
      setSyncing(false);
    }
  }, [loadCatalog]);

  const handleToggleSyncEnabled = useCallback(
    async (enabled: boolean) => {
      setTogglingSync(true);
      setError(null);
      try {
        await api.updateAppSettings({
          clear_hf_token: false,
          model_registry_sync_enabled: enabled,
        });
        await loadCatalog();
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to update sync setting.";
        setError(msg);
        toast.error(msg);
      } finally {
        setTogglingSync(false);
      }
    },
    [loadCatalog],
  );

  const handleSaveRegistryUrl = useCallback(async () => {
    setSavingUrl(true);
    setError(null);
    try {
      await api.updateAppSettings({
        clear_hf_token: false,
        model_registry_url: registryUrlInput.trim(),
      });
      toast.success("Model registry URL updated.");
      await loadCatalog();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Invalid registry URL.";
      setError(msg);
      toast.error(msg);
    } finally {
      setSavingUrl(false);
    }
  }, [loadCatalog, registryUrlInput]);

  const handleResetRegistryUrl = useCallback(async () => {
    setSavingUrl(true);
    setError(null);
    try {
      await api.updateAppSettings({
        clear_hf_token: false,
        model_registry_url: "",
      });
      toast.success("Reset model registry URL to default.");
      await loadCatalog();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reset registry URL.";
      setError(msg);
      toast.error(msg);
    } finally {
      setSavingUrl(false);
    }
  }, [loadCatalog]);

  const handleImportJsonFile = useCallback(
    async (file: File) => {
      if (file.size > MAX_IMPORT_BYTES) {
        const msg = "JSON file is too large (max 1 MB).";
        setError(msg);
        toast.error(msg);
        return;
      }
      setImporting(true);
      setError(null);
      try {
        const content = await file.text();
        const res = await api.importCustomCatalogPack({ filename: file.name, content });
        toast.success(
          `Imported ${res.imported_models} model${res.imported_models === 1 ? "" : "s"} from ${res.filename}.`,
        );
        notifyModelCatalogChanged();
        await loadCatalog();
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to import custom JSON pack.";
        setError(msg);
        toast.error(msg);
      } finally {
        setImporting(false);
      }
    },
    [loadCatalog],
  );

  const handleDeleteCustomPack = useCallback(async (filename: string) => {
    setDeletingFilename(filename);
    setError(null);
    try {
      const updated = await api.deleteCustomCatalogPack(filename);
      setCatalog(updated);
      toast.success(`Removed ${filename}.`);
      notifyModelCatalogChanged();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to remove custom JSON pack.";
      setError(msg);
      toast.error(msg);
    } finally {
      setDeletingFilename(null);
    }
  }, []);

  return {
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
  };
}
