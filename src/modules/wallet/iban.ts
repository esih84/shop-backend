const PERSIAN_DIGITS = /[۰-۹]/g;
const ARABIC_DIGITS = /[٠-٩]/g;

/**
 * An Iranian IBAN (شبا) as typed by a customer — with or without `IR`, spaces, dashes, Persian or
 * Arabic digits — normalised to `IR` + 24 digits, or null when it is not a valid one (ISO 13616
 * mod-97 check).
 */
export function normalizeIban(input: string): string | null {
  const compact = String(input ?? '')
    .replace(PERSIAN_DIGITS, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\s-]/g, '')
    .toUpperCase();
  const iban = /^\d{24}$/.test(compact) ? `IR${compact}` : compact;
  if (!/^IR\d{24}$/.test(iban)) return null;
  // Move the country code and check digits to the end, letters to numbers (I=18, R=27).
  const numeric = iban.slice(4) + '1827' + iban.slice(2, 4);
  let remainder = 0;
  for (const digit of numeric) remainder = (remainder * 10 + Number(digit)) % 97;
  return remainder === 1 ? iban : null;
}

/** `IR…` with only the last four digits shown, for histories and SMS. */
export function maskIban(iban: string): string {
  return `IR••••${iban.slice(-4)}`;
}
