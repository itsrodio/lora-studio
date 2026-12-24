import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type PanelSize, usePanelRef } from "react-resizable-panels";
import {
  readStoredBoolean,
  readStoredString,
  UI_STORAGE_KEYS,
  writeStoredBoolean,
  writeStoredString,
} from "@/lib/ui-state";

export const PANEL_BOUNDS = {
  right: { defaultPx: 320, minPx: 260, maxPx: 460 },
} as const;

export type PanelSide = keyof typeof PANEL_BOUNDS;

interface WorkspaceLayoutState {
  rightInspectorWidth: number;
  rightInspectorOpen: boolean;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function readStoredPx(key: string, side: PanelSide): number {
  const bounds = PANEL_BOUNDS[side];
  const raw = readStoredString(key);
  if (!raw) return bounds.defaultPx;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < bounds.minPx) return bounds.defaultPx;
  return clamp(parsed, bounds.minPx, bounds.maxPx);
}

let state: WorkspaceLayoutState = {
  rightInspectorWidth: readStoredPx(UI_STORAGE_KEYS.rightInspectorWidth, "right"),
  rightInspectorOpen: readStoredBoolean(UI_STORAGE_KEYS.rightInspectorOpen, true),
};

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): WorkspaceLayoutState {
  return state;
}

export function setRightInspectorWidth(px: number): void {
  const next = clamp(px, PANEL_BOUNDS.right.minPx, PANEL_BOUNDS.right.maxPx);
  if (state.rightInspectorWidth === next) return;
  state = { ...state, rightInspectorWidth: next };
  writeStoredString(UI_STORAGE_KEYS.rightInspectorWidth, String(next));
  notify();
}

export function setRightInspectorOpen(open: boolean): void {
  if (state.rightInspectorOpen === open) return;
  state = { ...state, rightInspectorOpen: open };
  writeStoredBoolean(UI_STORAGE_KEYS.rightInspectorOpen, open);
  notify();
}

export function toggleRightInspector(): void {
  setRightInspectorOpen(!state.rightInspectorOpen);
}

export function resetWorkspaceLayout(): void {
  state = {
    rightInspectorWidth: PANEL_BOUNDS.right.defaultPx,
    rightInspectorOpen: true,
  };
  writeStoredString(UI_STORAGE_KEYS.rightInspectorWidth, null);
  writeStoredString(UI_STORAGE_KEYS.rightInspectorOpen, null);
  notify();
}

export function useWorkspaceLayout() {
  const layout = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    ...layout,
    setRightInspectorWidth,
    setRightInspectorOpen,
    toggleRightInspector,
  };
}

interface UseSyncedResizablePanelOptions {
  side: PanelSide;
  isActive: boolean;
  enabled: boolean;
}

/**
 * Keeps a react-resizable-panels v4 Panel synchronized with the shared
 * WorkspaceLayoutStore while safely ignoring hidden-tab 0px layout measurements.
 */
export function useSyncedResizablePanel({
  side,
  isActive,
  enabled,
}: UseSyncedResizablePanelOptions) {
  const layout = useWorkspaceLayout();
  const panelRef = usePanelRef();
  const syncingRef = useRef(false);
  const bounds = PANEL_BOUNDS[side];

  const isOpen = layout.rightInspectorOpen;
  const widthPx = layout.rightInspectorWidth;
  const setWidth = setRightInspectorWidth;
  const setOpen = setRightInspectorOpen;
  const toggle = toggleRightInspector;

  // Capture initial size for defaultSize prop so React doesn't re-seed it on updates
  const [defaultSize] = useState<number>(() => (isOpen ? widthPx : 0));

  // Sync shared store -> imperative panel whenever tab becomes active or store changes
  useEffect(() => {
    if (!isActive || !enabled) return;

    let releaseFrame = 0;
    const syncFrame = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      if (!panel) return;

      const currentlyCollapsed = panel.isCollapsed();
      const currentSize = panel.getSize();

      if (!isOpen) {
        if (!currentlyCollapsed) {
          syncingRef.current = true;
          panel.collapse();
          releaseFrame = window.requestAnimationFrame(() => {
            syncingRef.current = false;
          });
        }
        return;
      }

      if (currentlyCollapsed || Math.abs(currentSize.inPixels - widthPx) > 2) {
        syncingRef.current = true;
        panel.resize(widthPx);
        releaseFrame = window.requestAnimationFrame(() => {
          syncingRef.current = false;
        });
      }
    });

    return () => {
      window.cancelAnimationFrame(syncFrame);
      if (releaseFrame) window.cancelAnimationFrame(releaseFrame);
      syncingRef.current = false;
    };
  }, [isActive, enabled, isOpen, widthPx, panelRef]);

  // Sync user drag/collapse -> shared store (only while active & not programmatically syncing)
  const onResize = useCallback(
    (panelSize: PanelSize) => {
      if (!isActive || !enabled || syncingRef.current) return;

      if (panelSize.inPixels <= 4) {
        setOpen(false);
        return;
      }

      if (panelSize.inPixels >= bounds.minPx - 4) {
        setOpen(true);
        setWidth(panelSize.inPixels);
      }
    },
    [isActive, enabled, bounds.minPx, setOpen, setWidth],
  );

  return {
    panelRef,
    defaultSize,
    minSize: bounds.minPx,
    maxSize: bounds.maxPx,
    isOpen,
    widthPx,
    setOpen,
    toggle,
    onResize,
  };
}
