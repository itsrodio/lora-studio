let apiBaseUrl =
  import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? "http://127.0.0.1:8000" : "");

const API_TOKEN_STORAGE_KEY = "lora_studio_api_token";
export const API_UNAUTHORIZED_EVENT = "lora-studio:unauthorized";

function notifyUnauthorized(path: string): void {
  if (typeof window === "undefined" || path === "/api/auth/session") {
    return;
  }
  window.dispatchEvent(new CustomEvent(API_UNAUTHORIZED_EVENT));
}

export type UploadFileEntry = FileList | File[] | Array<{ file: File; relativePath?: string }>;

export function getApiAuthToken(): string | null {
  try {
    const raw = window.localStorage.getItem(API_TOKEN_STORAGE_KEY)?.trim();
    return raw || null;
  } catch {
    return null;
  }
}

export function setApiAuthToken(token: string | null): void {
  try {
    const trimmed = token?.trim();
    if (trimmed) {
      window.localStorage.setItem(API_TOKEN_STORAGE_KEY, trimmed);
    } else {
      window.localStorage.removeItem(API_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage quota/privacy mode failures
  }
}

export function setApiBaseUrl(url: string): void {
  apiBaseUrl = url.replace(/\/+$/, "");
}

export function getApiBaseUrl(): string {
  return apiBaseUrl;
}

export function resolveApiUrl(path: string): string {
  if (path.startsWith("http://") || path.startsWith("https://")) {
    return path;
  }
  return `${apiBaseUrl}${path}`;
}

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

export async function parseErrorDetail(response: Response): Promise<string> {
  const fallback = `HTTP ${response.status}`;
  try {
    const data = (await response.json()) as {
      detail?: string | Array<{ msg?: string; loc?: Array<string | number> }>;
    };
    if (typeof data.detail === "string" && data.detail.trim()) {
      return data.detail;
    }
    if (Array.isArray(data.detail) && data.detail.length > 0) {
      const messages = data.detail
        .map((entry) => {
          const msg = typeof entry?.msg === "string" ? entry.msg : "";
          const field = Array.isArray(entry?.loc) ? entry.loc[entry.loc.length - 1] : undefined;
          return field && msg ? `${String(field)}: ${msg}` : msg;
        })
        .filter(Boolean);
      if (messages.length > 0) {
        return messages.join("; ");
      }
    }
  } catch {
    // keep status fallback
  }
  return fallback;
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getApiAuthToken();
  const response = await fetch(resolveApiUrl(path), {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });

  if (!response.ok) {
    if (response.status === 401) {
      notifyUnauthorized(path);
    }
    throw new ApiError(response.status, await parseErrorDetail(response));
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export async function downloadBlobResponse(
  path: string,
  body: unknown,
  fallbackFilename: string,
): Promise<{ filename: string; size: number }> {
  const token = getApiAuthToken();
  const response = await fetch(resolveApiUrl(path), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    if (response.status === 401) {
      notifyUnauthorized(path);
    }
    throw new ApiError(response.status, await parseErrorDetail(response));
  }
  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename\*?=(?:UTF-8''|")?([^";\n]+)/i.exec(disposition);
  let filename = fallbackFilename;
  if (match?.[1]) {
    const rawName = match[1].replace(/"/g, "").trim();
    try {
      filename = decodeURIComponent(rawName);
    } catch {
      filename = rawName;
    }
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { filename, size: blob.size };
}

export function buildUploadFormData(files: UploadFileEntry, name?: string): FormData {
  const formData = new FormData();
  const list = files instanceof FileList ? Array.from(files) : files;
  for (const entry of list) {
    if (entry instanceof File) {
      formData.append("files", entry, entry.webkitRelativePath || entry.name);
    } else {
      formData.append("files", entry.file, entry.relativePath || entry.file.name);
    }
  }
  if (name && name.trim()) {
    formData.append("name", name.trim());
  }
  return formData;
}
