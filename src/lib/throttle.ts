"use client";
import { useEffect, useRef } from "react";

/**
 * Run `fn` at most once every `ms`, with one trailing run after a burst. Used where realtime events (fills, bot logs)
 * trigger refreshes: busy bots can emit many events a second, and each refresh is a full request.
 */
export function useThrottled(fn: () => void, ms = 2000) {
  const last = useRef(0), timer = useRef<ReturnType<typeof setTimeout> | null>(null), latest = useRef(fn);
  latest.current = fn;
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const ref = useRef(() => {
    const now = Date.now(), wait = ms - (now - last.current);
    if (wait <= 0) { last.current = now; latest.current(); return; }
    if (!timer.current) timer.current = setTimeout(() => { timer.current = null; last.current = Date.now(); latest.current(); }, wait);
  });
  return ref.current;
}
