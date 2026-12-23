import type { TrackingMethod } from "@prisma/client";

/**
 * Catalog rules that need no database: what a bundle may contain, and how
 * many images a product may carry.
 */

export const MAX_IMAGES_PER_PRODUCT = 20;
export const MAX_BARCODES_PER_PRODUCT = 50;

export type BundlePart = {
  productId: string;
  variantId: string | null;
  quantity: number;
};

export type LoadedComponent = {
  id: string;
  name: string;
  isBundle: boolean;
  status: "ACTIVE" | "ARCHIVED";
  trackingMethod: TrackingMethod;
  hasVariants: boolean;
  variantIds: string[];
};

/** Returns the reason a bundle composition is invalid, or null when it is fine. */
export function bundleProblem(bundleId: string, parts: BundlePart[], components: Map<string, LoadedComponent>) {
  const seen = new Set<string>();
  for (const part of parts) {
    const key = `${part.productId}:${part.variantId ?? ""}`;
    if (seen.has(key)) return "The same part is listed twice";
    seen.add(key);
    if (part.productId === bundleId) return "A bundle cannot contain itself";
    const component = components.get(part.productId);
    if (!component) return "Part not found";
    if (component.isBundle) return `${component.name} is a bundle; bundles cannot contain bundles`;
    if (component.status !== "ACTIVE") return `${component.name} is archived`;
    if (component.trackingMethod === "SERIAL") {
      return `${component.name} is tracked by serial number and cannot be part of a bundle`;
    }
    if (part.variantId && !component.variantIds.includes(part.variantId)) return "Variant not found";
    if (!part.variantId && component.hasVariants && component.variantIds.length > 0) {
      return `${component.name} has variants: say which one goes in the bundle`;
    }
  }
  return null;
}
