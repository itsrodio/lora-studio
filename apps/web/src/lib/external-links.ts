import { useEffect } from "react";
import { toast } from "sonner";
import { getApiBaseUrl } from "@/lib/api";
import { isTauriRuntime } from "@/lib/backend-lifecycle";

function resolveApiOrigin(): string | null {
  const apiBase = getApiBaseUrl();
  if (!apiBase) return null;
  try {
    return new URL(apiBase, window.location.href).origin;
  } catch {
    return null;
  }
}

export function resolveExternalHref(anchor: HTMLAnchorElement): string | null {
  if (anchor.hasAttribute("download")) return null;

  const rawHref = anchor.getAttribute("href")?.trim();
  if (!rawHref || rawHref.startsWith("#")) return null;

  let parsed: URL;
  try {
    parsed = new URL(anchor.href, window.location.href);
  } catch {
    return null;
  }

  if (parsed.protocol === "mailto:") {
    return parsed.href;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  if (parsed.origin === window.location.origin) {
    return null;
  }

  const apiOrigin = resolveApiOrigin();
  if (apiOrigin && parsed.origin === apiOrigin) {
    return null;
  }

  return parsed.href;
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriRuntime()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
    return;
  }

  window.open(url, "_blank", "noopener,noreferrer");
}

function findAnchorFromEventTarget(target: EventTarget | null): HTMLAnchorElement | null {
  const element =
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  return element?.closest<HTMLAnchorElement>("a[href]") ?? null;
}

/**
 * Intercepts external link clicks when running inside Tauri so they open
 * in the system default browser via `tauri-plugin-opener` instead of being
 * blocked or navigating inside the webview.
 */
export function useTauriExternalLinks(): void {
  useEffect(() => {
    if (!isTauriRuntime()) return;

    const handleExternalNavigation = (event: MouseEvent, expectedButton: number) => {
      if (event.defaultPrevented || event.button !== expectedButton) return;

      const anchor = findAnchorFromEventTarget(event.target);
      if (!anchor) return;

      const externalUrl = resolveExternalHref(anchor);
      if (!externalUrl) return;

      event.preventDefault();
      void openExternalUrl(externalUrl).catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        toast.error("Failed to open link", {
          description: message || externalUrl,
        });
      });
    };

    const onClick = (event: MouseEvent) => handleExternalNavigation(event, 0);
    const onAuxClick = (event: MouseEvent) => handleExternalNavigation(event, 1);

    document.addEventListener("click", onClick);
    document.addEventListener("auxclick", onAuxClick);

    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("auxclick", onAuxClick);
    };
  }, []);
}
