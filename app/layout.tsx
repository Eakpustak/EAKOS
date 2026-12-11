import "./globals.css";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { NavProgress } from "@/lib/nav-progress";

// Fonts ship with the app (app/fonts, SIL Open Font License, from Fontsource), so the build never downloads from Google
// Fonts: that download broke CI builds. Variable fonts: one file covers every weight. Manrope = headings and numbers, Inter = body.
const inter = localFont({ src: "./fonts/inter-latin.woff2", variable: "--font-inter", display: "swap", weight: "100 900" });
const manrope = localFont({ src: "./fonts/manrope-latin.woff2", variable: "--font-manrope", display: "swap", weight: "200 800" });

export const metadata: Metadata = { title: { default: "EAK PUSTAK Workspace", template: "%s · EAK PUSTAK" }, description: "Company workspace for tasks and coordination." };
/** Deep Navy: colours the browser bar on phones. */
export const viewport: Viewport = { themeColor: "#0a1f44" };

// Applies a remembered light/dark choice before first paint so the page never flashes the wrong theme.
const themeScript = `try{var t=localStorage.getItem("eakos-theme");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${manrope.variable}`} suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body><NavProgress />{children}</body>
    </html>
  );
}
