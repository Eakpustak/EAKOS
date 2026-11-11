import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";

// PUBLIC and static. It shows nothing the visitor sent, and the address carries nothing (RULES 3).
export const metadata: Metadata = { title: "Enquiry sent", robots: { index: false, follow: false } };

export default function EnquiryThanksPage() {
  return (
    <div className="auth" style={{ gridTemplateColumns: "minmax(0, 1fr)" }}>
      <main className="auth-main" id="main">
        <div className="auth-card">
          <div className="alert ok" role="status"><CheckCircle2 className="ic" aria-hidden="true" /><span>Thank you. Your enquiry has been sent to our sales team.</span></div>
          <h1>Enquiry sent</h1>
          <p className="sub">We will reply to the email address you gave. If you need to add something, you can send another enquiry.</p>
          <Link href="/enquiry">Send another enquiry</Link>
        </div>
      </main>
    </div>
  );
}
