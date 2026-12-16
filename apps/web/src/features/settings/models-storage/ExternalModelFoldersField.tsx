import { AlertTriangle, FolderPlus, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { ModelSearchPath } from "@/lib/api";
import { SOURCE_LABELS } from "./models-storage-helpers";

interface ExternalModelFoldersFieldProps {
  paths: ModelSearchPath[];
  newPathInput: string;
  onNewPathInputChange: (value: string) => void;
  addingPath: boolean;
  discovering: boolean;
  scanning: boolean;
  busyPathId: string | null;
  onDiscover: () => void;
  onRescan: () => void;
  onAddPath: () => void;
  onTogglePath: (pathId: string, enabled: boolean) => void;
  onRemovePath: (pathId: string) => void;
}

export function ExternalModelFoldersField({
  paths,
  newPathInput,
  onNewPathInputChange,
  addingPath,
  discovering,
  scanning,
  busyPathId,
  onDiscover,
  onRescan,
  onAddPath,
  onTogglePath,
  onRemovePath,
}: ExternalModelFoldersFieldProps) {
  return (
    <Field>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <FieldTitle className="text-xs">External Model Folders</FieldTitle>
          <FieldDescription className="text-xs">
            Index existing ComfyUI, HF cache, Stability Matrix, or WebUI folders without symlinks or
            copying weights.
          </FieldDescription>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={discovering || scanning}
            onClick={onDiscover}
          >
            {discovering ? <Spinner className="size-3.5" /> : <Sparkles className="size-3.5" />}
            Auto-detect
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={scanning || discovering || paths.length === 0}
            onClick={onRescan}
          >
            {scanning ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" />}
            Rescan
          </Button>
        </div>
      </div>

      {/* Manual add path input */}
      <div className="mt-2 flex items-center gap-1.5">
        <Input
          value={newPathInput}
          onChange={(e) => onNewPathInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onAddPath();
            }
          }}
          placeholder="Add folder path (e.g. D:\ComfyUI\models)"
          className="flex-1 font-mono text-xs"
          spellCheck={false}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={addingPath || !newPathInput.trim()}
          onClick={onAddPath}
        >
          {addingPath ? <Spinner className="size-3.5" /> : <FolderPlus className="size-3.5" />}
          Add
        </Button>
      </div>

      {/* Configured paths list */}
      {paths.length === 0 ? (
        <div className="mt-2 rounded-lg border border-dashed bg-muted/15 px-3 py-4 text-center text-xs text-muted-foreground">
          No external model folders configured yet. Click <strong>Auto-detect</strong> to find
          Hugging Face, ComfyUI, Stability Matrix, or WebUI directories automatically.
        </div>
      ) : (
        <div className="mt-2 space-y-1.5">
          {paths.map((item) => {
            const busy = busyPathId === item.id;
            return (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate text-xs font-medium">{item.label}</span>
                    <Badge variant="secondary" className="text-[10px]">
                      {SOURCE_LABELS[item.source ?? "manual"]}
                    </Badge>
                    {item.exists === false ? (
                      <Badge variant="destructive" className="gap-1 text-[10px]">
                        <AlertTriangle className="size-2.5" />
                        Missing
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-[10px] tabular-nums">
                        {item.model_count ?? 0} {(item.model_count ?? 0) === 1 ? "model" : "models"}
                      </Badge>
                    )}
                  </div>
                  <div
                    className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground"
                    title={item.path}
                  >
                    {item.path}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <Switch
                    aria-label={`Toggle ${item.label}`}
                    disabled={busy}
                    checked={Boolean(item.enabled)}
                    onCheckedChange={(checked) => onTogglePath(item.id, checked)}
                  />
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={busy}
                          aria-label={`Remove ${item.label}`}
                          onClick={() => onRemovePath(item.id)}
                        />
                      }
                    >
                      <Trash2 className="size-3.5 text-muted-foreground" />
                    </TooltipTrigger>
                    <TooltipContent>Remove folder</TooltipContent>
                  </Tooltip>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Field>
  );
}
