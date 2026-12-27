import type { PermissionKey } from "@daljir/types";
import { norm } from "./coerce.js";
import type { ColumnSpec, ImportEntity } from "./types.js";

export type EntityDefinition = {
  entity: ImportEntity;
  /** Needed to import at all. */
  permission: PermissionKey;
  columns: ColumnSpec[];
  /** Rows that identify the same thing twice in one file. */
  uniqueKeys: string[];
};

const YES_NO = { true: ["yes", "haa"], false: ["no", "maya"] };

export const DEFINITIONS: Record<ImportEntity, EntityDefinition> = {
  products: {
    entity: "products",
    permission: "inventory.create",
    uniqueKeys: ["sku", "barcode"],
    columns: [
      { key: "name", kind: "text", required: true, max: 160, example: "Bariis 50kg (Nice)" },
      { key: "sku", kind: "text", required: true, max: 64, example: "RIC-001" },
      { key: "barcode", kind: "text", max: 64, example: "6291100456789" },
      { key: "category", kind: "text", max: 120, list: "categories", example: "Cunto & Raashin" },
      { key: "brand", kind: "text", max: 120, list: "brands", example: "Nice" },
      { key: "unit", kind: "text", max: 40, list: "units", example: "pcs" },
      { key: "sellingPrice", kind: "money", required: true, min: 0.01, example: "56.00" },
      { key: "costPrice", kind: "money", min: 0, example: "48.00" },
      { key: "taxRate", kind: "percent", min: 0, max: 100, example: "0" },
      { key: "trackStock", kind: "boolean", choices: YES_NO, example: "yes" },
      {
        key: "trackingMethod",
        kind: "choice",
        choices: { NONE: ["none", "midna"], BATCH: ["batch", "dufcad"], SERIAL: ["serial", "taxane"] },
        example: "none",
      },
      { key: "lowStockThreshold", kind: "quantity", min: 0, example: "10" },
      { key: "description", kind: "text", max: 1000, example: "" },
      { key: "openingQuantity", kind: "quantity", min: 0, example: "120" },
      { key: "warehouse", kind: "text", max: 32, list: "warehouses", example: "WH1" },
    ],
  },
  openingStock: {
    entity: "openingStock",
    permission: "inventory.adjust",
    uniqueKeys: [],
    columns: [
      { key: "sku", kind: "text", required: true, max: 64, example: "RIC-001" },
      { key: "warehouse", kind: "text", required: true, max: 32, list: "warehouses", example: "WH1" },
      { key: "quantity", kind: "quantity", required: true, min: 0.001, example: "120" },
      { key: "unitCost", kind: "money", min: 0, example: "48.00" },
    ],
  },
  customers: {
    entity: "customers",
    permission: "customers.create",
    uniqueKeys: ["phone"],
    columns: [
      { key: "fullName", kind: "text", required: true, max: 160, example: "Cabdiraxmaan Siciid" },
      { key: "phone", kind: "phone", max: 32, example: "+252615557788" },
      { key: "email", kind: "email", max: 160, example: "cabdi@example.com" },
      {
        key: "type",
        kind: "choice",
        choices: { INDIVIDUAL: ["individual", "qof"], BUSINESS: ["business", "ganacsi"] },
        example: "individual",
      },
      { key: "address", kind: "text", max: 240, example: "Hodan, Muqdisho" },
      { key: "creditLimit", kind: "money", min: 0, example: "500" },
      { key: "group", kind: "text", max: 120, list: "groups", example: "" },
      { key: "notes", kind: "text", max: 500, example: "" },
    ],
  },
  suppliers: {
    entity: "suppliers",
    permission: "purchases.create",
    uniqueKeys: ["name"],
    columns: [
      { key: "name", kind: "text", required: true, max: 160, example: "Sahal Wholesalers" },
      { key: "phone", kind: "phone", max: 32, example: "+252614442211" },
      { key: "email", kind: "email", max: 160, example: "sales@sahal.so" },
      { key: "address", kind: "text", max: 240, example: "Bakaaraha, Muqdisho" },
      { key: "contactPerson", kind: "text", max: 120, example: "Axmed Cali" },
      { key: "notes", kind: "text", max: 500, example: "" },
    ],
  },
  categories: {
    entity: "categories",
    permission: "inventory.create",
    uniqueKeys: ["name"],
    columns: [
      { key: "name", kind: "text", required: true, max: 120, example: "Cabitaan" },
      { key: "parent", kind: "text", max: 120, list: "categories", example: "" },
      { key: "description", kind: "text", max: 240, example: "" },
    ],
  },
};

/** Column headings in both languages; a file may use either, or the plain key. */
export const HEADERS: Record<"en" | "so", Record<string, string>> = {
  en: {
    name: "Name",
    sku: "SKU",
    barcode: "Barcode",
    category: "Category",
    brand: "Brand",
    unit: "Unit",
    sellingPrice: "Selling price",
    costPrice: "Cost price",
    taxRate: "Tax %",
    trackStock: "Track stock",
    trackingMethod: "Tracking",
    lowStockThreshold: "Low stock level",
    description: "Description",
    openingQuantity: "Opening quantity",
    warehouse: "Warehouse code",
    quantity: "Quantity",
    unitCost: "Unit cost",
    fullName: "Full name",
    phone: "Phone",
    email: "Email",
    type: "Type",
    address: "Address",
    creditLimit: "Credit limit",
    group: "Customer group",
    notes: "Notes",
    contactPerson: "Contact person",
    parent: "Parent category",
  },
  so: {
    name: "Magaca",
    sku: "SKU",
    barcode: "Baarkoodh",
    category: "Qaybta",
    brand: "Brand",
    unit: "Cabbirka",
    sellingPrice: "Qiimaha iibka",
    costPrice: "Qiimaha iibsiga",
    taxRate: "Canshuur %",
    trackStock: "La soco kaydka",
    trackingMethod: "Habka la socodka",
    lowStockThreshold: "Heerka alaab yar",
    description: "Faahfaahin",
    openingQuantity: "Tirada bilowga",
    warehouse: "Koodhka bakhaarka",
    quantity: "Tirada",
    unitCost: "Qiimaha halkii",
    fullName: "Magaca buuxa",
    phone: "Taleefan",
    email: "Email",
    type: "Nooca",
    address: "Cinwaan",
    creditLimit: "Xadka deynta",
    group: "Kooxda macmiilka",
    notes: "Qoraal",
    contactPerson: "Qofka la xiriiro",
    parent: "Qaybta waalidka",
  },
};

/** Which column a heading means, whatever language it is in. Unknown headings return null. */
export function columnForHeading(definition: EntityDefinition, heading: string): string | null {
  const wanted = norm(heading);
  if (!wanted) return null;
  for (const column of definition.columns) {
    if ([column.key, HEADERS.en[column.key], HEADERS.so[column.key]].some((label) => label && norm(label) === wanted)) {
      return column.key;
    }
  }
  return null;
}
