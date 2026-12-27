import ExcelJS from "exceljs";
import { badRequest } from "../../../lib/errors.js";
import { parseCsv } from "../domain/csv.js";
import { columnForHeading, type EntityDefinition } from "../domain/definitions.js";
import type { ImportIssue, RawRow } from "../domain/types.js";

export const MAX_ROWS = 5000;
export const MAX_BYTES = 5 * 1024 * 1024;

function isXlsx(buffer: Buffer) {
  // XLSX files are ZIP archives.
  return buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04;
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("result" in value) return cellText((value as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue);
    if ("richText" in value) return (value as ExcelJS.CellRichTextValue).richText.map((part) => part.text).join("");
    if ("text" in value) return String((value as ExcelJS.CellHyperlinkValue).text);
    if ("error" in value) return "";
  }
  return String(value);
}

async function readGrid(buffer: Buffer): Promise<string[][]> {
  if (isXlsx(buffer)) {
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    } catch {
      throw badRequest("The file could not be read as an Excel workbook");
    }
    // Our templates keep the data on a sheet named "Data"; otherwise the first sheet.
    const sheet = workbook.getWorksheet("Data") ?? workbook.worksheets[0];
    if (!sheet) return [];
    const grid: string[][] = [];
    sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      const values = row.values as ExcelJS.CellValue[];
      grid[rowNumber - 1] = values.slice(1).map(cellText);
    });
    return Array.from(grid, (row) => row ?? []);
  }
  const text = buffer.toString("utf8");
  if (text.includes("\u0000")) throw badRequest("Upload an Excel (.xlsx) or CSV file");
  return parseCsv(text);
}

/**
 * Reads an uploaded file into rows keyed by column, matching headings in
 * English or Somali. Missing required columns are errors; unknown headings
 * are warnings, and their cells are ignored.
 */
export async function readRows(definition: EntityDefinition, buffer: Buffer) {
  if (buffer.length === 0) throw badRequest("The file is empty");
  if (buffer.length > MAX_BYTES) throw badRequest("The file is larger than 5 MB");
  const grid = await readGrid(buffer);
  const issues: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];

  const headerIndex = grid.findIndex((row) => row.some((cell) => cell.trim()));
  if (headerIndex < 0) {
    issues.push({ row: 0, column: null, code: "emptyFile" });
    return { rows: [] as RawRow[], issues, warnings };
  }
  const header = grid[headerIndex]!;
  const keys = header.map((heading) => columnForHeading(definition, heading));
  header.forEach((heading, index) => {
    if (heading.trim() && !keys[index]) {
      warnings.push({ row: headerIndex + 1, column: null, code: "unknownColumn", params: { heading: heading.trim() } });
    }
  });
  for (const column of definition.columns) {
    if (column.required && !keys.includes(column.key))
      issues.push({ row: 0, column: column.key, code: "missingColumn" });
  }

  const rows: RawRow[] = [];
  for (let index = headerIndex + 1; index < grid.length; index += 1) {
    const line = grid[index] ?? [];
    if (!line.some((cell) => cell.trim())) continue;
    const cells: Record<string, string> = {};
    line.forEach((cell, column) => {
      const key = keys[column];
      if (key && cells[key] === undefined) cells[key] = cell.trim();
    });
    rows.push({ row: index + 1, cells });
  }
  if (!rows.length) issues.push({ row: 0, column: null, code: "emptyFile" });
  if (rows.length > MAX_ROWS) issues.push({ row: 0, column: null, code: "tooManyRows", params: { max: MAX_ROWS } });
  return { rows: rows.slice(0, MAX_ROWS), issues, warnings };
}
