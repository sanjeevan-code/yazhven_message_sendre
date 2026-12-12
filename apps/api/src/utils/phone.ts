import { parsePhoneNumberWithError, type CountryCode } from "libphonenumber-js";

import { parsePhoneNumberFromString } from "libphonenumber-js";

export type PhoneCapability = "WHATSAPP_CAPABLE" | "LANDLINE";

export interface PhoneValidationResult {
  phone: string;
  normalizedPhone?: string;
  valid: boolean;
  error?: string;
  countryCode?: string;
  capability?: PhoneCapability;
}

export function classifyIndianPhoneCapability(normalizedPhone?: string): PhoneCapability | undefined {
  if (!normalizedPhone) return undefined;
  if (/^\+91[6-9]\d{9}$/.test(normalizedPhone)) {
    return "WHATSAPP_CAPABLE";
  }
  if (normalizedPhone.startsWith("+91")) {
    return "LANDLINE";
  }
  const parsed = parsePhoneNumberFromString(normalizedPhone);
  if (parsed?.isValid() && parsed.getType() !== "FIXED_LINE") {
    return "WHATSAPP_CAPABLE";
  }
  return "LANDLINE";
}

/**
 * Ported from ColdPulse: validates and normalizes phone numbers into E.164 format.
 * Defaults to IN (+91) for 10-digit local numbers unless requirePlusPrefix is set.
 */
export function validateAndNormalizePhone(
  rawPhone: string,
  defaultCountry: CountryCode = "IN",
  requirePlusPrefix = false
): PhoneValidationResult {
  let trimmed = rawPhone ? rawPhone.trim().replace(/[\s\-()]/g, "") : "";

  if (!trimmed) {
    return {
      phone: rawPhone,
      valid: false,
      error: "Phone number is required"
    };
  }

  if (requirePlusPrefix && !trimmed.startsWith("+")) {
    return {
      phone: rawPhone,
      valid: false,
      error: "Phone number must include international country code prefix starting with +"
    };
  }

  if (!trimmed.startsWith("+")) {
    trimmed = trimmed.replace(/^0+/, "");
  }

  let targetPhone = trimmed;
  if (!targetPhone.startsWith("+")) {
    targetPhone = targetPhone.length === 10 ? `+91${targetPhone}` : `+${targetPhone}`;
  }

  try {
    const phoneNumber = parsePhoneNumberWithError(targetPhone, defaultCountry);
    if (phoneNumber && phoneNumber.isValid()) {
      const normalizedPhone = phoneNumber.format("E.164");
      return {
        phone: rawPhone,
        normalizedPhone,
        valid: true,
        countryCode: phoneNumber.country,
        capability: classifyIndianPhoneCapability(normalizedPhone)
      };
    }
  } catch {
    // Fallback for valid digit length when country metadata fails
  }

  const digitsOnly = trimmed.replace(/\D/g, "");
  if (digitsOnly.length >= 10 && digitsOnly.length <= 15) {
    const normalizedPhone = digitsOnly.length === 10 ? `+91${digitsOnly}` : `+${digitsOnly}`;
    return {
      phone: rawPhone,
      normalizedPhone,
      valid: true,
      capability: classifyIndianPhoneCapability(normalizedPhone)
    };
  }

  return {
    phone: rawPhone,
    valid: false,
    error: "Invalid international phone number structure"
  };
}

/**
 * Formats any valid phone number into canonical E.164 format (+countrydigits).
 * Returns null if the phone number is invalid.
 */
export function normalizeToE164(
  rawPhone: string | null | undefined,
  defaultCountry: CountryCode = "IN"
): string | null {
  if (!rawPhone) return null;
  const result = validateAndNormalizePhone(rawPhone, defaultCountry, false);
  return result.valid && result.normalizedPhone ? result.normalizedPhone : null;
}

/**
 * Converts a phone number into a WhatsApp JID (<e164_digits>@s.whatsapp.net).
 */
export function toWhatsAppJid(
  rawPhone: string,
  defaultCountry: CountryCode = "IN"
): string {
  const e164 = normalizeToE164(rawPhone, defaultCountry);
  const digits = (e164 ?? rawPhone).replace(/[^\d]/g, "");
  return `${digits}@s.whatsapp.net`;
}
