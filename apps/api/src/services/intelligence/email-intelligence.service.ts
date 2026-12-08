export type EmailVerificationStatus = "VERIFIED" | "RISKY" | "GUESSED" | "INVALID";

export interface EmailIntelligenceResult {
  email: string;
  status: EmailVerificationStatus;
  isRoleBased: boolean;
  isFreeProvider: boolean;
  reason: string;
}

const ROLE_PREFIXES = new Set([
  "info",
  "contact",
  "support",
  "sales",
  "admin",
  "hello",
  "enquiry",
  "office"
]);

const FREE_PROVIDERS = new Set([
  "gmail.com",
  "yahoo.com",
  "yahoo.in",
  "outlook.com",
  "hotmail.com",
  "rediffmail.com"
]);

/**
 * Evaluates publicly listed email addresses.
 * Never marks an unverified email as VERIFIED unless an external verification provider confirmed it.
 */
export function classifyPublicEmail(
  rawEmail: string,
  options?: { externallyVerified?: boolean; guessed?: boolean }
): EmailIntelligenceResult {
  const email = rawEmail.trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  if (!emailRegex.test(email)) {
    return {
      email,
      status: "INVALID",
      isRoleBased: false,
      isFreeProvider: false,
      reason: "Invalid email syntax"
    };
  }

  const [localPart, domain] = email.split("@");
  const isRoleBased = ROLE_PREFIXES.has(localPart);
  const isFreeProvider = FREE_PROVIDERS.has(domain);

  if (options?.guessed) {
    return {
      email,
      status: "GUESSED",
      isRoleBased,
      isFreeProvider,
      reason: "Pattern-guessed address (not publicly confirmed)"
    };
  }

  if (options?.externallyVerified) {
    return {
      email,
      status: "VERIFIED",
      isRoleBased,
      isFreeProvider,
      reason: "Confirmed by verification provider"
    };
  }

  return {
    email,
    status: "RISKY",
    isRoleBased,
    isFreeProvider,
    reason: isRoleBased
      ? "Publicly listed role-based inbox (unverified)"
      : "Publicly listed email (unverified without SMTP/provider check)"
  };
}
