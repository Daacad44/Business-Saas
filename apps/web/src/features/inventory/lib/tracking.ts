import type { TrackingMethod } from "@daljir/types";

/** What a form line holds for a batch- or serial-tracked product. */
export type TrackingDraft = { batchNumber?: string; expiryDate?: string; serials?: string };

export function parseSerialList(text: string | undefined) {
  return [
    ...new Set(
      (text ?? "")
        .split(/[\n,]/)
        .map((serial) => serial.trim())
        .filter(Boolean),
    ),
  ];
}

/**
 * Batch / serial fields for one stock line, in the shape the API takes.
 * Stock coming in names its batch; stock going out may leave the batch out
 * (the API then takes the batch that expires first). Serial products always
 * name every unit.
 */
export function buildTracking(method: TrackingMethod | undefined, signedQuantity: number, draft: TrackingDraft) {
  if (method === "SERIAL") {
    const serials = parseSerialList(draft.serials);
    return serials.length ? { serials } : {};
  }
  if (method === "BATCH") {
    const batchNumber = draft.batchNumber?.trim();
    if (!batchNumber) return {};
    return {
      batches: [
        {
          batchNumber,
          quantity: Math.abs(signedQuantity),
          ...(signedQuantity > 0 && draft.expiryDate ? { expiryDate: new Date(`${draft.expiryDate}T00:00:00Z`) } : {}),
        },
      ],
    };
  }
  return {};
}
