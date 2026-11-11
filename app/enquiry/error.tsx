"use client";
import { AlertTriangle } from "lucide-react";

export default function EnquiryError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="auth" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
      <main className="auth-main" id="main">
        <div className="auth-card">
          <h1><AlertTriangle className="ic" aria-hidden="true" /> Something went wrong</h1>
          <p role="alert">The enquiry form could not be loaded. Nothing was sent.</p>
          <button onClick={reset}>Try again</button>
        </div>
      </main>
    </div>
  );
}
