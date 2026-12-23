"use client";
import { useActionState } from "react";
import { AlertCircle } from "lucide-react";
import { SubmitButton } from "@/lib/submit-button";
import { FIELD_MAX, HONEYPOT_FIELD, INITIAL_FORM_STATE, type Enquiry } from "@/lib/enquiry-form-state";
import { sendEnquiry } from "./actions";

export function EnquiryForm({ initialToken }: { initialToken: string }) {
  const [state, action] = useActionState(sendEnquiry, INITIAL_FORM_STATE);
  const v = state.values;
  const bad = (f: keyof Enquiry) => (state.error && state.field === f ? true : undefined);
  const hint = (f: keyof Enquiry) => (bad(f) ? "enquiry-error" : undefined);
  return (
    <form action={action}>
      {state.error && (
        <div className="alert err" role="alert" id="enquiry-error"><AlertCircle className="ic" aria-hidden="true" /><span>{state.error}</span></div>
      )}
      {/* A new token replaces the old one only when the old one stopped working; changing `key` makes React use the new value. */}
      <input type="hidden" name="token" value={state.token ?? initialToken} key={state.token ?? initialToken} readOnly />
      {/* Decoy for bots. Positioned off-screen, not removed from the page, hidden from assistive technology, skipped by Tab. A person never fills it. */}
      <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", width: "1px", height: "1px", overflow: "hidden" }}>
        <label htmlFor="enq-hp">Leave this field empty</label>
        <input id="enq-hp" name={HONEYPOT_FIELD} type="text" tabIndex={-1} autoComplete="off" defaultValue="" />
      </div>
      <div className="field">
        <label htmlFor="enq-name">Your name *</label>
        <input id="enq-name" name="name" required maxLength={FIELD_MAX.name} autoComplete="name" defaultValue={v.name} aria-invalid={bad("name")} aria-describedby={hint("name")} autoFocus />
      </div>
      <div className="field">
        <label htmlFor="enq-org">Organisation</label>
        <input id="enq-org" name="organisation" maxLength={FIELD_MAX.organisation} autoComplete="organization" defaultValue={v.organisation} aria-invalid={bad("organisation")} aria-describedby={hint("organisation")} />
      </div>
      <div className="field">
        <label htmlFor="enq-email">Email *</label>
        <input id="enq-email" name="email" type="email" required maxLength={FIELD_MAX.email} autoComplete="email" defaultValue={v.email} aria-invalid={bad("email")} aria-describedby={hint("email")} />
      </div>
      <div className="field">
        <label htmlFor="enq-phone">Phone</label>
        <input id="enq-phone" name="phone" type="tel" maxLength={FIELD_MAX.phone} autoComplete="tel" defaultValue={v.phone} aria-invalid={bad("phone")} aria-describedby={hint("phone")} />
      </div>
      <div className="field">
        <label htmlFor="enq-message">How can we help? *</label>
        <textarea id="enq-message" name="message" required rows={6} maxLength={FIELD_MAX.message} defaultValue={v.message} aria-invalid={bad("message")} aria-describedby={hint("message")} />
      </div>
      <SubmitButton pendingLabel="Sending…">Send enquiry</SubmitButton>
    </form>
  );
}
