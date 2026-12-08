import dns from "node:dns/promises";
import net from "node:net";
import { prisma, WebsiteAuditSeverity } from "@leadflow/database";
import { LLMService } from "./llm/llm.service.js";

const llmService = new LLMService();

const MAX_REDIRECTS = 3;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_INTERNAL_PAGES = 2;

export interface AuditIssueInput {
  category: "SEO" | "PERFORMANCE" | "MOBILE" | "ACCESSIBILITY" | "CONVERSION";
  severity: WebsiteAuditSeverity;
  title: string;
  description: string;
  evidence?: string;
  affectedPage: string;
  recommendedFix: string;
}

export interface AuditRecommendationInput {
  title: string;
  description: string;
  impact: "HIGH" | "MEDIUM" | "LOW";
  effort: "HIGH" | "MEDIUM" | "LOW";
  category: string;
}

export interface WebsiteAuditResult {
  url: string;
  pagesAnalyzed: number;
  overallScore: number;
  seoScore: number;
  performanceScore: number;
  mobileScore: number;
  accessibilityScore: number;
  conversionScore: number;
  scoreBreakdown: Record<string, unknown>;
  issues: AuditIssueInput[];
  recommendations: AuditRecommendationInput[];
  aiSummary: string;
  aiOpportunityTier: "HIGH" | "MEDIUM" | "LOW";
  proposalDraft: string;
}

export type FetchLike = typeof fetch;
export type DnsLookupLike = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (normalized.startsWith("::ffff:")) {
    return isPrivateOrReservedIp(normalized.slice(7));
  }

  if (net.isIPv4(normalized)) {
    const parts = normalized.split(".").map(Number);
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & cloud metadata)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast & reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === "::1" || normalized === "::") return true;
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // fc00::/7 ULA
    if (normalized.startsWith("fe80")) return true; // fe80::/10 link-local
    if (normalized.startsWith("ff")) return true; // multicast
    return false;
  }

  return true;
}

export async function validatePublicUrl(
  rawUrl: string,
  lookupFn: DnsLookupLike = (host) => dns.lookup(host, { all: true })
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid website URL format");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only HTTP and HTTPS URLs are allowed");
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error("Access to local or internal hostnames is blocked");
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error("Access to private or reserved IP addresses is blocked");
    }
    return parsed;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookupFn(hostname);
  } catch {
    throw new Error(`Unable to resolve hostname: ${hostname}`);
  }

  if (!records || records.length === 0) {
    throw new Error(`No DNS records found for hostname: ${hostname}`);
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error("DNS resolved to a private or reserved IP address");
    }
  }

  return parsed;
}

async function fetchSafePage(
  url: string,
  fetchFn: FetchLike,
  lookupFn: DnsLookupLike
): Promise<{ finalUrl: string; html: string; headers: Headers; durationMs: number; sizeBytes: number }> {
  let currentUrl = url;

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
    const validated = await validatePublicUrl(currentUrl, lookupFn);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const startedAt = Date.now();

    let response: Response;
    try {
      response = await fetchFn(validated.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": "LeadFlow-WebsiteAuditor/1.0 (+https://leadflow.local)",
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1"
        }
      });
    } catch (error) {
      clearTimeout(timer);
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error(`Request timed out after ${REQUEST_TIMEOUT_MS}ms`);
      }
      throw new Error(`Failed to fetch website: ${error instanceof Error ? error.message : "Network error"}`);
    }
    clearTimeout(timer);

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        throw new Error("Redirect response missing Location header");
      }
      if (redirectCount === MAX_REDIRECTS) {
        throw new Error(`Too many redirects (max ${MAX_REDIRECTS})`);
      }
      currentUrl = new URL(location, validated).toString();
      continue;
    }

    if (!response.ok) {
      throw new Error(`Website returned HTTP ${response.status}`);
    }

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (
      contentType.includes("application/octet-stream") ||
      contentType.includes("application/x-msdownload") ||
      contentType.includes("application/zip")
    ) {
      throw new Error(`Blocked non-web content type: ${contentType}`);
    }

    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader && Number(contentLengthHeader) > MAX_RESPONSE_BYTES) {
      throw new Error(`Response size exceeds ${MAX_RESPONSE_BYTES} bytes limit`);
    }

    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > MAX_RESPONSE_BYTES) {
      throw new Error(`Response size exceeds ${MAX_RESPONSE_BYTES} bytes limit`);
    }

    const html = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
    return {
      finalUrl: validated.toString(),
      html,
      headers: response.headers,
      durationMs: Date.now() - startedAt,
      sizeBytes: buffer.byteLength
    };
  }

  throw new Error("Unexpected redirect loop");
}

function extractInternalLinks(html: string, baseUrl: string): string[] {
  const base = new URL(baseUrl);
  const hrefRegex = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>/gi;
  const links = new Set<string>();
  let match: RegExpExecArray | null;

  while ((match = hrefRegex.exec(html)) !== null) {
    const rawHref = match[1].trim();
    if (!rawHref || rawHref.startsWith("#") || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:")) {
      continue;
    }
    try {
      const resolved = new URL(rawHref, base);
      if (
        (resolved.protocol === "http:" || resolved.protocol === "https:") &&
        resolved.hostname === base.hostname &&
        resolved.pathname !== base.pathname
      ) {
        links.add(resolved.toString());
        if (links.size >= MAX_INTERNAL_PAGES) break;
      }
    } catch {
      // Ignore malformed href
    }
  }

  return Array.from(links);
}

export async function runWebsiteAudit(
  rawUrl: string,
  options?: {
    businessName?: string;
    category?: string;
    fetchFn?: FetchLike;
    lookupFn?: DnsLookupLike;
  }
): Promise<WebsiteAuditResult> {
  const fetchFn = options?.fetchFn ?? fetch;
  const lookupFn = options?.lookupFn ?? ((host: string) => dns.lookup(host, { all: true }));

  const home = await fetchSafePage(rawUrl, fetchFn, lookupFn);
  const pages = [home];

  const internalLinks = extractInternalLinks(home.html, home.finalUrl);
  for (const link of internalLinks) {
    try {
      const subPage = await fetchSafePage(link, fetchFn, lookupFn);
      pages.push(subPage);
    } catch {
      // Skip unreachable internal subpage without failing entire audit
    }
  }

  const issues: AuditIssueInput[] = [];
  let seoScore = 100;
  let performanceScore = 100;
  let mobileScore = 100;
  let accessibilityScore = 100;
  let conversionScore = 100;

  const html = home.html;
  const lowerHtml = html.toLowerCase();

  // --- SEO Checks ---
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const titleText = titleMatch ? titleMatch[1].trim() : "";
  if (!titleText) {
    seoScore -= 25;
    issues.push({
      category: "SEO",
      severity: "CRITICAL",
      title: "Missing page title",
      description: "The homepage does not have a <title> tag.",
      affectedPage: home.finalUrl,
      recommendedFix: "Add a concise, descriptive <title> tag (50-60 characters)."
    });
  } else if (titleText.length < 15 || titleText.length > 70) {
    seoScore -= 10;
    issues.push({
      category: "SEO",
      severity: "LOW",
      title: "Suboptimal title length",
      description: `Page title length is ${titleText.length} characters.`,
      evidence: titleText.slice(0, 80),
      affectedPage: home.finalUrl,
      recommendedFix: "Keep the <title> between 30 and 60 characters."
    });
  }

  const metaDescMatch = html.match(/<meta\s+[^>]*name=["']description["'][^>]*content=["']([^"']*)["'][^>]*>/i);
  if (!metaDescMatch || !metaDescMatch[1].trim()) {
    seoScore -= 20;
    issues.push({
      category: "SEO",
      severity: "HIGH",
      title: "Missing meta description",
      description: "No meta description tag was found on the homepage.",
      affectedPage: home.finalUrl,
      recommendedFix: "Add a compelling meta description (120-160 characters) summarizing your services."
    });
  }

  const h1Matches = html.match(/<h1\b[^>]*>/gi) ?? [];
  if (h1Matches.length === 0) {
    seoScore -= 15;
    issues.push({
      category: "SEO",
      severity: "MEDIUM",
      title: "Missing H1 heading",
      description: "No <h1> heading was found on the homepage.",
      affectedPage: home.finalUrl,
      recommendedFix: "Include one clear <h1> heading describing the primary business offering."
    });
  }

  if (!/<link\s+[^>]*rel=["']canonical["'][^>]*>/i.test(html)) {
    seoScore -= 10;
    issues.push({
      category: "SEO",
      severity: "LOW",
      title: "Missing canonical URL",
      description: "No canonical link tag was detected.",
      affectedPage: home.finalUrl,
      recommendedFix: "Add <link rel=\"canonical\" href=\"...\" /> to prevent duplicate content issues."
    });
  }

  if (!/property=["']og:title["']/i.test(html)) {
    seoScore -= 10;
    issues.push({
      category: "SEO",
      severity: "LOW",
      title: "Missing Open Graph metadata",
      description: "Open Graph tags (og:title) were not detected.",
      affectedPage: home.finalUrl,
      recommendedFix: "Add Open Graph meta tags for better social sharing previews."
    });
  }

  // --- Performance Checks ---
  if (home.durationMs > 2500) {
    performanceScore -= 25;
    issues.push({
      category: "PERFORMANCE",
      severity: "HIGH",
      title: "Slow server response time",
      description: `Homepage took ${home.durationMs}ms to respond.`,
      evidence: `${home.durationMs}ms`,
      affectedPage: home.finalUrl,
      recommendedFix: "Enable server-side caching, optimize backend queries, or use a CDN."
    });
  } else if (home.durationMs > 1200) {
    performanceScore -= 10;
  }

  if (home.sizeBytes > 500_000) {
    performanceScore -= 20;
    issues.push({
      category: "PERFORMANCE",
      severity: "MEDIUM",
      title: "Large HTML payload",
      description: `Homepage HTML size is ${Math.round(home.sizeBytes / 1024)} KB.`,
      evidence: `${home.sizeBytes} bytes`,
      affectedPage: home.finalUrl,
      recommendedFix: "Minify HTML and remove inline base64 assets or unused markup."
    });
  }

  const scriptTags = html.match(/<script\b[^>]*src=["'][^"']+["'][^>]*>/gi) ?? [];
  const blockingScripts = scriptTags.filter((tag) => !/\b(async|defer)\b/i.test(tag));
  if (blockingScripts.length > 3) {
    performanceScore -= 15;
    issues.push({
      category: "PERFORMANCE",
      severity: "MEDIUM",
      title: "Render-blocking scripts detected",
      description: `${blockingScripts.length} external scripts lack async or defer attributes.`,
      evidence: `${blockingScripts.length} blocking scripts`,
      affectedPage: home.finalUrl,
      recommendedFix: "Add defer or async attributes to non-critical <script> tags."
    });
  }

  const contentEncoding = home.headers.get("content-encoding") ?? "";
  if (!contentEncoding.includes("gzip") && !contentEncoding.includes("br")) {
    performanceScore -= 10;
    issues.push({
      category: "PERFORMANCE",
      severity: "LOW",
      title: "Compression header not detected",
      description: "Response did not advertise gzip or brotli compression.",
      affectedPage: home.finalUrl,
      recommendedFix: "Enable gzip or Brotli compression on the web server."
    });
  }

  // --- Mobile Usability Checks ---
  const hasViewport = /<meta\s+[^>]*name=["']viewport["'][^>]*>/i.test(html);
  if (!hasViewport) {
    mobileScore -= 45;
    issues.push({
      category: "MOBILE",
      severity: "CRITICAL",
      title: "Missing mobile viewport meta tag",
      description: "The page lacks a <meta name=\"viewport\"> tag, causing poor mobile scaling.",
      affectedPage: home.finalUrl,
      recommendedFix: "Add <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\" />."
    });
  }

  const hasResponsiveIndicators =
    /@media|flex|grid|bootstrap|tailwind|responsive/i.test(html);
  if (!hasResponsiveIndicators) {
    mobileScore -= 20;
    issues.push({
      category: "MOBILE",
      severity: "MEDIUM",
      title: "Limited responsive layout indicators",
      description: "No common responsive CSS or framework indicators were detected in the HTML.",
      affectedPage: home.finalUrl,
      recommendedFix: "Use responsive CSS media queries, Flexbox, or CSS Grid for mobile screens."
    });
  }

  // --- Accessibility Checks ---
  const imgTags = html.match(/<img\b[^>]*>/gi) ?? [];
  const imgsWithoutAlt = imgTags.filter((img) => !/\balt=["'][^"']*["']/i.test(img));
  if (imgsWithoutAlt.length > 0) {
    accessibilityScore -= Math.min(35, imgsWithoutAlt.length * 10);
    issues.push({
      category: "ACCESSIBILITY",
      severity: "HIGH",
      title: "Images missing alt attributes",
      description: `${imgsWithoutAlt.length} of ${imgTags.length} images are missing alt attributes.`,
      evidence: `${imgsWithoutAlt.length} images without alt`,
      affectedPage: home.finalUrl,
      recommendedFix: "Add descriptive alt text to all meaningful images."
    });
  }

  if (!/<html[^>]*\blang=["'][^"']+["']/i.test(html)) {
    accessibilityScore -= 15;
    issues.push({
      category: "ACCESSIBILITY",
      severity: "MEDIUM",
      title: "Missing HTML lang attribute",
      description: "The <html> element does not specify a lang attribute.",
      affectedPage: home.finalUrl,
      recommendedFix: "Add lang=\"en\" (or appropriate language code) to the <html> tag."
    });
  }

  // --- Business & Conversion Checks ---
  const hasPhoneLink = /href=["']tel:/i.test(html);
  const hasEmailLink = /href=["']mailto:/i.test(html);
  const hasWhatsAppLink = /wa\.me\/|api\.whatsapp\.com/i.test(html);
  const hasContactForm = /<form\b/i.test(html);
  const hasCta = /(contact us|get a quote|book now|schedule|get started|call us)/i.test(lowerHtml);

  if (!hasPhoneLink && !hasEmailLink) {
    conversionScore -= 25;
    issues.push({
      category: "CONVERSION",
      severity: "HIGH",
      title: "Missing clickable phone or email links",
      description: "No tel: or mailto: contact links were found on the homepage.",
      affectedPage: home.finalUrl,
      recommendedFix: "Add clickable tel: and mailto: links in the header and footer."
    });
  }

  if (!hasContactForm) {
    conversionScore -= 20;
    issues.push({
      category: "CONVERSION",
      severity: "MEDIUM",
      title: "No contact or lead capture form",
      description: "No <form> element was detected on the homepage.",
      affectedPage: home.finalUrl,
      recommendedFix: "Add a simple lead capture or inquiry form above the fold."
    });
  }

  if (!hasWhatsAppLink) {
    conversionScore -= 10;
    issues.push({
      category: "CONVERSION",
      severity: "LOW",
      title: "No WhatsApp contact button",
      description: "No WhatsApp click-to-chat link was detected.",
      affectedPage: home.finalUrl,
      recommendedFix: "Add a WhatsApp chat button for instant customer inquiries."
    });
  }

  if (!hasCta) {
    conversionScore -= 15;
    issues.push({
      category: "CONVERSION",
      severity: "MEDIUM",
      title: "Weak or missing call-to-action",
      description: "No clear call-to-action phrase (e.g., Book Now, Get a Quote) was detected.",
      affectedPage: home.finalUrl,
      recommendedFix: "Place a prominent primary CTA button in the hero section."
    });
  }

  seoScore = Math.max(0, Math.min(100, seoScore));
  performanceScore = Math.max(0, Math.min(100, performanceScore));
  mobileScore = Math.max(0, Math.min(100, mobileScore));
  accessibilityScore = Math.max(0, Math.min(100, accessibilityScore));
  conversionScore = Math.max(0, Math.min(100, conversionScore));

  const overallScore = Math.round(
    seoScore * 0.25 +
      performanceScore * 0.2 +
      mobileScore * 0.2 +
      accessibilityScore * 0.15 +
      conversionScore * 0.2
  );

  const aiOpportunityTier: "HIGH" | "MEDIUM" | "LOW" =
    overallScore < 55 ? "HIGH" : overallScore < 78 ? "MEDIUM" : "LOW";

  const recommendations: AuditRecommendationInput[] = issues.slice(0, 5).map((issue) => ({
    title: issue.title,
    description: issue.recommendedFix,
    impact: issue.severity === "CRITICAL" || issue.severity === "HIGH" ? "HIGH" : "MEDIUM",
    effort: issue.category === "PERFORMANCE" ? "MEDIUM" : "LOW",
    category: issue.category
  }));

  let aiSummary = `Website scored ${overallScore}/100 across ${pages.length} page(s). Top opportunity areas: ${
    issues.slice(0, 3).map((i) => i.title).join(", ") || "minor polish"
  }.`;
  const proposalDraft = `Hi ${options?.businessName ?? "there"},\n\nWe reviewed ${home.finalUrl} and noticed a few quick wins that could improve your search visibility and customer inquiries (overall score: ${overallScore}/100):\n${issues
    .slice(0, 3)
    .map((i) => `- ${i.title}: ${i.recommendedFix}`)
    .join("\n")}\n\nWould you be open to a brief 10-minute walkthrough?\n\nBest regards,\nYazhven Technologies`;

  try {
    const status = await llmService.getStatus();
    if (status.configured) {
      const llmResult = await llmService.analyzeLead({
        businessName: options?.businessName ?? home.finalUrl,
        category: options?.category ?? "Business",
        location: home.finalUrl,
        hasWebsite: true,
        website: home.finalUrl,
        hasPhone: false,
        hasEmail: false,
        description: `Website audit score ${overallScore}/100. Issues: ${issues
          .slice(0, 4)
          .map((i) => i.title)
          .join("; ")}`
      });
      if (llmResult.analysis?.suggested_approach) {
        aiSummary = `${llmResult.analysis.suggested_approach} (Overall website score: ${overallScore}/100)`;
      }
    }
  } catch {
    // Deterministic fallback already populated
  }

  return {
    url: home.finalUrl,
    pagesAnalyzed: pages.length,
    overallScore,
    seoScore,
    performanceScore,
    mobileScore,
    accessibilityScore,
    conversionScore,
    scoreBreakdown: {
      weights: { seo: 0.25, performance: 0.2, mobile: 0.2, accessibility: 0.15, conversion: 0.2 },
      responseTimeMs: home.durationMs,
      htmlSizeBytes: home.sizeBytes
    },
    issues,
    recommendations,
    aiSummary,
    aiOpportunityTier,
    proposalDraft
  };
}

export async function persistWebsiteAudit(
  auditId: string,
  result: WebsiteAuditResult
): Promise<unknown> {
  return prisma.$transaction(async (tx) => {
    await tx.websiteAuditIssue.deleteMany({ where: { auditId } });
    await tx.websiteAuditRecommendation.deleteMany({ where: { auditId } });

    return tx.websiteAudit.update({
      where: { id: auditId },
      data: {
        status: "COMPLETED",
        url: result.url,
        pagesAnalyzed: result.pagesAnalyzed,
        overallScore: result.overallScore,
        seoScore: result.seoScore,
        performanceScore: result.performanceScore,
        mobileScore: result.mobileScore,
        accessibilityScore: result.accessibilityScore,
        conversionScore: result.conversionScore,
        scoreBreakdown: result.scoreBreakdown as object,
        aiSummary: result.aiSummary,
        aiOpportunityTier: result.aiOpportunityTier,
        proposalDraft: result.proposalDraft,
        completedAt: new Date(),
        issues: {
          create: result.issues.map((issue) => ({
            category: issue.category,
            severity: issue.severity,
            title: issue.title,
            description: issue.description,
            evidence: issue.evidence,
            affectedPage: issue.affectedPage,
            recommendedFix: issue.recommendedFix
          }))
        },
        recommendations: {
          create: result.recommendations.map((rec) => ({
            title: rec.title,
            description: rec.description,
            impact: rec.impact,
            effort: rec.effort,
            category: rec.category
          }))
        }
      },
      include: {
        issues: true,
        recommendations: true
      }
    });
  });
}
