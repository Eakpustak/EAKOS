import type { Metadata } from "next";
import { ShieldCheck, Mail, Users } from "lucide-react";
import { issueFormToken } from "@/lib/enquiry";
import { enquirySecret } from "@/lib/enquiry-server";
import { EnquiryForm } from "./enquiry-form";

// PUBLIC page (middleware.ts lets /enquiry through). Rendered per request: the form token carries the time it was issued.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Send an enquiry" };

export default function EnquiryPage() {
  const token = issueFormToken(enquirySecret(), new Date());
  return (
    <div className="auth">
      <aside className="auth-aside">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">EP</span>
          <span className="brand-name">EAK PUSTAK<small>Enquiries</small></span>
        </div>
        <div>
          <h2>Tell us what you need.</h2>
          <ul>
            <li><Users className="ic" aria-hidden="true" />Your enquiry goes to our sales team</li>
            <li><Mail className="ic" aria-hidden="true" />We reply to the email address you give</li>
            <li><ShieldCheck className="ic" aria-hidden="true" />We use your details only to answer you</li>
          </ul>
        </div>
        <small>© EAK PUSTAK</small>
      </aside>
      <main className="auth-main" id="main">
        <div className="auth-card">
          <h1>Send an enquiry</h1>
          <p className="sub">Fields marked * are required.</p>
          <EnquiryForm initialToken={token} />
        </div>
      </main>
    </div>
  );
}
