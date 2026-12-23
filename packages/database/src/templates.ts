import { MODULE_KEYS, type BusinessType, type ModuleKey } from "@daljir/types";
import { z } from "zod";

export const businessTemplateConfigSchema = z.object({
  modules: z.array(z.enum(MODULE_KEYS)).min(1),
  units: z.array(z.object({ name: z.string().min(1), symbol: z.string().min(1) })),
  categories: z.array(z.string().min(1)),
  tracking: z.object({ batch: z.boolean(), expiry: z.boolean(), serial: z.boolean() }),
  productAttributes: z.array(z.string().min(1)),
});
export type BusinessTemplateConfig = z.infer<typeof businessTemplateConfigSchema>;

export type BusinessTemplateDefinition = {
  code: string;
  name: string;
  businessType: BusinessType;
  /** Raise this when `config` changes. Published versions are never edited. */
  version: number;
  config: BusinessTemplateConfig;
};

const PIECE = { name: "Piece", symbol: "pc" };
const BOX = { name: "Box", symbol: "box" };
const CARTON = { name: "Carton", symbol: "ctn" };
const KG = { name: "Kilogram", symbol: "kg" };
const LITRE = { name: "Litre", symbol: "L" };
const METRE = { name: "Metre", symbol: "m" };
const BAG = { name: "Bag", symbol: "bag" };

const ALL: ModuleKey[] = [...MODULE_KEYS];
const NO_POS = ALL.filter((key) => key !== "pos");

function define(
  code: string,
  name: string,
  businessType: BusinessType,
  config: Partial<BusinessTemplateConfig>,
): BusinessTemplateDefinition {
  return {
    code,
    name,
    businessType,
    version: 1,
    config: {
      modules: ALL,
      units: [PIECE, BOX],
      categories: [],
      productAttributes: [],
      ...config,
      tracking: { batch: false, expiry: false, serial: false, ...config.tracking },
    },
  };
}

/** Blueprint 7.1. `tracking` and `productAttributes` are defaults that the catalog reads from the tenant's own copy. */
export const BUSINESS_TEMPLATES: BusinessTemplateDefinition[] = [
  define("retail", "Retail", "RETAIL", { productAttributes: ["Size", "Color"] }),
  define("supermarket", "Supermarket", "SUPERMARKET", {
    units: [PIECE, BOX, CARTON, KG, LITRE],
    categories: ["Food", "Drinks", "Household", "Personal care"],
    tracking: { batch: true, expiry: true, serial: false },
  }),
  define("wholesale", "Wholesale", "WHOLESALE", { modules: NO_POS, units: [PIECE, BOX, CARTON, BAG, KG] }),
  define("pharmacy", "Pharmacy", "PHARMACY", {
    units: [
      { name: "Tablet", symbol: "tab" },
      { name: "Strip", symbol: "strip" },
      { name: "Bottle", symbol: "btl" },
      BOX,
    ],
    categories: ["Medicines", "Medical supplies", "Personal care"],
    tracking: { batch: true, expiry: true, serial: false },
    productAttributes: ["Strength", "Dosage form"],
  }),
  define("clothing", "Clothing", "CLOTHING", {
    units: [PIECE, { name: "Pair", symbol: "pr" }],
    categories: ["Men", "Women", "Children", "Shoes"],
    productAttributes: ["Size", "Color"],
  }),
  define("electronics", "Electronics", "ELECTRONICS", {
    categories: ["Phones", "Computers", "Accessories"],
    tracking: { batch: false, expiry: false, serial: true },
    productAttributes: ["Model", "Warranty"],
  }),
  define("restaurant", "Restaurant", "RESTAURANT", {
    units: [{ name: "Portion", symbol: "ptn" }, PIECE, KG, LITRE],
    categories: ["Meals", "Drinks", "Ingredients"],
    tracking: { batch: false, expiry: true, serial: false },
  }),
  define("hardware", "Hardware", "HARDWARE", {
    units: [PIECE, BOX, KG, METRE, BAG],
    categories: ["Tools", "Building materials", "Electrical", "Plumbing"],
    productAttributes: ["Specification"],
  }),
  define("auto-parts", "Auto parts", "AUTO_PARTS", {
    units: [PIECE, { name: "Set", symbol: "set" }, LITRE],
    categories: ["Engine", "Brakes", "Body", "Oils"],
    productAttributes: ["Part number", "Vehicle compatibility"],
  }),
  define("manufacturing", "Manufacturing", "MANUFACTURING", {
    modules: NO_POS,
    units: [PIECE, KG, LITRE, METRE],
    categories: ["Raw materials", "Finished goods"],
    tracking: { batch: true, expiry: false, serial: false },
  }),
  define("agriculture", "Agriculture", "AGRICULTURE", {
    units: [KG, BAG, LITRE, PIECE],
    categories: ["Seeds", "Fertilizer", "Produce", "Equipment"],
    tracking: { batch: true, expiry: true, serial: false },
  }),
  define("distribution", "Distribution", "DISTRIBUTION", { modules: NO_POS, units: [PIECE, BOX, CARTON] }),
];
