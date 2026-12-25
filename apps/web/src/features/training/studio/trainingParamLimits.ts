export const MIN_LORA_DIMENSION = 4;
export const MAX_LORA_DIMENSION = 128;
export const SMART_MAX_LORA_DIMENSION = 32;
export const LORA_DIMENSION_STEP = 4;

export const DEFAULT_LEARNING_RATE = 1e-4;
export const MIN_LEARNING_RATE = 1e-5;
export const MAX_LEARNING_RATE = 1;
export const LEARNING_RATE_STEP = 1e-5;

export function clampLoraDimension(value: number, max = MAX_LORA_DIMENSION): number {
  if (!Number.isFinite(value)) return MIN_LORA_DIMENSION;
  const safeMax = Math.max(MIN_LORA_DIMENSION, Math.min(MAX_LORA_DIMENSION, Math.round(max)));
  return Math.min(safeMax, Math.max(MIN_LORA_DIMENSION, Math.round(value)));
}

export function clampLearningRate(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_LEARNING_RATE;
  return Math.min(MAX_LEARNING_RATE, Math.max(MIN_LEARNING_RATE, value));
}

export function resolveLoraDimensionLimits(
  hideUnsupported: boolean,
  maxSafeRank = SMART_MAX_LORA_DIMENSION,
): { rankMax: number; alphaMax: number } {
  if (!hideUnsupported) {
    return { rankMax: MAX_LORA_DIMENSION, alphaMax: MAX_LORA_DIMENSION };
  }
  const safeMax = clampLoraDimension(maxSafeRank);
  return {
    rankMax: safeMax,
    alphaMax: safeMax,
  };
}
