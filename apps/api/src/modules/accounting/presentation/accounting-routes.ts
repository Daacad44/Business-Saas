import { Router } from "express";
import { requireUnscoped } from "../../../lib/access-scope.js";
import { asyncHandler } from "../../../lib/async.js";
import { requireAuth } from "../../../middleware/auth.js";
import { idempotent } from "../../../middleware/idempotency.js";
import { requirePermission, requireTenant } from "../../../middleware/tenant.js";
import * as controller from "./accounting-controller.js";

/** Mounted at /api/v1/accounting. */
export const accountingRouter = Router();

// The ledger covers the whole business, so members limited to some branches cannot use it.
const read = [requireAuth, requireTenant, requirePermission("accounting.read"), requireUnscoped];
const manage = [requireAuth, requireTenant, requirePermission("accounting.manage"), requireUnscoped];

accountingRouter.get("/accounts", ...read, asyncHandler(controller.listAccounts));
accountingRouter.post("/accounts", ...manage, asyncHandler(controller.createAccount));
accountingRouter.patch("/accounts/:id", ...manage, asyncHandler(controller.updateAccount));
accountingRouter.get("/accounts/:id/ledger", ...read, asyncHandler(controller.generalLedger));

accountingRouter.get("/payment-accounts", ...read, asyncHandler(controller.listPaymentAccounts));
accountingRouter.post("/payment-accounts", ...manage, asyncHandler(controller.createPaymentAccount));
accountingRouter.patch("/payment-accounts/:id", ...manage, asyncHandler(controller.updatePaymentAccount));

accountingRouter.get("/periods", ...read, asyncHandler(controller.listPeriods));
accountingRouter.post("/periods/:id/close", ...manage, asyncHandler(controller.closePeriod));
accountingRouter.post("/periods/:id/reopen", ...manage, asyncHandler(controller.reopenPeriod));

accountingRouter.get("/journals", ...read, asyncHandler(controller.listEntries));
accountingRouter.get("/journals/:id", ...read, asyncHandler(controller.getEntry));
accountingRouter.post("/journals", ...manage, idempotent, asyncHandler(controller.createDraft));
accountingRouter.put("/journals/:id", ...manage, asyncHandler(controller.updateDraft));
accountingRouter.delete("/journals/:id", ...manage, asyncHandler(controller.deleteDraft));
accountingRouter.post("/journals/:id/post", ...manage, idempotent, asyncHandler(controller.postDraft));
accountingRouter.post("/journals/:id/reverse", ...manage, idempotent, asyncHandler(controller.reverseEntry));

accountingRouter.post("/sync", ...read, asyncHandler(controller.sync));
accountingRouter.get("/health", ...read, asyncHandler(controller.health));

accountingRouter.get("/reports/trial-balance", ...read, asyncHandler(controller.trialBalance));
accountingRouter.get("/reports/profit-and-loss", ...read, asyncHandler(controller.profitAndLoss));
accountingRouter.get("/reports/balance-sheet", ...read, asyncHandler(controller.balanceSheet));
accountingRouter.get("/reports/cash-flow", ...read, asyncHandler(controller.cashFlow));
