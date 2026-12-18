import { useCallback, useEffect, useRef, useState } from "react";
import { api, type RemoteServerConfigResponse, type RemoteServerProbeResponse } from "@/lib/api";

const REMOTE_STATUS_EVENT = "lora-studio:remote-server-changed";

export function notifyRemoteServerChanged(): void {
  window.dispatchEvent(new CustomEvent(REMOTE_STATUS_EVENT));
}

export interface RemoteServerStatusState {
  config: RemoteServerConfigResponse | null;
  probe: RemoteServerProbeResponse | null;
  probing: boolean;
  refresh: () => Promise<void>;
}

export function useRemoteServerStatus(
  backendReady: boolean,
  settingsVersion = 0,
): RemoteServerStatusState {
  const [config, setConfig] = useState<RemoteServerConfigResponse | null>(null);
  const [probe, setProbe] = useState<RemoteServerProbeResponse | null>(null);
  const [probing, setProbing] = useState(false);
  const seqRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!backendReady) return;
    const seq = ++seqRef.current;
    setProbing(true);
    try {
      const cfg = await api.getRemoteServerConfig();
      if (seq !== seqRef.current) return;
      setConfig(cfg);
      if (cfg.enabled && cfg.url) {
        const res = await api.probeRemoteServer({}).catch(() => null);
        if (seq !== seqRef.current) return;
        setProbe(res);
      } else {
        setProbe(null);
      }
    } catch {
      // handled silently for passive status observers
    } finally {
      if (seq === seqRef.current) {
        setProbing(false);
      }
    }
  }, [backendReady]);

  useEffect(() => {
    if (!backendReady) return;
    const timer = window.setTimeout(() => {
      void refresh();
    }, 0);
    const onChanged = () => {
      void refresh();
    };
    window.addEventListener(REMOTE_STATUS_EVENT, onChanged);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(REMOTE_STATUS_EVENT, onChanged);
    };
  }, [backendReady, refresh, settingsVersion]);

  return { config, probe, probing, refresh };
}
