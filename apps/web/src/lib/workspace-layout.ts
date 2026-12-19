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
  left: { defaultPx: 260, minPx: 200, maxPx: 420 },
  right: { defaultPx: 320, minPx: 260, maxPx: 460 },
} as const;

export type PanelSide = keyof typeof PANEL_BOUNDS;

interface WorkspaceLayoutState {
  leftSidebarWidth: number;
  leftSidebarOpen: boolean;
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
  leftSidebarWidth: readStoredPx(UI_STORAGE_KEYS.leftSidebarWidth, "left"),
  leftSidebarOpen: readStoredBoolean(UI_STORAGE_KEYS.leftSidebarOpen, false),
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

export function setLeftSidebarWidth(px: number): void {
  const next = clamp(px, PANEL_BOUNDS.left.minPx, PANEL_BOUNDS.left.maxPx);
  if (state.leftSidebarWidth === next) return;
  state = { ...state, leftSidebarWidth: next };
  writeStoredString(UI_STORAGE_KEYS.leftSidebarWidth, String(next));
  notify();
}

export function setLeftSidebarOpen(open: boolean): void {
  if (state.leftSidebarOpen === open) return;
  state = { ...state, leftSidebarOpen: open };
  writeStoredBoolean(UI_STORAGE_KEYS.leftSidebarOpen, open);
  notify();
}

export function toggleLeftSidebar(): void {
  setLeftSidebarOpen(!state.leftSidebarOpen);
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
    leftSidebarWidth: PANEL_BOUNDS.left.defaultPx,
    leftSidebarOpen: false,
    rightInspectorWidth: PANEL_BOUNDS.right.defaultPx,
    rightInspectorOpen: true,
  };
  writeStoredString(UI_STORAGE_KEYS.leftSidebarWidth, null);
  writeStoredString(UI_STORAGE_KEYS.leftSidebarOpen, null);
  writeStoredString(UI_STORAGE_KEYS.rightInspectorWidth, null);
  writeStoredString(UI_STORAGE_KEYS.rightInspectorOpen, null);
  notify();
}

export function useWorkspaceLayout() {
  const layout = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    ...layout,
    setLeftSidebarWidth,
    setLeftSidebarOpen,
    toggleLeftSidebar,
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
 * WorkspaceLayoutStore across tabs (Datasets <-> Training, Gallery <-> Photo Editor)
 * while safely ignoring hidden-tab 0px layout measurements.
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

  const isOpen = side === "left" ? layout.leftSidebarOpen : layout.rightInspectorOpen;
  const widthPx = side === "left" ? layout.leftSidebarWidth : layout.rightInspectorWidth;
  const setWidth = side === "left" ? setLeftSidebarWidth : setRightInspectorWidth;
  const setOpen = side === "left" ? setLeftSidebarOpen : setRightInspectorOpen;
  const toggle = side === "left" ? toggleLeftSidebar : toggleRightInspector;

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
