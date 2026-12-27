import { Prisma } from "@daljir/database";
import type { ColumnSpec, ImportIssue } from "./types.js";

const BOOLEAN_TRUE = ["yes", "y", "true", "1", "haa", "ha"];
const BOOLEAN_FALSE = ["no", "n", "false", "0", "maya", "may"];

export const norm = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[*()]/g, "")
    .replace(/[\s_\-./]+/g, " ")
    .trim();

export type Coerced = string | boolean | Prisma.Decimal | null;

/**
 * Turns one cell into its typed value, or records why it cannot be used.
 * Empty optional cells become null.
 */
export function coerceCell(spec: ColumnSpec, raw: string | undefined, row: number, issues: ImportIssue[]): Coerced {
  const value = (raw ?? "").trim();
  const issue = (code: ImportIssue["code"], params?: ImportIssue["params"]) => {
    issues.push({ row, column: spec.key, code, params });
    return null;
  };
  if (!value) return spec.required ? issue("required") : null;
  if (spec.max && value.length > spec.max && (spec.kind === "text" || spec.kind === "email" || spec.kind === "phone")) {
    return issue("tooLong", { max: spec.max });
  }
  switch (spec.kind) {
    case "text":
      return value;
    case "email":
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value.toLowerCase() : issue("invalidEmail");
    case "phone": {
      const compact = value.replace(/[\s().-]/g, "");
      return /^\+?\d{7,15}$/.test(compact) ? compact : issue("invalidPhone");
    }
    case "boolean": {
      const word = norm(value);
      if (BOOLEAN_TRUE.includes(word)) return true;
      if (BOOLEAN_FALSE.includes(word)) return false;
      return issue("invalidChoice", { allowed: "yes / no" });
    }
    case "choice": {
      const word = norm(value);
      for (const [canonical, words] of Object.entries(spec.choices ?? {})) {
        if (norm(canonical) === word || words.some((candidate) => norm(candidate) === word)) return canonical;
      }
      return issue("invalidChoice", {
        allowed: Object.values(spec.choices ?? {})
          .map((words) => words[0])
          .join(" / "),
      });
    }
    case "money":
    case "quantity":
    case "percent": {
      // Accept "1,250.50" and "1250,5"; refuse anything else that is not a plain number.
      const cleaned = value.replace(/\s/g, "").replace(/^[$€£]/, "");
      const normalised = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)
        ? cleaned.replace(/,/g, "")
        : /^-?\d+,\d+$/.test(cleaned)
          ? cleaned.replace(",", ".")
          : cleaned;
      if (!/^-?\d+(\.\d+)?$/.test(normalised)) return issue("notNumber");
      const number = new Prisma.Decimal(normalised);
      const decimals = spec.kind === "quantity" ? 3 : 2;
      if (number.decimalPlaces() > decimals) return issue("tooManyDecimals", { max: decimals });
      if (spec.min !== undefined && number.lt(spec.min)) return issue("belowMin", { min: spec.min });
      if (spec.max !== undefined && number.gt(spec.max)) return issue("aboveMax", { max: spec.max });
      return number;
    }
  }
}
