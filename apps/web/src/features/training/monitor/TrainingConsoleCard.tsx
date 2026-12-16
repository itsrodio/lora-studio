import { cn } from "cn";
import { Download, Terminal } from "lucide-react";
import { useEffect, useRef } from "react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from "@/components/ui/code-block";
import { resolveApiUrl, type TrainingJob } from "@/lib/api";
import { isErrorLogLine, logLineClass } from "./trainingMonitorHelpers";

interface TrainingConsoleCardProps {
  jobId: string;
  jobName: string;
  status: TrainingJob["status"];
  hasLog: boolean;
  logs: string[];
}

export function TrainingConsoleCard({
  jobId,
  jobName,
  status,
  hasLog,
  logs,
}: TrainingConsoleCardProps) {
  const logContainerRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    const el = logContainerRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [logs]);

  return (
    <CodeBlock size="sm" variant={status === "failed" ? "destructive" : "default"}>
      <CodeBlockHeader>
        <CodeBlockTitle className="flex items-center gap-2">
          <Terminal />
          <span>Trainer Output Stream</span>
          {logs.length > 0 && (
            <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px] tabular-nums">
              {logs.length} lines
            </Badge>
          )}
        </CodeBlockTitle>
        <CodeBlockActions>
          {hasLog && (
            <a
              href={resolveApiUrl(`/api/training/jobs/${jobId}/log`)}
              download={`${jobName}.log`}
              className={cn(
                buttonVariants({ size: "xs", variant: "ghost" }),
                "h-6 px-2 text-[11px]",
              )}
            >
              <Download className="size-3" />
              Log
            </a>
          )}
          {logs.length > 0 && <CodeBlockCopyButton value={logs.join("\n")} />}
        </CodeBlockActions>
      </CodeBlockHeader>
      <CodeBlockContent ref={logContainerRef} wrap lineNumbers className="max-h-72">
        {logs.length > 0 ? (
          logs.map((line, idx) => (
            <CodeBlockLine
              key={idx}
              variant={isErrorLogLine(line) ? "removed" : "default"}
              className={logLineClass(line)}
            >
              {line}
            </CodeBlockLine>
          ))
        ) : (
          <CodeBlockLine className="text-muted-foreground">
            No console output recorded for this session yet.
          </CodeBlockLine>
        )}
      </CodeBlockContent>
    </CodeBlock>
  );
}
