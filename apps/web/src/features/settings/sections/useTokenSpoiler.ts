import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AUTO_HIDE_AFTER_COPY_MS, AUTO_HIDE_REVEALED_MS } from "./settings-helpers";

interface UseTokenSpoilerOptions {
  fetchToken: () => Promise<string | null>;
  copiedToast?: string;
}

export function useTokenSpoiler({
  fetchToken,
  copiedToast = "API token copied",
}: UseTokenSpoilerOptions) {
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [copied, setCopied] = useState(false);

  const fetchTokenRef = useRef(fetchToken);
  const copyTimerRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    fetchTokenRef.current = fetchToken;
  });

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(
    (delayMs: number) => {
      clearHideTimer();
      hideTimerRef.current = window.setTimeout(() => {
        setRevealed(false);
        setCopied(false);
        hideTimerRef.current = null;
      }, delayMs);
    },
    [clearHideTimer],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      clearHideTimer();
    };
  }, [clearHideTimer]);

  const reset = useCallback(() => {
    clearHideTimer();
    setRevealedToken(null);
    setRevealed(false);
    setCopied(false);
  }, [clearHideTimer]);

  const prime = useCallback(
    (token: string | null) => {
      clearHideTimer();
      setRevealedToken(token);
      setRevealed(false);
      setCopied(false);
    },
    [clearHideTimer],
  );

  const handleReveal = async () => {
    if (revealed || revealing) return;
    if (revealedToken) {
      setRevealed(true);
      scheduleHide(AUTO_HIDE_REVEALED_MS);
      return;
    }
    setRevealing(true);
    try {
      const value = await fetchTokenRef.current();
      if (!mountedRef.current) return;
      if (value) {
        setRevealedToken(value);
        setRevealed(true);
        scheduleHide(AUTO_HIDE_REVEALED_MS);
      } else {
        toast.error("No saved token available to reveal");
      }
    } catch (err) {
      if (!mountedRef.current) return;
      toast.error(err instanceof Error ? err.message : "Failed to reveal token");
    } finally {
      if (mountedRef.current) setRevealing(false);
    }
  };

  const handleCopy = async () => {
    if (!revealedToken) return;
    try {
      await navigator.clipboard.writeText(revealedToken);
      setCopied(true);
      toast.success(copiedToast);
      scheduleHide(AUTO_HIDE_AFTER_COPY_MS);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
      }, 2000);
    } catch {
      toast.error("Failed to copy token to clipboard");
    }
  };

  return {
    revealedToken,
    revealed,
    copied,
    reset,
    prime,
    handleReveal,
    handleCopy,
  };
}
