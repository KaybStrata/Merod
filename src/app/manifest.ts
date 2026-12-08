import type { MetadataRoute } from "next";

/** Merod as an app: Add to Home Screen on iPhone (Safari → Share → Add to Home Screen) or Install on Android/desktop. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Merod",
    short_name: "Merod",
    description: "Trade stocks and crypto manually, by prompt, with shortcut buttons, or with fleets of AI agents.",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#0a0908",
    theme_color: "#0a0908",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
