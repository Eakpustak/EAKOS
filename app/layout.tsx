import "./globals.css";
import type { Metadata } from "next";
import { NavProgress } from "@/lib/nav-progress";

export const metadata: Metadata = { title: { default: "EAK PUSTAK Workspace", template: "%s · EAK PUSTAK" }, description: "Company workspace for tasks and coordination." };

// Applies a remembered light/dark choice before first paint so the page never flashes the wrong theme.
const themeScript = `try{var t=localStorage.getItem("eakos-theme");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body><NavProgress />{children}</body>
    </html>
  );
}
