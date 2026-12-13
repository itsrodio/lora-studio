import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "cn";
import * as React from "react";

interface TabsDragContextValue {
  onSelectValue?: (value: string) => void;
}

const TabsDragContext = React.createContext<TabsDragContextValue>({});

function Tabs({
  className,
  orientation = "horizontal",
  onValueChange,
  ...props
}: TabsPrimitive.Root.Props) {
  const dragCtx = React.useMemo<TabsDragContextValue>(
    () => ({
      onSelectValue: onValueChange
        ? (nextValue: string) => {
            onValueChange(nextValue, {} as Parameters<NonNullable<typeof onValueChange>>[1]);
          }
        : undefined,
    }),
    [onValueChange],
  );

  return (
    <TabsDragContext.Provider value={dragCtx}>
      <TabsPrimitive.Root
        data-slot="tabs"
        data-orientation={orientation}
        onValueChange={onValueChange}
        className={cn("group/tabs flex gap-2 data-horizontal:flex-col", className)}
        {...props}
      />
    </TabsDragContext.Provider>
  );
}

const tabsListVariants = cva(
  "group/tabs-list relative inline-flex w-fit items-center justify-center rounded-lg p-[3px] text-muted-foreground group-data-horizontal/tabs:h-8 group-data-vertical/tabs:h-fit group-data-vertical/tabs:flex-col data-[variant=line]:rounded-none",
  {
    variants: {
      variant: {
        default: "bg-muted",
        line: "gap-1 bg-transparent",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

interface TabRectInfo {
  value: string;
  left: number;
  width: number;
}

interface DragState {
  pointerId: number;
  startX: number;
  grabOffsetRatio: number;
  listLeft: number;
  listWidth: number;
  minLeft: number;
  maxRight: number;
  tabs: TabRectInfo[];
  dragging: boolean;
  lastValue: string;
}

function TabsList({
  className,
  variant = "default",
  draggable = false,
  children,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  ...props
}: TabsPrimitive.List.Props &
  VariantProps<typeof tabsListVariants> & {
    /** Allow pressing & dragging the active tab pill onto neighboring tabs to switch. */
    draggable?: boolean;
  }) {
  const { onSelectValue } = React.useContext(TabsDragContext);
  const listRef = React.useRef<HTMLDivElement>(null);
  const dragRef = React.useRef<DragState | null>(null);
  const [dragPill, setDragPill] = React.useState<{ left: number; width: number } | null>(null);

  const isDraggable = draggable && variant === "default";

  const handlePointerDown: NonNullable<TabsPrimitive.List.Props["onPointerDown"]> = (e) => {
    onPointerDown?.(e);
    if (!isDraggable || e.button !== 0) return;

    const listEl = listRef.current;
    if (!listEl) return;

    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(
      '[data-slot="tabs-trigger"]',
    );
    if (!target || !target.hasAttribute("data-active")) return;

    const listRect = listEl.getBoundingClientRect();
    const triggerEls = Array.from(
      listEl.querySelectorAll<HTMLElement>('[data-slot="tabs-trigger"]'),
    );
    const tabs: TabRectInfo[] = [];
    for (const el of triggerEls) {
      const val = el.dataset.tabValue;
      if (!val) continue;
      const r = el.getBoundingClientRect();
      tabs.push({
        value: val,
        left: r.left - listRect.left,
        width: r.width,
      });
    }
    if (tabs.length < 2) return;

    const activeRect = target.getBoundingClientRect();
    const activeValue = target.dataset.tabValue ?? "";
    const grabOffsetRatio =
      activeRect.width > 0 ? (e.clientX - activeRect.left) / activeRect.width : 0.5;

    const first = tabs[0];
    const last = tabs[tabs.length - 1];

    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      grabOffsetRatio: Math.min(1, Math.max(0, grabOffsetRatio)),
      listLeft: listRect.left,
      listWidth: listRect.width,
      minLeft: first.left,
      maxRight: last.left + last.width,
      tabs,
      dragging: false,
      lastValue: activeValue,
    };
  };

  const handlePointerMove: NonNullable<TabsPrimitive.List.Props["onPointerMove"]> = (e) => {
    onPointerMove?.(e);
    const drag = dragRef.current;
    const listEl = listRef.current;
    if (!drag || !listEl || e.pointerId !== drag.pointerId) return;

    if (!drag.dragging) {
      if (Math.abs(e.clientX - drag.startX) < 3) return;
      drag.dragging = true;
      listEl.setPointerCapture(e.pointerId);
    }

    const relX = e.clientX - drag.listLeft;
    // Find which tab the pointer is currently over (clamping to first/last when outside bounds)
    let hovered = drag.tabs[0];
    for (const t of drag.tabs) {
      if (relX >= t.left) {
        hovered = t;
      }
    }

    const pillWidth = hovered.width;
    const desiredLeft = relX - drag.grabOffsetRatio * pillWidth;
    const clampedLeft = Math.min(drag.maxRight - pillWidth, Math.max(drag.minLeft, desiredLeft));

    setDragPill({ left: clampedLeft, width: pillWidth });

    if (hovered.value !== drag.lastValue) {
      drag.lastValue = hovered.value;
      onSelectValue?.(hovered.value);
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const listEl = listRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;

    if (drag.dragging && listEl?.hasPointerCapture(e.pointerId)) {
      listEl.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    setDragPill(null);
  };

  const handlePointerUp: NonNullable<TabsPrimitive.List.Props["onPointerUp"]> = (e) => {
    onPointerUp?.(e);
    endDrag(e);
  };

  const handlePointerCancel: NonNullable<TabsPrimitive.List.Props["onPointerCancel"]> = (e) => {
    onPointerCancel?.(e);
    endDrag(e);
  };

  return (
    <TabsPrimitive.List
      ref={listRef}
      data-slot="tabs-list"
      data-variant={variant}
      data-draggable={isDraggable ? "" : undefined}
      data-dragging={dragPill ? "" : undefined}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      className={cn(
        tabsListVariants({ variant }),
        isDraggable && "touch-none select-none data-dragging:cursor-grabbing",
        className,
      )}
      {...props}
    >
      {isDraggable && (
        <TabsPrimitive.Indicator
          data-slot="tabs-indicator"
          style={
            dragPill
              ? {
                  transform: `translateX(${dragPill.left}px)`,
                  width: `${dragPill.width}px`,
                }
              : {
                  transform: "translateX(var(--active-tab-left))",
                  width: "var(--active-tab-width)",
                }
          }
          className={cn(
            "pointer-events-none absolute top-[3px] bottom-[3px] left-0 z-0 rounded-md border border-transparent bg-background shadow-sm dark:border-input dark:bg-input/30",
            dragPill
              ? "transition-[width] duration-150 ease-out"
              : "transition-[transform,width] duration-200 ease-out motion-reduce:transition-none",
          )}
        />
      )}
      {children}
    </TabsPrimitive.List>
  );
}

function TabsTrigger({ className, value, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      data-tab-value={value !== undefined ? String(value) : undefined}
      value={value}
      className={cn(
        "relative z-10 inline-flex h-[calc(100%-1px)] flex-1 items-center justify-center gap-1.5 rounded-md border border-transparent px-1.5 py-0.5 text-sm font-medium whitespace-nowrap text-foreground/60 transition-colors group-data-vertical/tabs:w-full group-data-vertical/tabs:justify-start hover:text-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 has-data-[icon=inline-end]:pr-1 has-data-[icon=inline-start]:pl-1 aria-disabled:pointer-events-none aria-disabled:opacity-50 dark:text-muted-foreground dark:hover:text-foreground group-data-[variant=default]/tabs-list:data-active:shadow-sm group-data-[variant=line]/tabs-list:data-active:shadow-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        "group-data-[variant=line]/tabs-list:bg-transparent group-data-[variant=line]/tabs-list:data-active:bg-transparent dark:group-data-[variant=line]/tabs-list:data-active:border-transparent dark:group-data-[variant=line]/tabs-list:data-active:bg-transparent",
        "data-active:bg-background data-active:text-foreground dark:data-active:border-input dark:data-active:bg-input/30 dark:data-active:text-foreground",
        // When TabsList is draggable, TabsIndicator renders the sliding active pill behind triggers
        "group-data-draggable/tabs-list:data-active:cursor-grab group-data-draggable/tabs-list:data-active:border-transparent group-data-draggable/tabs-list:data-active:bg-transparent group-data-draggable/tabs-list:data-active:shadow-none group-data-dragging/tabs-list:cursor-grabbing dark:group-data-draggable/tabs-list:data-active:border-transparent dark:group-data-draggable/tabs-list:data-active:bg-transparent",
        "after:absolute after:bg-foreground after:opacity-0 after:transition-opacity group-data-horizontal/tabs:after:inset-x-0 group-data-horizontal/tabs:after:bottom-[-5px] group-data-horizontal/tabs:after:h-0.5 group-data-vertical/tabs:after:inset-y-0 group-data-vertical/tabs:after:-right-1 group-data-vertical/tabs:after:w-0.5 group-data-[variant=line]/tabs-list:data-active:after:opacity-100",
        className,
      )}
      {...props}
    />
  );
}

function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return (
    <TabsPrimitive.Panel
      data-slot="tabs-content"
      className={cn("flex-1 text-sm outline-none", className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsTrigger, TabsContent, tabsListVariants };
