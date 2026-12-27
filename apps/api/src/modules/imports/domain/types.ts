export const IMPORT_ENTITIES = ["products", "openingStock", "customers", "suppliers", "categories"] as const;
export type ImportEntity = (typeof IMPORT_ENTITIES)[number];

export type ColumnKind = "text" | "money" | "quantity" | "percent" | "boolean" | "choice" | "email" | "phone";

export type ColumnSpec = {
  key: string;
  kind: ColumnKind;
  required?: boolean;
  max?: number;
  min?: number;
  /** For "choice": canonical value → words accepted for it (any language). */
  choices?: Record<string, string[]>;
  /** For template drop-downs filled from the business's own data. */
  list?: "categories" | "brands" | "units" | "warehouses" | "groups";
  example?: string;
};

/** Problem codes; the screen words them in the user's language. */
export type IssueCode =
  | "emptyFile"
  | "tooManyRows"
  | "missingColumn"
  | "unknownColumn"
  | "required"
  | "tooLong"
  | "notNumber"
  | "belowMin"
  | "aboveMax"
  | "tooManyDecimals"
  | "invalidEmail"
  | "invalidPhone"
  | "invalidChoice"
  | "duplicateInFile"
  | "exists"
  | "notFound"
  | "willCreate"
  | "trackingNeedsAdjustment"
  | "warehouseRequired"
  | "notTracked"
  | "noPermission"
  | "planLimit";

export type ImportIssue = {
  /** Spreadsheet row number (the header is row 1); 0 for the file as a whole. */
  row: number;
  column: string | null;
  code: IssueCode;
  params?: Record<string, string | number>;
};

export type RawRow = { row: number; cells: Record<string, string> };
