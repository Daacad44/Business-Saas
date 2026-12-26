import type { ReorderPurchaseOrderInput } from "@daljir/validation";
import { assertWarehouseAccess } from "../../../lib/access-scope.js";
import { writeAudit } from "../../../lib/audit.js";
import { forbidden } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";
import type { TenantContext } from "../../../types/express.js";
import { insertPurchaseOrder } from "../../purchases/purchase-orders.service.js";

export type ActionActor = { tenant: TenantContext; userId: string; ipAddress: string | null };

/**
 * Turns reorder advice into a DRAFT purchase order. Always a person's
 * decision: it needs `purchases.create` and the warehouse must be theirs.
 * Used by the reorder page and by a confirmed assistant proposal. The order
 * is a draft; sending it to the supplier is the normal, separate step.
 */
export async function createReorderPurchaseOrder(
  actor: ActionActor,
  input: ReorderPurchaseOrderInput,
  source: "reorder_page" | "assistant",
) {
  if (!actor.tenant.permissions.includes("purchases.create")) {
    throw forbidden("Creating a purchase order needs the purchases.create permission");
  }
  assertWarehouseAccess(input.warehouseId, actor.tenant.scope);
  return prisma.$transaction(async (tx) => {
    const order = await insertPurchaseOrder(
      tx,
      { businessId: actor.tenant.businessId, userId: actor.userId, ipAddress: actor.ipAddress },
      {
        supplierId: input.supplierId,
        warehouseId: input.warehouseId,
        notes:
          source === "assistant" ? "Drafted from the AI assistant's reorder advice" : "Drafted from reorder advice",
        items: input.items.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          unitCost: item.unitCost,
        })),
      },
    );
    await writeAudit(
      {
        businessId: actor.tenant.businessId,
        userId: actor.userId,
        action: "intelligence.reorder_draft",
        entityType: "PurchaseOrder",
        entityId: order.id,
        metadata: { source, items: input.items.length, orderNumber: order.orderNumber },
        ipAddress: actor.ipAddress,
      },
      tx,
    );
    return order;
  });
}
