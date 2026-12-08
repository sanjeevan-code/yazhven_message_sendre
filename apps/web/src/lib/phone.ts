/**
 * Normalizes a phone number input into canonical E.164 format (+countrydigits).
 * Defaults 10-digit local numbers to +91 to match backend normalization.
 */
export function formatPhoneToE164(rawPhone: string | null | undefined): string | null {
  if (!rawPhone) return null;
  let cleaned = rawPhone.trim().replace(/[\s\-().]/g, "");
  if (!cleaned) return null;

  if (!cleaned.startsWith("+")) {
    cleaned = cleaned.replace(/^0+/, "");
    cleaned = cleaned.length === 10 ? `+91${cleaned}` : `+${cleaned}`;
  }

  return /^\+\d{10,15}$/.test(cleaned) ? cleaned : null;
}

/**
 * Formats a phone string for consistent UI display (E.164 when valid, fallback otherwise).
 */
export function displayPhoneFormat(rawPhone: string | null | undefined): string {
  if (!rawPhone) return "No phone";
  return formatPhoneToE164(rawPhone) ?? rawPhone.trim();
}
