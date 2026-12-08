import { z } from "zod";
import { finalizeIncidentQuality } from "../ingest/quality";
import type { FirearmType, SeedIncident, Severity } from "../types";
import { FIREARM_TYPES, SEVERITIES } from "../types";

const COUNTRY_VALUES = ["US", "CA", "MX"] as const;

export const enrichmentSchema = z.object({
  city: z.string().nullable().optional(),
  stateProvince: z.string().nullable().optional(),
  country: z.enum(COUNTRY_VALUES).nullable().optional(),
  subspecies: z.string().nullable().optional(),
  severity: z.enum(SEVERITIES).optional(),
  firearmType: z.enum(FIREARM_TYPES).nullable().optional(),
  caliber: z.string().nullable().optional(),
  shotsFired: z.number().int().nullable().optional(),
  summary: z.string().optional(),
  victimName: z.string().nullable().optional(),
  victimAge: z.number().int().nullable().optional(),
  incidentDate: z.string().nullable().optional(),
  dateEstimated: z.boolean().nullable().optional(),
  isHumanIncident: z.boolean().nullable().optional(),
});

export type EnrichmentFields = z.infer<typeof enrichmentSchema>;

/** JSON Schema for llama-server / OpenAI `json_schema` structured output. */
export const ENRICHMENT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    city: { type: ["string", "null"] },
    stateProvince: { type: ["string", "null"] },
    country: { type: ["string", "null"], enum: [...COUNTRY_VALUES, null] },
    subspecies: { type: ["string", "null"] },
    severity: { type: "string", enum: [...SEVERITIES] },
    firearmType: { type: ["string", "null"], enum: [...FIREARM_TYPES, null] },
    caliber: { type: ["string", "null"] },
    shotsFired: { type: ["integer", "null"] },
    summary: { type: "string" },
    victimName: { type: ["string", "null"] },
    victimAge: { type: ["integer", "null"] },
    incidentDate: { type: ["string", "null"] },
    dateEstimated: { type: ["boolean", "null"] },
    isHumanIncident: { type: ["boolean", "null"] },
  },
  required: [
    "city",
    "stateProvince",
    "country",
    "subspecies",
    "severity",
    "firearmType",
    "caliber",
    "shotsFired",
    "summary",
    "victimName",
    "victimAge",
    "incidentDate",
    "dateEstimated",
    "isHumanIncident",
  ],
} as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function coerceCountry(value: unknown): unknown {
  if (value == null) return null;
  if (typeof value !== "string") return value;
  const trimmed = value.trim().toUpperCase();
  if (trimmed === "USA" || trimmed === "UNITED STATES") return "US";
  if (trimmed === "CANADA") return "CA";
  if (trimmed === "MEXICO" || trimmed === "MÉXICO") return "MX";
  if ((COUNTRY_VALUES as readonly string[]).includes(trimmed)) return trimmed;
  return value;
}

function coerceSeverity(value: unknown): unknown {
  if (value == null) return undefined;
  if (typeof value !== "string") return value;
  const normalized = value.trim().toLowerCase().replace(/[-\s]+/g, "_");
  if ((SEVERITIES as readonly string[]).includes(normalized)) return normalized as Severity;
  return value;
}

function coerceFirearm(value: unknown): unknown {
  if (value == null || value === "null" || value === "") return null;
  if (typeof value !== "string") return value;
  const normalized = value.trim().toLowerCase().replace(/[-\s]+/g, "_");
  if ((FIREARM_TYPES as readonly string[]).includes(normalized)) return normalized as FirearmType;
  return value;
}

function coerceShots(value: unknown): unknown {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return Math.trunc(n);
  }
  return value;
}

function coerceAge(value: unknown): unknown {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return Math.trunc(n);
  }
  return value;
}

function coerceIncidentDate(value: unknown): unknown {
  if (value == null || value === "") return null;
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  const m = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : trimmed.length ? trimmed : null;
}

function coerceBool(value: unknown): unknown {
  if (value == null || value === "") return null;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const s = value.trim().toLowerCase();
    if (s === "true" || s === "yes" || s === "1") return true;
    if (s === "false" || s === "no" || s === "0") return false;
  }
  return value;
}

/** Coerce enums, drop unknown keys, validate. Returns null if unusable. */
export function parseEnrichment(raw: unknown): EnrichmentFields | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const coerced = {
    city: rec.city === "" ? null : rec.city,
    stateProvince: rec.stateProvince === "" ? null : rec.stateProvince,
    country: coerceCountry(rec.country),
    subspecies: rec.subspecies === "" ? null : rec.subspecies,
    severity: coerceSeverity(rec.severity),
    firearmType: coerceFirearm(rec.firearmType),
    caliber: rec.caliber === "" ? null : rec.caliber,
    shotsFired: coerceShots(rec.shotsFired),
    summary: rec.summary,
    victimName: rec.victimName === "" ? null : rec.victimName,
    victimAge: coerceAge(rec.victimAge),
    incidentDate: coerceIncidentDate(rec.incidentDate),
    dateEstimated: coerceBool(rec.dateEstimated),
    isHumanIncident: coerceBool(rec.isHumanIncident),
  };
  const parsed = enrichmentSchema.safeParse(coerced);
  return parsed.success ? parsed.data : null;
}

const PROTECTED_KEYS = ["title", "species", "sources", "sourceType", "verified"] as const;

/** Merge LLM fields onto a heuristic incident. Protected keys never change. */
export function applyEnrichment(inc: SeedIncident, parsed: EnrichmentFields): SeedIncident {
  const next: SeedIncident = { ...inc };
  if (parsed.city !== undefined) next.city = parsed.city;
  if (parsed.stateProvince !== undefined) next.stateProvince = parsed.stateProvince;
  if (parsed.country !== undefined && parsed.country) next.country = parsed.country;
  if (parsed.subspecies !== undefined) next.subspecies = parsed.subspecies;
  if (parsed.severity !== undefined) next.severity = parsed.severity;
  if (parsed.firearmType !== undefined) next.firearmType = parsed.firearmType;
  if (parsed.caliber !== undefined) next.caliber = parsed.caliber;
  if (parsed.shotsFired !== undefined) next.shotsFired = parsed.shotsFired;
  if (typeof parsed.summary === "string" && parsed.summary.trim()) {
    next.summary = parsed.summary.slice(0, 900);
  }
  if (parsed.victimName !== undefined) next.victimName = parsed.victimName;
  if (parsed.victimAge !== undefined) next.victimAge = parsed.victimAge;
  if (typeof parsed.incidentDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.incidentDate)) {
    next.occurredAt = parsed.incidentDate;
    next.dateDisplay = parsed.incidentDate;
    next.dateEstimated = parsed.dateEstimated === true ? true : false;
    if (!next.dateEstimated) next.datePrecision = "exact";
  } else if (parsed.dateEstimated != null) {
    next.dateEstimated = parsed.dateEstimated;
  }
  if (parsed.isHumanIncident === false) {
    next.topicFlag = next.topicFlag?.startsWith("non_incident") ? next.topicFlag : "non_incident:llm";
  }
  for (const key of PROTECTED_KEYS) {
    (next as unknown as Record<string, unknown>)[key] = inc[key];
  }
  return finalizeIncidentQuality(next);
}

export function stripThinkBlocks(text: string): string {
  return text.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, "").trim();
}

/** First balanced `{...}` after stripping fences and `<think>` blocks. */
export function extractJsonObject(raw: string): unknown | null {
  let text = stripThinkBlocks(raw).trim();
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) {
        esc = false;
        continue;
      }
      if (c === "\\") {
        esc = true;
        continue;
      }
      if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
      continue;
    }
    if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1)) as unknown;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}
