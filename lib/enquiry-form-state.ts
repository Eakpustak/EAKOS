/**
 * V3 slice 5.1: the parts of the enquiry form the BROWSER needs. No imports on purpose: lib/enquiry.ts pulls in node:crypto, node:net and
 * zod, which must never be bundled into the client. tests/enquiry.test.ts fails if the form component imports anything else from lib/enquiry.
 */
export const HONEYPOT_FIELD = "fax_extension";
export const FIELD_MAX = { name: 120, organisation: 200, email: 254, phone: 25, message: 2000 } as const;

export type Enquiry = { name: string; organisation: string; email: string; phone: string; message: string };

export type EnquiryFormState = {
  error: string | null;
  field: keyof Enquiry | null;
  /** A fresh token, only when the old one is no longer usable. */
  token: string | null;
  /** The visitor's own input, returned to the same visitor so a recoverable error does not make them retype. */
  values: Enquiry;
};
export const EMPTY_VALUES: Enquiry = { name: "", organisation: "", email: "", phone: "", message: "" };
export const INITIAL_FORM_STATE: EnquiryFormState = { error: null, field: null, token: null, values: EMPTY_VALUES };
