// Display-only choices for the response plots, kept in this browser: they never
// change the recording or the amplifier.
import { useEffect, useState } from "react";

/** Full-scale choices, ± µV at the electrodes. */
export const SCALES_UV = [5, 10, 20, 50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000];

export const uv = (v: number) => (Math.abs(v) >= 1000 ? `${+(v / 1000).toFixed(2)} mV` : `${+v.toFixed(1)} µV`);

const listeners = new Map<string, Set<() => void>>();

/** A per-viewer display choice, kept in this browser and shared by every component that reads the same key. */
export function useStored<T>(key: string, initial: T): [T, (v: T) => void] {
  const read = (): T => {
    try {
      const s = localStorage.getItem(key);
      return s === null ? initial : (JSON.parse(s) as T);
    } catch { return initial; }
  };
  const [value, setValue] = useState<T>(read);
  useEffect(() => {
    const on = () => setValue(read());
    const set = listeners.get(key) ?? new Set();
    set.add(on);
    listeners.set(key, set);
    return () => { set.delete(on); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return [value, (v: T) => {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* not kept: fine */ }
    setValue(v);
    listeners.get(key)?.forEach((f) => f());
  }];
}

/** Default scale for a channel before the operator picks one. */
export const defaultScale = (channelId: string) => (channelId.startsWith("cmap") ? 5_000 : channelId.startsWith("snap") ? 20 : 100);
export const useScale = (channelId: string) => useStored(`response.scale.${channelId}`, defaultScale(channelId));
export const useDcOff = (channelId: string) => useStored(`response.dcoff.${channelId}`, false);
/** The activation curve shows the trials after this trial number; clearing it moves it to the latest trial. Display
 * only: the trials stay recorded. Per session and channel. */
export const useActivationFrom = (sessionId: string, channelId: string) => useStored(`activation.from.${sessionId}.${channelId}`, 0);
