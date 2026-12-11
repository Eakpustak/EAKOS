import "./globals.css";
import type { Metadata, Viewport } from "next";
import { Inter, Manrope } from "next/font/google";
import { NavProgress } from "@/lib/nav-progress";

// Self-hosted at build time by next/font: no runtime request to Google, no layout shift. Manrope = headings and numbers, Inter = body.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const manrope = Manrope({ subsets: ["latin"], variable: "--font-manrope", display: "swap", weight: ["600", "700", "800"] });

export const metadata: Metadata = { title: { default: "EAK PUSTAK Workspace", template: "%s · EAK PUSTAK" }, description: "Company workspace for tasks and coordination." };
/** Logo navy: colours the browser bar on phones. */
export const viewport: Viewport = { themeColor: "#04347e" };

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
