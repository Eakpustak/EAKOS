import { pdfDisposition } from "./pdf-model";

/** Response headers for a generated PDF. The file is private business data: never cached, never sniffed, never scriptable. */
export function pdfHeaders(number: string, byteLength: number): Record<string, string> {
  return {
    "Content-Type": "application/pdf",
    "Content-Length": String(byteLength),
    "Content-Disposition": pdfDisposition(number),
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": "private, no-store",
  };
}

export const pdfNotFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
export const pdfFailed = () => new Response("The PDF could not be created.", { status: 500, headers: { "Cache-Control": "no-store" } });
