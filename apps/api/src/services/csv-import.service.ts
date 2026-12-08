import crypto from "node:crypto";
import type { RawDiscoveredBusiness } from "@leadflow/shared";

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseCsvBusinesses(csvContent: string): RawDiscoveredBusiness[] {
  const lines = csvContent
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return [];
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase().trim());
  const rows: RawDiscoveredBusiness[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const values = parseCsvLine(lines[i]);
    const record: Record<string, string> = {};
    headers.forEach((header, idx) => {
      record[header] = values[idx] ?? "";
    });

    const name = record.name || record.business_name || "";
    if (!name) continue;

    const hash = crypto
      .createHash("sha256")
      .update(`${name}|${record.city ?? ""}|${record.phone ?? ""}`)
      .digest("hex")
      .slice(0, 16);

    rows.push({
      source: "CSV_IMPORT",
      sourceId: `csv:${hash}`,
      name,
      categoryRaw: record.category || undefined,
      phone: record.phone || undefined,
      email: record.email || undefined,
      website: record.website || undefined,
      address: record.address || undefined,
      city: record.city || undefined,
      state: record.state || undefined,
      country: record.country || undefined,
      latitude: record.latitude ? Number(record.latitude) : undefined,
      longitude: record.longitude ? Number(record.longitude) : undefined,
      rawPayload: record
    });
  }

  return rows;
}
