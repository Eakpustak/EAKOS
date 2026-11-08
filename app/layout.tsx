import "./globals.css";
import type { Metadata } from "next";
import { ActivityIndicator } from "@/lib/activity";

export const metadata: Metadata = { title: { default: "EAK PUSTAK Workspace", template: "%s · EAK PUSTAK" }, description: "Company workspace for tasks and coordination." };

// Applies a remembered light/dark choice before first paint so the page never flashes the wrong theme.
const themeScript = `try{var t=localStorage.getItem("eakos-theme");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body>{children}<ActivityIndicator /></body>
    </html>
  );
}
