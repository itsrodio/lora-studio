import type { DetectedHostUrl, HostAccessStatusResponse } from "@/lib/api";
import { isTauriRuntime } from "@/lib/backend-lifecycle";

export interface RemotePairingBundle {
  v: 1;
  url: string;
  token?: string;
  name?: string;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const PRIORITY_CLOUD_SOURCES = new Set(["runpod", "vastai", "hf_spaces", "tailscale"]);

function getCurrentBrowserUrl(): string | null {
  if (isTauriRuntime() || import.meta.env.DEV) return null;
  const { protocol, origin } = window.location;
  if (protocol !== "http:" && protocol !== "https:") return null;
  return origin.replace(/\/+$/, "");
}

export function suggestHostUrl(status: HostAccessStatusResponse): string {
  if (status.suggested_url_source === "env" && status.suggested_url) {
    return status.suggested_url;
  }
  const browserUrl = getCurrentBrowserUrl();
  if (browserUrl && !LOOPBACK_HOSTS.has(window.location.hostname)) {
    return browserUrl;
  }
  if (
    status.suggested_url_source &&
    PRIORITY_CLOUD_SOURCES.has(status.suggested_url_source) &&
    status.suggested_url
  ) {
    return status.suggested_url;
  }
  if (browserUrl) {
    return browserUrl;
  }
  return status.suggested_url || `http://127.0.0.1:${status.default_port || 8420}`;
}

export function buildQuickPickUrls(status: HostAccessStatusResponse | null): DetectedHostUrl[] {
  const list: DetectedHostUrl[] = [...(status?.detected_urls ?? [])];
  const browserUrl = getCurrentBrowserUrl();
  if (browserUrl && !list.some((item) => item.url === browserUrl)) {
    list.push({ url: browserUrl, source: "loopback", label: "Current Browser URL" });
  }
  return list;
}

const PAIRING_PREFIX = "lorastudio-remote:v1:";
const PAIRING_URI_PREFIX = "lorastudio://connect";

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(encoded: string): string {
  const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + padding);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function validatePairingBundle(raw: unknown): RemotePairingBundle {
  if (!raw || typeof raw !== "object") {
    throw new Error("Pairing payload must be a JSON object.");
  }
  const obj = raw as Record<string, unknown>;
  const rawUrl = typeof obj.url === "string" ? obj.url.trim().replace(/\/+$/, "") : "";
  if (!rawUrl || (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://"))) {
    throw new Error("Pairing config must include a valid http:// or https:// URL.");
  }
  const token = typeof obj.token === "string" && obj.token.trim() ? obj.token.trim() : undefined;
  const name = typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : undefined;
  return { v: 1, url: rawUrl, ...(token ? { token } : {}), ...(name ? { name } : {}) };
}

export function encodePairingCode(bundle: RemotePairingBundle): string {
  const clean = validatePairingBundle(bundle);
  return `${PAIRING_PREFIX}${toBase64Url(JSON.stringify(clean))}`;
}

export function parsePairingInput(raw: string): RemotePairingBundle {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Paste a pairing code, config JSON, or connection URI first.");
  }

  if (trimmed.startsWith(PAIRING_PREFIX)) {
    const encoded = trimmed.slice(PAIRING_PREFIX.length).trim();
    const decoded = fromBase64Url(encoded);
    return validatePairingBundle(JSON.parse(decoded));
  }

  if (trimmed.startsWith(PAIRING_URI_PREFIX)) {
    const parsed = new URL(trimmed);
    const url = parsed.searchParams.get("url") ?? "";
    const token = parsed.searchParams.get("token") ?? undefined;
    const name = parsed.searchParams.get("name") ?? undefined;
    return validatePairingBundle({ v: 1, url, token, name });
  }

  if (trimmed.startsWith("{")) {
    return validatePairingBundle(JSON.parse(trimmed));
  }

  throw new Error(
    'Unrecognized pairing format. Expected "lorastudio-remote:v1:..." code or .json config.',
  );
}

export function downloadPairingFile(bundle: RemotePairingBundle): string {
  const clean = validatePairingBundle(bundle);
  const slugBase = (clean.name || "lora-studio-remote")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const filename = `${slugBase || "lora-studio-remote"}.lorastudio-remote.json`;
  const blob = new Blob([`${JSON.stringify(clean, null, 2)}\n`], {
    type: "application/json",
  });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
  return filename;
}

export function formatMaskedRemoteToken(preview: string | null | undefined): string {
  const trimmed = preview?.trim();
  if (!trimmed) {
    return "lsr_xxxxxxxxxxxxxxxxxxxxxxxxxxxx";
  }
  if (trimmed.includes("…") || trimmed.includes("...")) {
    return trimmed.replace(/…|\.{3}/, "xxxxxxxxxxxxxxxxxxxxxxxx");
  }
  return trimmed;
}
