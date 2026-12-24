"use server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { HONEYPOT_FIELD, MAX_BODY_BYTES, MESSAGES, clientBucket, issueFormToken, type Enquiry, type EnquiryFormState, type EnquiryResult } from "@/lib/enquiry";
import { enquirySecret, submitEnquiry } from "@/lib/enquiry-server";

/**
 * PUBLIC: nobody is signed in here, and nothing reads a session. Every rule is in lib/enquiry.ts; this only reads the request and answers.
 * Nothing the visitor typed ever goes into a URL: success redirects to a fixed page, errors come back as form state.
 */
const text = (v: FormDataEntryValue | null) => (typeof v === "string" ? v.slice(0, 10_000) : "");

export async function sendEnquiry(_prev: EnquiryFormState, formData: FormData): Promise<EnquiryFormState> {
  const values: Enquiry = { name: text(formData.get("name")), organisation: text(formData.get("organisation")), email: text(formData.get("email")), phone: text(formData.get("phone")), message: text(formData.get("message")) };
  const token = text(formData.get("token"));
  const fail = (error: string, field: keyof Enquiry | null, fresh: boolean): EnquiryFormState => {
    let next: string | null = null;
    if (fresh) { try { next = issueFormToken(enquirySecret(), new Date()); } catch { next = null; } }
    return { error, field, token: next, values };
  };

  const h = await headers();
  if (Number(h.get("content-length") ?? 0) > MAX_BODY_BYTES) return fail(MESSAGES.tooBig, "message", false);

  let outcome: EnquiryResult;
  try {
    outcome = await submitEnquiry({
      fields: values, token, honeypot: text(formData.get(HONEYPOT_FIELD)),
      ipBucket: clientBucket(h.get("x-forwarded-for"), h.get("x-real-ip")),
    });
  } catch (e) {
    console.error("sendEnquiry failed", e instanceof Error ? e.message : e);
    return fail(MESSAGES.failed, null, false);
  }
  if (outcome.kind === "accepted" || outcome.kind === "silent") redirect("/enquiry/thanks");
  if (outcome.kind === "unavailable") return fail(MESSAGES.unavailable, null, false);
  return fail(outcome.message, outcome.field ?? null, !!outcome.freshToken);
}
