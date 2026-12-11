import type { CSSProperties, ReactNode } from "react";
import type { Template } from "./doc-template";
import { PRINT_BOX, fitLogo, logoVersion } from "./doc-logo";

/** Header of a printed document: company details on the left, what the document is on the right. The accent is a validated #RRGGBB. */
export function Letterhead({ t, children }: { t: Template; children: ReactNode }) {
  const line = [t.email, t.phone].filter(Boolean).join(" · ");
  const logo = t.logo ? fitLogo(t.logo.width, t.logo.height, PRINT_BOX) : null;
  return (
    <header className="invoice-head" style={{ borderBottomColor: t.accentColor } as CSSProperties}>
      <div>
        {t.logo && logo && (
          // Plain <img>: the file is served by an authenticated route and must print as-is. Width and height are set so the page does not shift while it loads.
          <img src={`/api/template-logo?v=${logoVersion(t.logo)}`} alt={`${t.companyName} logo`} width={logo.w} height={logo.h} className="invoice-logo" />
        )}
        <h1 style={{ color: t.accentColor }}>{t.companyName}</h1>
        {t.tagline && <div>{t.tagline}</div>}
        {t.address && <div style={{ whiteSpace: "pre-line" }}>{t.address}</div>}
        {line && <div>{line}</div>}
        {t.taxId && <div>{t.gst ? "GSTIN" : "Tax no."} {t.taxId}</div>}
      </div>
      <div style={{ textAlign: "right" }}>{children}</div>
    </header>
  );
}

/** Payment details (invoices) and the footer line. Nothing renders for an empty field. */
export function DocFooter({ t, payment }: { t: Template; payment?: boolean }) {
  return (
    <>
      {payment && t.paymentInfo && <p style={{ whiteSpace: "pre-line", marginTop: "1.5rem" }}><b>Payment information</b><br />{t.paymentInfo}</p>}
      {t.footerText && <p className="invoice-foot" style={{ whiteSpace: "pre-line", borderTopColor: t.accentColor } as CSSProperties}>{t.footerText}</p>}
    </>
  );
}
