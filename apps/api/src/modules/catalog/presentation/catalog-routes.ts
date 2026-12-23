import { Router } from "express";
import { asyncHandler } from "../../../lib/async.js";
import { requireAuth } from "../../../middleware/auth.js";
import { requireAnyPermission, requirePermission, requireTenant } from "../../../middleware/tenant.js";
import * as controller from "./catalog-controller.js";

/**
 * /api/v1/catalog — brands, attributes, barcodes, images, pack units and
 * bundle parts. Reading is open to anyone who sells (the POS scans barcodes);
 * changing the catalog needs inventory.create.
 */
export const catalogRouter = Router();

const read = [requireAuth, requireTenant, requireAnyPermission("inventory.read", "sales.create", "sales.update")];
const write = [requireAuth, requireTenant, requirePermission("inventory.create")];

catalogRouter.get("/lookup", ...read, asyncHandler(controller.lookup));

catalogRouter.get("/brands", ...read, asyncHandler(controller.listBrands));
catalogRouter.post("/brands", ...write, asyncHandler(controller.createBrand));
catalogRouter.patch("/brands/:id", ...write, asyncHandler(controller.updateBrand));
catalogRouter.delete("/brands/:id", ...write, asyncHandler(controller.archiveBrand));

catalogRouter.get("/attributes", ...read, asyncHandler(controller.listAttributes));
catalogRouter.post("/attributes", ...write, asyncHandler(controller.createAttribute));
catalogRouter.patch("/attributes/:id", ...write, asyncHandler(controller.updateAttribute));
catalogRouter.delete("/attributes/:id", ...write, asyncHandler(controller.deleteAttribute));
catalogRouter.post("/attributes/:id/values", ...write, asyncHandler(controller.addAttributeValue));
catalogRouter.delete("/attributes/:id/values/:valueId", ...write, asyncHandler(controller.removeAttributeValue));

catalogRouter.get("/products/:productId/barcodes", ...read, asyncHandler(controller.listBarcodes));
catalogRouter.post("/products/:productId/barcodes", ...write, asyncHandler(controller.addBarcode));
catalogRouter.delete("/products/:productId/barcodes/:id", ...write, asyncHandler(controller.removeBarcode));

catalogRouter.get("/products/:productId/images", ...read, asyncHandler(controller.listImages));
catalogRouter.post("/products/:productId/images", ...write, asyncHandler(controller.addImage));
catalogRouter.delete("/products/:productId/images/:id", ...write, asyncHandler(controller.removeImage));

catalogRouter.get("/products/:productId/units", ...read, asyncHandler(controller.listUnits));
catalogRouter.post("/products/:productId/units", ...write, asyncHandler(controller.addUnit));
catalogRouter.delete("/products/:productId/units/:id", ...write, asyncHandler(controller.removeUnit));

catalogRouter.get("/products/:productId/bundle-items", ...read, asyncHandler(controller.getBundleItems));
catalogRouter.put("/products/:productId/bundle-items", ...write, asyncHandler(controller.setBundleItems));
