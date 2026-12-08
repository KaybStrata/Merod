"use client";
import { useEffect } from "react";

/** Registers Merod's service worker (app install + offline screen). Production only, so local development isn't cached. */
export function RegisterSW() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
  }, []);
  return null;
}
