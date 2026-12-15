import { Activity } from "lucide-react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia } from "@/components/ui/empty";
import type { TrainingMetricPoint } from "@/lib/api";

interface LossChartProps {
  metrics: TrainingMetricPoint[];
  isRunning?: boolean;
}

const chartConfig = {
  loss: {
    label: "Loss",
    color: "#10b981",
  },
} satisfies ChartConfig;

export function LossChart({ metrics, isRunning = true }: LossChartProps) {
  if (metrics.length === 0) {
    return (
      <Empty className="h-48 border border-border bg-background/40 p-4">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Activity />
          </EmptyMedia>
          <EmptyDescription className="text-xs">
            {isRunning
              ? "Waiting for first loss telemetry point..."
              : "No loss metrics recorded for this run."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const losses = metrics.map((m) => m.loss);
  const minLoss = Math.min(...losses);
  const maxLoss = Math.max(...losses);
  const latest = metrics[metrics.length - 1];

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium">Training Loss Curve</span>
        <div className="flex items-center gap-3 tabular-nums text-muted-foreground">
          <span>Min: {minLoss.toFixed(4)}</span>
          <span>Max: {maxLoss.toFixed(4)}</span>
          <span className="font-semibold text-emerald-500 dark:text-emerald-400">
            Latest: {latest.loss.toFixed(4)}
          </span>
        </div>
      </div>

      <ChartContainer
        config={chartConfig}
        className="h-52 w-full rounded-lg border border-border/70 bg-background/60 p-2"
      >
        <AreaChart data={metrics} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="loss-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="var(--color-loss)" stopOpacity={0.35} />
              <stop offset="95%" stopColor="var(--color-loss)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} strokeDasharray="3 3" />
          <XAxis
            dataKey="step"
            tickLine={false}
            axisLine={false}
            tickMargin={6}
            tickFormatter={(v) => `${v}`}
          />
          <YAxis
            tickLine={false}
            axisLine={false}
            width={44}
            domain={["auto", "auto"]}
            tickFormatter={(v) => Number(v).toFixed(3)}
          />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(_, payload) => {
                  const pt = payload?.[0]?.payload as TrainingMetricPoint | undefined;
                  return pt ? `Step ${pt.step}` : "";
                }}
              />
            }
          />
          <Area
            type="monotone"
            dataKey="loss"
            stroke="var(--color-loss)"
            strokeWidth={2}
            fill="url(#loss-fill)"
            dot={metrics.length <= 40 ? { r: 2.5, fill: "#34d399" } : false}
            isAnimationActive={false}
          />
        </AreaChart>
      </ChartContainer>
    </div>
  );
}
