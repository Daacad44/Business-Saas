import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { env } from "./lib/env.js";
import { forbidden, notFound } from "./lib/errors.js";
import { sendData } from "./lib/response.js";
import { correlation } from "./lib/request-context.js";
import { errorHandler } from "./middleware/error-handler.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { automationRouter } from "./modules/automation/automation.routes.js";
import { branchesRouter } from "./modules/branches/branches.routes.js";
import { businessTemplatesRouter } from "./modules/business-templates/index.js";
import { businessesRouter } from "./modules/businesses/businesses.routes.js";
import { customersRouter, debtsRouter } from "./modules/customers/customers.routes.js";
import { importsRouter } from "./modules/imports/index.js";
import { overviewRouter } from "./modules/overview/index.js";
import { notificationsRouter } from "./modules/notifications/notifications.routes.js";
import { permissionsRouter, rolesRouter } from "./modules/roles/roles.routes.js";
import { invoicesRouter, salesRouter } from "./modules/sales/sales.routes.js";
import { reportsRouter } from "./modules/reports/reports.routes.js";
import { invitationsRouter, usersRouter } from "./modules/users/users.routes.js";
import { warehousesRouter } from "./modules/warehouses/warehouses.routes.js";
import { adminRouter } from "./modules/admin/admin.routes.js";
import {
  batchesRouter,
  categoriesRouter,
  productsRouter,
  stockAdjustmentsRouter,
  stockLevelsRouter,
  stockMovementsRouter,
  stockTransfersRouter,
  unitsRouter,
} from "./modules/inventory/index.js";
import { catalogRouter } from "./modules/catalog/index.js";
import { inventoryControlRouter } from "./modules/inventory-control/index.js";
import { posRouter } from "./modules/pos/index.js";
import { crmRouter } from "./modules/crm/index.js";
import { accountingRouter } from "./modules/accounting/index.js";
import { activityRouter, employeesRouter } from "./modules/employees/index.js";
import { assistantRouter } from "./modules/assistant/index.js";
import { currencyRouter } from "./modules/currency/index.js";
import { zakatRouter } from "./modules/zakat/index.js";
import { externalRouter } from "./modules/external/index.js";
import { intelligenceRouter } from "./modules/intelligence/index.js";
import { integrationsRouter, paymentRequestsRouter } from "./modules/integrations/index.js";
import { purchaseRequestsRouter, supplierInvoicesRouter } from "./modules/procurement/index.js";
import { salesOrdersRouter } from "./modules/sales-orders/index.js";
import { expenseCategoriesRouter } from "./modules/expenses/expense-categories.routes.js";
import { expensesRouter } from "./modules/expenses/expenses.routes.js";
import { payablesRouter } from "./modules/purchases/payables.routes.js";
import { purchaseOrdersRouter } from "./modules/purchases/purchase-orders.routes.js";
import { purchasesRouter } from "./modules/purchases/purchases.routes.js";
import { adminSubscriptionsRouter, subscriptionsRouter } from "./modules/subscriptions/index.js";
import { suppliersRouter } from "./modules/purchases/suppliers.routes.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", env.TRUST_PROXY_HOPS);
  app.use(correlation);
  app.use(helmet());
  const allowedOrigins = new Set([env.WEB_ORIGIN, env.ADMIN_ORIGIN]);
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true);
        } else {
          callback(forbidden("Origin not allowed by CORS"));
        }
      },
      credentials: true,
      exposedHeaders: ["X-Correlation-Id", "Idempotency-Replayed"],
    }),
  );
  app.use(
    express.json({
      limit: "1mb",
      // Provider callbacks are verified against the exact bytes they sent.
      verify: (req, _res, buffer) => {
        if ((req as { url?: string }).url?.startsWith("/api/v1/integrations/hooks/")) {
          (req as { rawBody?: Buffer }).rawBody = Buffer.from(buffer);
        }
      },
    }),
  );
  app.use(cookieParser());

  app.get("/health", (_req, res) => {
    sendData(res, { status: "ok", service: "daljir-api" });
  });

  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/businesses", businessesRouter);
  app.use("/api/v1/currency", currencyRouter);
  app.use("/api/v1/zakat", zakatRouter);
  app.use("/api/v1/business-templates", businessTemplatesRouter);
  app.use("/api/v1/subscriptions", subscriptionsRouter);
  app.use("/api/v1/users", usersRouter);
  app.use("/api/v1/invitations", invitationsRouter);
  app.use("/api/v1/roles", rolesRouter);
  app.use("/api/v1/permissions", permissionsRouter);
  app.use("/api/v1/branches", branchesRouter);
  app.use("/api/v1/warehouses", warehousesRouter);
  app.use("/api/v1/units", unitsRouter);
  app.use("/api/v1/categories", categoriesRouter);
  app.use("/api/v1/products", productsRouter);
  app.use("/api/v1/catalog", catalogRouter);
  app.use("/api/v1/batches", batchesRouter);
  app.use("/api/v1/inventory/stock-levels", stockLevelsRouter);
  app.use("/api/v1/inventory/movements", stockMovementsRouter);
  app.use("/api/v1/inventory/adjustments", stockAdjustmentsRouter);
  app.use("/api/v1/inventory/transfers", stockTransfersRouter);
  app.use("/api/v1/inventory", inventoryControlRouter);
  app.use("/api/v1/customers", customersRouter);
  app.use("/api/v1/debts", debtsRouter);
  app.use("/api/v1/sales", salesRouter);
  app.use("/api/v1/invoices", invoicesRouter);
  app.use("/api/v1/pos", posRouter);
  app.use("/api/v1/sales-orders", salesOrdersRouter);
  app.use("/api/v1/suppliers", suppliersRouter);
  app.use("/api/v1/purchase-orders", purchaseOrdersRouter);
  app.use("/api/v1/purchase-requests", purchaseRequestsRouter);
  app.use("/api/v1/supplier-invoices", supplierInvoicesRouter);
  app.use("/api/v1/purchases", purchasesRouter);
  app.use("/api/v1/payables", payablesRouter);
  app.use("/api/v1/expense-categories", expenseCategoriesRouter);
  app.use("/api/v1/expenses", expensesRouter);
  app.use("/api/v1/reports", reportsRouter);
  app.use("/api/v1/accounting", accountingRouter);
  app.use("/api/v1/employees", employeesRouter);
  app.use("/api/v1/activity", activityRouter);
  app.use("/api/v1/integrations", integrationsRouter);
  app.use("/api/v1/payment-requests", paymentRequestsRouter);
  app.use("/api/v1/intelligence", intelligenceRouter);
  app.use("/api/v1/assistant", assistantRouter);
  app.use("/api/ext/v1", externalRouter);
  app.use("/api/v1/admin", adminRouter);
  app.use("/api/v1/admin", adminSubscriptionsRouter);
  app.use("/api/v1/automation", automationRouter);
  app.use("/api/v1/notifications", notificationsRouter);
  app.use("/api/v1/overview", overviewRouter);
  app.use("/api/v1/imports", importsRouter);
  app.use("/api/v1", crmRouter);

  app.use((_req, _res, next) => next(notFound("Route not found")));
  app.use(errorHandler);
  return app;
}
