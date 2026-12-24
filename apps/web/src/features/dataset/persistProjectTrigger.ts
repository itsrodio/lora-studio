import { validateTriggerWord } from "@/features/dataset/projectFormHelpers";
import { api } from "@/lib/api";
import { notifyProjectSummaryChanged } from "@/lib/jobs-events";

/**
 * Save a trigger word entered in a captioning modal back to project settings
 * when the project does not yet have one configured.
 */
export async function persistMissingProjectTrigger(
  datasetId: string,
  currentProjectTrigger: string,
  submittedTrigger: string,
): Promise<boolean> {
  const trimmed = submittedTrigger.trim();
  if (currentProjectTrigger.trim() || !trimmed) return false;
  if (validateTriggerWord(trimmed).error) return false;

  try {
    await api.updateDataset(datasetId, { trigger_word: trimmed });
    notifyProjectSummaryChanged(datasetId);
    return true;
  } catch {
    return false;
  }
}
