import { CURRENCIES, formatMoney, isCurrency } from "./expenses";
import { HOLDABLE_STAGES, isOpenStage } from "./lead-stages";
import { parseDueDate } from "./tasks";

/**
 * What Sales expects a deal to be worth and when it should close. Pure: no database, no session.
 * An estimate, never an invoice amount: quotations and invoices keep their own figures. Integer minor units, like all money here.
 * Only people who can open the lead see it. The management pipeline summary stays counts only.
 */
export const DEAL_CURRENCIES = CURRENCIES;
/** 2 crore (20,000,000.00): fits the database's integer, and is far above the limit for a single expense. */
export const MAX_DEAL_MINOR = 2_000_000_000;

/** The estimate matters until the deal is won or closed; a deal paused before it was won keeps it editable. */
export const canForecast = (l: { stage: string; heldFromStage?: string | null }) =>
  isOpenStage(l.stage) || (l.stage === "ON_HOLD" && (HOLDABLE_STAGES as string[]).includes(l.heldFromStage ?? "") && isOpenStage(l.heldFromStage ?? ""));

export type Forecast = { valueMinor: number | null; valueCurrency: string | null; expectedCloseOn: Date | null };
export type ForecastResult = { ok: true; value: Forecast } | { ok: false; field: string; message: string };

/** `current` lets a date that has since passed be saved again unchanged. */
export function parseForecast(i: { value: string; currency: string; expectedCloseOn: string }, today: string, current: Date | null): ForecastResult {
  const value = i.value.trim().replace(/,/g, "");
  let valueMinor: number | null = null;
  if (value) {
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(value)) return { ok: false, field: "value", message: "Enter the value as a number with at most two decimals, for example 250000." };
    const [whole, frac = ""] = value.split(".");
    valueMinor = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
    if (valueMinor <= 0) return { ok: false, field: "value", message: "The value must be more than zero. Leave it empty if you do not know it." };
    if (valueMinor > MAX_DEAL_MINOR) return { ok: false, field: "value", message: "The value is above the limit of 20,000,000.00." };
    if (!isCurrency(i.currency)) return { ok: false, field: "currency", message: "Choose a currency." };
  }
  let expectedCloseOn: Date | null = null;
  if (i.expectedCloseOn) {
    expectedCloseOn = parseDueDate(i.expectedCloseOn);
    if (!expectedCloseOn) return { ok: false, field: "expectedCloseOn", message: "The date is not valid." };
    if (i.expectedCloseOn < today && expectedCloseOn.getTime() !== current?.getTime()) return { ok: false, field: "expectedCloseOn", message: "The expected close date cannot be in the past." };
  }
  return { ok: true, value: { valueMinor, valueCurrency: valueMinor === null ? null : i.currency, expectedCloseOn } };
}

/** One line for the lead's timeline. */
export function forecastText(f: Forecast): string {
  const parts = [f.valueMinor !== null && f.valueCurrency ? formatMoney(f.valueMinor, f.valueCurrency) : null, f.expectedCloseOn ? `expected to close on ${f.expectedCloseOn.toISOString().slice(0, 10)}` : null].filter(Boolean);
  return parts.length ? `Forecast: ${parts.join(", ")}` : "Forecast cleared";
}

/** One total per currency; currencies are never added together. */
export function forecastTotals(groups: { currency: string | null; minor: number | null }[]): string {
  return groups.filter((g) => g.currency && g.minor).sort((a, b) => a.currency!.localeCompare(b.currency!)).map((g) => formatMoney(g.minor!, g.currency!)).join(" + ");
}
