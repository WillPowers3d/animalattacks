import type { Metadata } from "next";
import localFont from "next/font/local";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import "./globals.css";

const display = localFont({
  src: [
    { path: "../fonts/source-serif-4-latin-400.woff2", weight: "400", style: "normal" },
    { path: "../fonts/source-serif-4-latin-600.woff2", weight: "600", style: "normal" },
    { path: "../fonts/source-serif-4-latin-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-display",
  display: "swap",
});
const sans = localFont({
  src: [
    { path: "../fonts/source-sans-3-latin-400.woff2", weight: "400", style: "normal" },
    { path: "../fonts/source-sans-3-latin-600.woff2", weight: "600", style: "normal" },
    { path: "../fonts/source-sans-3-latin-700.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-sans",
  display: "swap",
});
const mono = localFont({
  src: [
    { path: "../fonts/ibm-plex-mono-latin-400.woff2", weight: "400", style: "normal" },
    { path: "../fonts/ibm-plex-mono-latin-500.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: {
    default: "North American Animal Attack Tracker",
    template: "%s · Animal Attack Tracker",
  },
  description:
    "Public tracker of North American bear, mountain lion, elk, and moose incidents — including Dean Weingarten / Ammoland documented handgun defenses against bears.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`}>
      <body className="font-sans antialiased">
        <SiteHeader />
        <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
        <SiteFooter />
      </body>
    </html>
  );
}
