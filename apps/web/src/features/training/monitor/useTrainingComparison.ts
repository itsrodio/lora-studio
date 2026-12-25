import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  api,
  resolveApiUrl,
  type ComparisonItem,
  type TrainingComparisonState,
  type TrainingJob,
} from "@/lib/api";
import { notifyActiveJobsChanged } from "@/lib/jobs-events";

interface ComparisonStreamEvent {
  type: "snapshot" | "item" | "status" | "log" | "error";
  state?: TrainingComparisonState;
  item?: ComparisonItem;
  completed_items?: number;
  total_items?: number;
  progress?: number;
  status?: TrainingComparisonState["status"];
  message?: string;
  error?: string;
}

export function useTrainingComparison(job: TrainingJob) {
  const [state, setState] = useState<TrainingComparisonState | null>(null);
  const [promptsText, setPromptsText] = useState<string>("");
  const [selectedCheckpoints, setSelectedCheckpoints] = useState<string[]>([]);
  const [includeBase, setIncludeBase] = useState(false);
  const [seed, setSeed] = useState<number>(job.config.seed ?? 42);
  const [sampleSteps, setSampleSteps] = useState<number>(20);
  const [guidanceScale, setGuidanceScale] = useState<number>(7);
  const [numFrames, setNumFrames] = useState<number>(job.config.sample_num_frames ?? 41);
  const [fps, setFps] = useState<number>(job.config.sample_fps ?? 16);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [streamNonce, setStreamNonce] = useState(0);
  const hydratedRef = useRef(false);

  const hydrateFormFromState = useCallback((next: TrainingComparisonState) => {
    setPromptsText((next.prompts ?? []).join("\n"));
    if (next.checkpoint_filenames && next.checkpoint_filenames.length > 0) {
      setSelectedCheckpoints(next.checkpoint_filenames);
    }
    setIncludeBase(Boolean(next.include_base));
    setSeed(next.seed ?? 42);
    if (next.sample_steps) setSampleSteps(next.sample_steps);
    if (next.guidance_scale !== null && next.guidance_scale !== undefined) {
      setGuidanceScale(next.guidance_scale);
    }
    if (next.num_frames) setNumFrames(next.num_frames);
    if (next.fps) setFps(next.fps);
  }, []);

  useEffect(() => {
    let cancelled = false;
    hydratedRef.current = false;
    void api
      .getTrainingComparison(job.id)
      .then((res) => {
        if (cancelled) return;
        setState(res);
        if (!hydratedRef.current) {
          hydratedRef.current = true;
          hydrateFormFromState(res);
        }
        if (res.status === "running") {
          setStreamNonce((n) => n + 1);
        }
      })
      .catch(() => {
        // leave empty on transient error
      });
    return () => {
      cancelled = true;
    };
  }, [hydrateFormFromState, job.id]);

  // Ensure default selected checkpoints tracks newly discovered checkpoints when empty
  const [prevCkptKey, setPrevCkptKey] = useState("");
  const ckptKey = (job.checkpoints ?? []).map((c) => c.filename).join("|");
  if (ckptKey !== prevCkptKey) {
    setPrevCkptKey(ckptKey);
    const available = new Set((job.checkpoints ?? []).map((c) => c.filename));
    const filtered = selectedCheckpoints.filter((name) => available.has(name));
    if (filtered.length === 0 && available.size > 0) {
      setSelectedCheckpoints([...available]);
    } else if (filtered.length !== selectedCheckpoints.length) {
      setSelectedCheckpoints(filtered);
    }
  }

  const isRunning = state?.status === "running";

  useEffect(() => {
    if (!isRunning && streamNonce === 0) return;
    if (state?.status !== "running") return;
    let cancelled = false;
    const es = new EventSource(resolveApiUrl(`/api/training/jobs/${job.id}/compare/stream`));

    es.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as ComparisonStreamEvent;
        if (msg.type === "snapshot" && msg.state) {
          setState(msg.state);
        } else if (msg.type === "item" && msg.item) {
          const updatedItem = msg.item;
          setState((prev) => {
            if (!prev) return prev;
            const nextItems = (prev.items ?? []).map((it) =>
              it.id === updatedItem.id ? updatedItem : it,
            );
            return {
              ...prev,
              items: nextItems,
              completed_items: msg.completed_items ?? prev.completed_items,
              total_items: msg.total_items ?? prev.total_items,
              progress: msg.progress ?? prev.progress,
              message: msg.message ?? prev.message,
            };
          });
        } else if (msg.type === "status" && msg.status) {
          void api
            .getTrainingComparison(job.id)
            .then((fresh) => {
              if (!cancelled) setState(fresh);
            })
            .catch(() => {});
          if (msg.status === "completed" || msg.status === "stopped" || msg.status === "failed") {
            notifyActiveJobsChanged();
            es.close();
          }
        }
      } catch {
        // ignore keepalive
      }
    };

    es.onerror = () => {
      es.close();
    };

    return () => {
      cancelled = true;
      es.close();
    };
  }, [isRunning, job.id, state?.status, streamNonce]);

  const toggleCheckpoint = useCallback((filename: string) => {
    setSelectedCheckpoints((prev) =>
      prev.includes(filename) ? prev.filter((f) => f !== filename) : [...prev, filename],
    );
  }, []);

  const handleResetPrompts = useCallback(() => {
    const raw = (job.config.sample_prompts ?? []).filter((p) => p.trim().length > 0);
    const tw = (job.config.trigger_word ?? "").trim();
    const formatted = raw.map((p) =>
      tw && !p.toLowerCase().includes(tw.toLowerCase()) ? `${tw}, ${p}` : p,
    );
    setPromptsText(formatted.join("\n"));
  }, [job.config.sample_prompts, job.config.trigger_word]);

  const handleGenerate = useCallback(async () => {
    const prompts = promptsText
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    if (prompts.length === 0) {
      toast.error("Enter at least one prompt before generating previews.");
      return;
    }
    if (!includeBase && selectedCheckpoints.length === 0) {
      toast.error("Select at least one checkpoint or include Base (No LoRA).");
      return;
    }
    setStarting(true);
    try {
      const next = await api.startTrainingComparison(job.id, {
        prompts,
        checkpoint_filenames: selectedCheckpoints,
        include_base: includeBase,
        seed,
        sample_steps: sampleSteps,
        guidance_scale: guidanceScale,
        num_frames: numFrames,
        fps,
      });
      setState(next);
      setStreamNonce((n) => n + 1);
      toast.info("Generating checkpoint comparison previews...");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start comparison");
    } finally {
      setStarting(false);
    }
  }, [
    fps,
    guidanceScale,
    includeBase,
    job.id,
    numFrames,
    promptsText,
    sampleSteps,
    seed,
    selectedCheckpoints,
  ]);

  const handleStop = useCallback(async () => {
    setStopping(true);
    try {
      const next = await api.stopTrainingComparison(job.id);
      setState(next);
      toast.info("Stopped checkpoint comparison.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to stop comparison");
    } finally {
      setStopping(false);
    }
  }, [job.id]);

  return {
    state,
    promptsText,
    setPromptsText,
    selectedCheckpoints,
    setSelectedCheckpoints,
    toggleCheckpoint,
    includeBase,
    setIncludeBase,
    seed,
    setSeed,
    sampleSteps,
    setSampleSteps,
    guidanceScale,
    setGuidanceScale,
    numFrames,
    setNumFrames,
    fps,
    setFps,
    starting,
    stopping,
    isRunning,
    handleGenerate,
    handleStop,
    handleResetPrompts,
  };
}
