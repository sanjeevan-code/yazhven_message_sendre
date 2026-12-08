/**
 * Ported from ColdPulse: safe regex-based message template engine.
 */

export interface RenderTemplateResult {
  rendered: string;
  missingVariables: string[];
  usedVariables: string[];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function extractTemplateVariables(template: string): string[] {
  if (!template) return [];
  const regex = /\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g;
  const matches = new Set<string>();
  let match: RegExpExecArray | null;

  while ((match = regex.exec(template)) !== null) {
    if (match[1]) {
      matches.add(match[1].trim());
    }
  }

  return Array.from(matches);
}

export function renderTemplate(
  template: string,
  data: Record<string, unknown>,
  fallbackValues?: Record<string, string>
): RenderTemplateResult {
  if (!template) {
    return { rendered: "", missingVariables: [], usedVariables: [] };
  }

  const requiredVars = extractTemplateVariables(template);
  const missingVariables: string[] = [];
  const usedVariables: string[] = [];
  let rendered = template;

  for (const varName of requiredVars) {
    let value =
      data[varName] !== undefined && data[varName] !== null ? String(data[varName]) : undefined;

    if (
      (value === undefined || value.trim() === "") &&
      fallbackValues?.[varName] !== undefined &&
      fallbackValues[varName].trim() !== ""
    ) {
      value = fallbackValues[varName].trim();
    }

    const varRegex = new RegExp(`\\{\\{\\s*${escapeRegExp(varName)}\\s*\\}\\}`, "g");
    if (value === undefined || value.trim() === "") {
      missingVariables.push(varName);
      rendered = rendered.replace(varRegex, "");
    } else {
      usedVariables.push(varName);
      rendered = rendered.replace(varRegex, value);
    }
  }

  return {
    rendered,
    missingVariables,
    usedVariables
  };
}

export function sanitizeCsvField(val: string): string {
  if (!val) return "";
  const trimmed = val.trim();

  if (/^\+\d{7,15}$/.test(trimmed)) {
    return trimmed;
  }

  if (["=", "+", "-", "@", "\t", "\r"].some((char) => trimmed.startsWith(char))) {
    return `'${trimmed}`;
  }
  return trimmed;
}
