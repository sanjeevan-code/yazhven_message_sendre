export interface DecisionMakerCandidate {
  name: string;
  role: string;
  evidence: string;
  sourceUrl: string;
}

const ROLE_PATTERN =
  /\b([A-Z][a-z]{1,20}(?:\s+[A-Z][a-z]{1,20}){1,2})\s*[-–,:]\s*(Founder|Co-Founder|Owner|Managing Director|Director|Manager|Proprietor|CEO)\b/g;

/**
 * Extracts publicly identified decision makers strictly from supplied text/HTML.
 * Never invents names, titles, or contact details.
 */
export function extractDecisionMakersFromPublicText(
  text: string,
  sourceUrl: string
): DecisionMakerCandidate[] {
  if (!text || !sourceUrl) return [];

  const cleanText = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const results: DecisionMakerCandidate[] = [];
  const seen = new Set<string>();

  let match: RegExpExecArray | null;
  while ((match = ROLE_PATTERN.exec(cleanText)) !== null) {
    const name = match[1].trim();
    const role = match[2].trim();
    const key = `${name.toLowerCase()}::${role.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    results.push({
      name,
      role,
      evidence: match[0].trim(),
      sourceUrl
    });
  }

  return results;
}
