import { useEffect, useRef, useState } from "react";

export type Link = "connecting" | "live" | "retrying";

/**
 * Keeps a server stream open while the component is mounted, reconnecting
 * after a second if it drops. `open` is called again whenever `deps` change.
 */
export function useStream<T>(
  open: (signal: AbortSignal) => AsyncIterable<T> | null,
  onItem: (item: T) => void,
  deps: unknown[],
): Link {
  const [link, setLink] = useState<Link>("connecting");
  const handler = useRef(onItem);
  handler.current = onItem;

  useEffect(() => {
    const abort = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      const stream = open(abort.signal);
      if (!stream) return;
      try {
        setLink("connecting");
        for await (const item of stream) {
          setLink("live");
          handler.current(item);
        }
      } catch {
        if (abort.signal.aborted) return;
      }
      if (!abort.signal.aborted) {
        setLink("retrying");
        retry = setTimeout(run, 1000);
      }
    };
    void run();
    return () => {
      abort.abort();
      clearTimeout(retry);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return link;
}

/** Calls `fn` now and every `ms` while mounted. */
export function usePoll(fn: () => void | Promise<void>, ms: number, deps: unknown[]): void {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    void latest.current();
    const id = setInterval(() => void latest.current(), ms);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
