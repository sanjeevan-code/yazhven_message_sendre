import { detectBuyingSignals, type BuyingSignal } from "./buying-signals.service.js";

export interface WebsiteIntelligenceResult {
  url: string | null;
  reachable: boolean;
  statusCode: number | null;
  title: string | null;
  metaDescription: string | null;
  hasOnlineBooking: boolean;
  hasSchemaMarkup: boolean;
  seoGaps: string[];
  technologies: string[];
  latestYearDetected: number | null;
  signals: BuyingSignal[];
  cached: boolean;
  analyzedAt: string;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const websiteCache = new Map<string, { data: WebsiteIntelligenceResult; expiresAt: number }>();

export function analyzeHtmlDeterministically(
  url: string,
  html: string,
  statusCode = 200
): WebsiteIntelligenceResult {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1]?.replace(/\s+/g, " ").trim() || null;

  const metaMatch = html.match(
    /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["'][^>]*>/i
  );
  const metaDescription = metaMatch?.[1]?.trim() || null;

  const hasSchemaMarkup = /application\/ld\+json|itemscope|schema\.org/i.test(html);
  const hasOnlineBooking = /book\s*now|book\s*appointment|schedule\s*call|calendly\.com|zoho\.com\/bookings|appointments?/i.test(
    html
  );

  const technologies: string[] = [];
  if (/wp-content|wp-includes/i.test(html)) technologies.push("WordPress");
  if (/cdn\.shopify\.com/i.test(html)) technologies.push("Shopify");
  if (/wixstatic\.com/i.test(html)) technologies.push("Wix");
  if (/__next|next\/static/i.test(html)) technologies.push("Next.js");
  if (/bootstrap/i.test(html)) technologies.push("Bootstrap");
  if (/tailwindcss|tw-/i.test(html)) technologies.push("Tailwind CSS");

  const seoGaps: string[] = [];
  if (!title) seoGaps.push("Missing <title> tag");
  if (!metaDescription) seoGaps.push("Missing meta description");
  if (!/<h1[\s>]/i.test(html)) seoGaps.push("Missing <h1> heading");
  if (!hasSchemaMarkup) seoGaps.push("Missing Schema.org structured data");
  if (!/name=["']viewport["']/i.test(html)) seoGaps.push("Missing mobile viewport meta tag");

  const yearMatches = html.match(/\b(201[5-9]|202[0-9])\b/g) ?? [];
  const years = yearMatches.map(Number).filter((y) => y <= new Date().getFullYear());
  const latestYearDetected = years.length > 0 ? Math.max(...years) : null;

  const signals = detectBuyingSignals({
    hasWebsite: true,
    hasOnlineBooking,
    hasSchemaMarkup,
    staleContentYear: latestYearDetected,
    technologies
  });

  return {
    url,
    reachable: true,
    statusCode,
    title,
    metaDescription,
    hasOnlineBooking,
    hasSchemaMarkup,
    seoGaps,
    technologies,
    latestYearDetected,
    signals,
    cached: false,
    analyzedAt: new Date().toISOString()
  };
}

export async function analyzeWebsite(url?: string | null): Promise<WebsiteIntelligenceResult> {
  if (!url) {
    return {
      url: null,
      reachable: false,
      statusCode: null,
      title: null,
      metaDescription: null,
      hasOnlineBooking: false,
      hasSchemaMarkup: false,
      seoGaps: ["No website URL"],
      technologies: [],
      latestYearDetected: null,
      signals: detectBuyingSignals({ hasWebsite: false }),
      cached: false,
      analyzedAt: new Date().toISOString()
    };
  }

  const cached = websiteCache.get(url);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.data, cached: true };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": "LeadFlow-Inspector/0.1 (Yazhven Technologies)",
        Accept: "text/html"
      },
      signal: controller.signal
    });

    const html = await res.text();
    const result = analyzeHtmlDeterministically(url, html.slice(0, 200000), res.status);
    websiteCache.set(url, { data: result, expiresAt: Date.now() + CACHE_TTL_MS });
    return result;
  } catch {
    return {
      url,
      reachable: false,
      statusCode: null,
      title: null,
      metaDescription: null,
      hasOnlineBooking: false,
      hasSchemaMarkup: false,
      seoGaps: ["Website unreachable or timed out"],
      technologies: [],
      latestYearDetected: null,
      signals: detectBuyingSignals({ hasWebsite: false }),
      cached: false,
      analyzedAt: new Date().toISOString()
    };
  } finally {
    clearTimeout(timeout);
  }
}
