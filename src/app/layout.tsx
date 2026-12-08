import type { Metadata, Viewport } from "next";
import { Inter, Cormorant_Garamond } from "next/font/google";
import "./globals.css";
import { RegisterSW } from "@/components/RegisterSW";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const serif = Cormorant_Garamond({ subsets: ["latin"], weight: ["500", "600"], style: ["italic", "normal"], variable: "--font-serif-display", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Merod — Unified trading", template: "%s · Merod" },
  description: "Trade stocks and crypto manually, by prompt, with shortcut buttons, or with fleets of AI agents.",
  applicationName: "Merod",
  // iPhone: Add to Home Screen opens Merod full-screen with its own icon and name.
  appleWebApp: { capable: true, title: "Merod", statusBarStyle: "black" },
  icons: { apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }] },
  formatDetection: { telephone: false },
  other: { "apple-mobile-web-app-capable": "yes" },
};
// maximumScale 1: no zoom jump when tapping into a box on iPhone (pinch-zoom still works in Safari's accessibility settings).
export const viewport: Viewport = { themeColor: "#0a0908", width: "device-width", initialScale: 1, maximumScale: 1 };

const themeScript = `try{var t=localStorage.getItem('merod-theme');if(t)document.documentElement.dataset.theme=t;}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${serif.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body className="min-h-screen">{children}<RegisterSW /></body>
    </html>
  );
}
