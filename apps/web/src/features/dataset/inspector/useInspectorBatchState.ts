import { useMemo, useState } from "react";
import type { BatchPreviewSample } from "@/lib/api";
import { parseCustomPhrases } from "./inspectorUtils";

interface UseInspectorBatchStateParams {
  defaultTriggerWord: string;
  onBatchReplace: (
    find: string,
    replace: string,
    opts: { caseSensitive: boolean; useRegex: boolean; dryRun?: boolean },
  ) => Promise<{ matched_count: number; preview_samples: BatchPreviewSample[] } | undefined>;
  onBatchClean: (opts: {
    useDefaultBlacklist: boolean;
    customPhrases: string[];
    deduplicateTags: boolean;
    dryRun?: boolean;
  }) => Promise<{ matched_count: number; preview_samples: BatchPreviewSample[] } | undefined>;
}

export function useInspectorBatchState({
  defaultTriggerWord,
  onBatchReplace,
  onBatchClean,
}: UseInspectorBatchStateParams) {
  const [batchTrigger, setBatchTrigger] = useState(defaultTriggerWord);
  const [triggerSeparator, setTriggerSeparator] = useState(", ");
  const [prevDefaultTrigger, setPrevDefaultTrigger] = useState(defaultTriggerWord);

  const [findText, setFindText] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [replacePreview, setReplacePreview] = useState<{
    matched: number;
    samples: BatchPreviewSample[];
  } | null>(null);

  const [useDefaultBlacklist, setUseDefaultBlacklist] = useState(true);
  const [customBlacklistText, setCustomBlacklistText] = useState("");
  const [deduplicateTags, setDeduplicateTags] = useState(false);
  const [cleanPreview, setCleanPreview] = useState<{
    matched: number;
    samples: BatchPreviewSample[];
  } | null>(null);

  if (defaultTriggerWord !== prevDefaultTrigger) {
    setPrevDefaultTrigger(defaultTriggerWord);
    setBatchTrigger(defaultTriggerWord);
  }

  const parsedCustomPhrases = useMemo(
    () => parseCustomPhrases(customBlacklistText),
    [customBlacklistText],
  );

  const handlePreviewReplace = async () => {
    if (!findText) return;
    const res = await onBatchReplace(findText, replaceText, {
      caseSensitive,
      useRegex,
      dryRun: true,
    });
    if (res) {
      setReplacePreview({ matched: res.matched_count, samples: res.preview_samples });
    }
  };

  const handleApplyReplace = async () => {
    if (!findText) return;
    await onBatchReplace(findText, replaceText, { caseSensitive, useRegex, dryRun: false });
    setReplacePreview(null);
  };

  const handlePreviewClean = async () => {
    const res = await onBatchClean({
      useDefaultBlacklist,
      customPhrases: parsedCustomPhrases,
      deduplicateTags,
      dryRun: true,
    });
    if (res) {
      setCleanPreview({ matched: res.matched_count, samples: res.preview_samples });
    }
  };

  const handleApplyClean = async () => {
    await onBatchClean({
      useDefaultBlacklist,
      customPhrases: parsedCustomPhrases,
      deduplicateTags,
      dryRun: false,
    });
    setCleanPreview(null);
  };

  const prefillFindTerm = (tagText: string) => {
    setFindText(tagText);
    setReplaceText("");
    setUseRegex(false);
    setReplacePreview(null);
  };

  return {
    batchTrigger,
    setBatchTrigger,
    triggerSeparator,
    setTriggerSeparator,
    findText,
    setFindText,
    replaceText,
    setReplaceText,
    caseSensitive,
    setCaseSensitive,
    useRegex,
    setUseRegex,
    replacePreview,
    setReplacePreview,
    useDefaultBlacklist,
    setUseDefaultBlacklist,
    customBlacklistText,
    setCustomBlacklistText,
    deduplicateTags,
    setDeduplicateTags,
    cleanPreview,
    setCleanPreview,
    parsedCustomPhrases,
    handlePreviewReplace,
    handleApplyReplace,
    handlePreviewClean,
    handleApplyClean,
    prefillFindTerm,
  };
}
