// Currency units, exact (launch gate 9). Money in Oasward is whole minor units; how many minor digits a currency has is NOT always two.
// ISO 4217: zero digits (e.g. JPY, XOF), three digits (e.g. KWD, BHD), four (CLF, UYW), otherwise two. All arithmetic here is on strings and bigint, never floating point.
const ZERO = new Set(["BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "UYI", "VND", "VUV", "XAF", "XOF", "XPF"]);
const THREE = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);
const FOUR = new Set(["CLF", "UYW"]);

export const isCurrencyCode = (code: unknown): code is string => typeof code === "string" && /^[A-Z]{3}$/.test(code);

export function minorDigits(code: string): number {
  if (!isCurrencyCode(code)) throw new Error("currency_invalid");
  return ZERO.has(code) ? 0 : THREE.has(code) ? 3 : FOUR.has(code) ? 4 : 2;
}

/** "1,250.5" in a currency to whole minor units, exactly. Refuses more decimals than the currency has, signs, and anything not a plain number. */
export function parseMajor(text: string, code: string): bigint {
  const digits = minorDigits(code);
  const match = /^(\d{1,15})(?:\.(\d+))?$/.exec(String(text).replace(/[,\s_]/g, ""));
  if (!match) throw new Error("amount_invalid");
  const frac = match[2] ?? "";
  if (frac.length > digits) throw new Error("amount_too_precise");
  return BigInt(match[1] + frac.padEnd(digits, "0"));
}

/** Whole minor units to a plain decimal string with the right number of digits, exactly. Grouping thousands is optional. */
export function formatMinor(minor: bigint | number | string, code: string, group = true): string {
  const digits = minorDigits(code);
  const value = typeof minor === "bigint" ? minor : BigInt(typeof minor === "number" ? Math.trunc(minor) : minor);
  const negative = value < BigInt(0);
  const abs = (negative ? -value : value).toString().padStart(digits + 1, "0");
  const whole = abs.slice(0, abs.length - digits);
  const frac = digits ? "." + abs.slice(abs.length - digits) : "";
  const shown = group ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : whole;
  return (negative ? "-" : "") + shown + frac;
}
