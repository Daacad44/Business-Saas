import ExcelJS from "exceljs";
import { prisma } from "../../../lib/prisma.js";
import { toCsvLine } from "../domain/csv.js";
import { DEFINITIONS, HEADERS } from "../domain/definitions.js";
import type { ImportEntity } from "../domain/types.js";

type Locale = "en" | "so";

const NOTES: Record<Locale, Record<string, string>> = {
  en: {
    required: "Required",
    optional: "Optional",
    text: "Text",
    money: "Amount, e.g. 12.50",
    quantity: "Quantity, up to 3 decimals",
    percent: "Percent, 0–100",
    boolean: "yes or no",
    choice: "One of",
    email: "Email address",
    phone: "Phone with country code, e.g. +252615557788",
    column: "Column",
    rule: "Rule",
    example: "Example",
    howTo:
      "Fill the Data sheet, one row per record, then upload it. Do not rename the headings. Every row is checked before anything is saved.",
    list: "Pick from the list (your own data)",
  },
  so: {
    required: "Waa qasab",
    optional: "Ikhtiyaari",
    text: "Qoraal",
    money: "Lacag, tusaale 12.50",
    quantity: "Tiro, ilaa 3 jajab",
    percent: "Boqolley, 0–100",
    boolean: "haa ama maya",
    choice: "Mid ka mid ah",
    email: "Ciwaanka email-ka",
    phone: "Taleefan leh koodhka dalka, tusaale +252615557788",
    column: "Tiirka",
    rule: "Xeerka",
    example: "Tusaale",
    howTo:
      "Buuxi xaashida Data, saf kasta hal shay, kadib soo geli. Ha beddelin cinwaannada tiirarka. Saf kasta waa la hubinayaa ka hor inta aan waxba la kaydin.",
    list: "Ka dooro liiska (xogtaada)",
  },
};

/** The business's own names for the drop-down lists. */
async function lists(businessId: string) {
  const [categories, brands, units, warehouses, groups] = await Promise.all([
    prisma.category.findMany({
      where: { businessId, status: "ACTIVE" },
      select: { name: true },
      orderBy: { name: "asc" },
    }),
    prisma.brand.findMany({ where: { businessId }, select: { name: true }, orderBy: { name: "asc" } }),
    prisma.unit.findMany({ where: { businessId }, select: { symbol: true }, orderBy: { symbol: "asc" } }),
    prisma.warehouse.findMany({ where: { businessId }, select: { code: true }, orderBy: { code: "asc" } }),
    prisma.customerGroup.findMany({
      where: { businessId, status: "ACTIVE" },
      select: { name: true },
      orderBy: { name: "asc" },
    }),
  ]);
  return {
    categories: categories.map((row) => row.name),
    brands: brands.map((row) => row.name),
    units: units.map((row) => row.symbol),
    warehouses: warehouses.map((row) => row.code),
    groups: groups.map((row) => row.name),
  };
}

export async function buildTemplate(businessId: string, entity: ImportEntity, format: "xlsx" | "csv", locale: Locale) {
  const definition = DEFINITIONS[entity];
  const headings = definition.columns.map((column) => `${HEADERS[locale][column.key]}${column.required ? " *" : ""}`);
  if (format === "csv") {
    // Excel opens UTF-8 CSV correctly only with a BOM.
    return Buffer.from(`\uFEFF${toCsvLine(headings)}\r\n`, "utf8");
  }

  const notes = NOTES[locale];
  const data = await lists(businessId);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Daljir One";
  const sheet = workbook.addWorksheet("Data", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = definition.columns.map((column, index) => ({
    header: headings[index],
    key: column.key,
    width: Math.max(14, headings[index]!.length + 4),
  }));
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.height = 22;
  definition.columns.forEach((column, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: column.required ? "FF0757F8" : "FF08173D" } };
    cell.alignment = { vertical: "middle" };
  });

  // Hidden sheet of choices for the drop-downs.
  const listSheet = workbook.addWorksheet("Lists", { state: "veryHidden" });
  const listColumns: Record<string, string> = {};
  let listIndex = 0;
  const addList = (name: string, values: string[]) => {
    if (!values.length) return;
    listIndex += 1;
    const letter = String.fromCharCode(64 + listIndex);
    values.forEach((value, row) => {
      listSheet.getCell(`${letter}${row + 1}`).value = value;
    });
    listColumns[name] = `Lists!$${letter}$1:$${letter}$${values.length}`;
  };
  for (const [name, values] of Object.entries(data)) addList(name, values);
  for (const column of definition.columns) {
    if (column.kind === "boolean") addList(`bool-${column.key}`, locale === "so" ? ["haa", "maya"] : ["yes", "no"]);
    if (column.kind === "choice") {
      addList(
        `choice-${column.key}`,
        Object.values(column.choices ?? {}).map((words) => (locale === "so" ? (words[1] ?? words[0]!) : words[0]!)),
      );
    }
  }

  definition.columns.forEach((column, index) => {
    const source =
      column.kind === "boolean"
        ? listColumns[`bool-${column.key}`]
        : column.kind === "choice"
          ? listColumns[`choice-${column.key}`]
          : column.list
            ? listColumns[column.list]
            : undefined;
    if (!source) return;
    const letter = sheet.getColumn(index + 1).letter;
    // Lists of the business's own data only suggest: a new category name is still allowed.
    const strict =
      column.kind === "boolean" || column.kind === "choice" || column.list === "units" || column.list === "warehouses";
    for (let row = 2; row <= 1001; row += 1) {
      sheet.getCell(`${letter}${row}`).dataValidation = {
        type: "list",
        allowBlank: !column.required,
        formulae: [source],
        showErrorMessage: strict,
        errorStyle: strict ? "stop" : "information",
      };
    }
  });

  const help = workbook.addWorksheet(locale === "so" ? "Tilmaamo" : "Instructions");
  help.getCell("A1").value = notes.howTo;
  help.getCell("A1").font = { bold: true };
  help.mergeCells("A1:D1");
  help.getRow(1).height = 36;
  help.getCell("A1").alignment = { wrapText: true, vertical: "middle" };
  help.addRow([]);
  const head = help.addRow([notes.column, notes.required, notes.rule, notes.example]);
  head.font = { bold: true };
  for (const column of definition.columns) {
    let rule = notes[column.kind] ?? notes.text;
    if (column.kind === "choice") {
      rule = `${notes.choice}: ${Object.values(column.choices ?? {})
        .map((words) => (locale === "so" ? (words[1] ?? words[0]) : words[0]))
        .join(", ")}`;
    }
    if (column.list) rule = `${rule}. ${notes.list}`;
    if (column.max && (column.kind === "text" || column.kind === "email")) rule = `${rule} (≤ ${column.max})`;
    help.addRow([
      HEADERS[locale][column.key],
      column.required ? notes.required : notes.optional,
      rule,
      column.example ?? "",
    ]);
  }
  help.columns = [{ width: 26 }, { width: 14 }, { width: 60 }, { width: 26 }];

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
