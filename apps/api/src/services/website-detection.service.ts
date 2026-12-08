export interface WebsiteDetectionResult {
  hasWebsite: boolean;
  normalizedUrl: string | null;
}

export interface DetailedWebsiteResult extends WebsiteDetectionResult {
  domain: string | null;
  invalidReason?: string;
}

const SOCIAL_ONLY_HOSTS = new Set([
  "facebook.com",
  "www.facebook.com",
  "m.facebook.com",
  "instagram.com",
  "www.instagram.com",
  "wa.me",
  "api.whatsapp.com"
]);

const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "ref"
]);

export function validateAndNormalizeWebsite(rawWebsite?: string | null): DetailedWebsiteResult {
  if (!rawWebsite) {
    return { hasWebsite: false, normalizedUrl: null, domain: null };
  }

  const trimmed = rawWebsite.trim();
  if (!trimmed) {
    return { hasWebsite: false, normalizedUrl: null, domain: null };
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (!parsed.hostname || !parsed.hostname.includes(".")) {
      return {
        hasWebsite: false,
        normalizedUrl: null,
        domain: null,
        invalidReason: "Invalid website hostname"
      };
    }

    for (const key of Array.from(parsed.searchParams.keys())) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }

    const hostname = parsed.hostname.toLowerCase();
    const domain = hostname.replace(/^www\./, "");
    const normalizedUrl = parsed.toString();

    // Treat social-only links as not having a dedicated business website
    if (SOCIAL_ONLY_HOSTS.has(hostname)) {
      return { hasWebsite: false, normalizedUrl, domain };
    }

    return {
      hasWebsite: true,
      normalizedUrl,
      domain
    };
  } catch {
    return {
      hasWebsite: false,
      normalizedUrl: null,
      domain: null,
      invalidReason: "Malformed website URL"
    };
  }
}

export function detectWebsite(rawWebsite?: string | null): WebsiteDetectionResult {
  const res = validateAndNormalizeWebsite(rawWebsite);
  return {
    hasWebsite: res.hasWebsite,
    normalizedUrl: res.normalizedUrl
  };
}
