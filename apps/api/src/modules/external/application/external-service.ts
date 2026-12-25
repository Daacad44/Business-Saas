import { emitEvent } from "@daljir/database";
import type { Prisma } from "@prisma/client";
import type { TenantContext } from "../../../types/express.js";
import { writeAudit } from "../../../lib/audit.js";
import { conflict, notFound } from "../../../lib/errors.js";
import { prisma } from "../../../lib/prisma.js";

type Page = { page: number; pageSize: number };
const window = (query: Page) => ({ skip: (query.page - 1) * query.pageSize, take: query.pageSize });
const money = (value: Prisma.Decimal | null) => (value ? value.toFixed(2) : null);
const qty = (value: Prisma.Decimal) => value.toFixed(3);

export async function listProducts(tenant: TenantContext, query: Page & { search?: string }) {
  const where: Prisma.ProductWhereInput = {
    businessId: tenant.businessId,
    ...(query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: "insensitive" } },
            { sku: { contains: query.search, mode: "insensitive" } },
            { barcode: query.search },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.product.findMany({
      where,
      include: { unit: { select: { name: true } } },
      orderBy: { name: "asc" },
      ...window(query),
    }),
    prisma.product.count({ where }),
  ]);
  return {
    total,
    rows: rows.map((row) => ({
      id: row.id,
      sku: row.sku,
      barcode: row.barcode,
      name: row.name,
      unit: row.unit?.name ?? null,
      sellingPrice: money(row.sellingPrice),
      trackStock: row.trackStock,
      status: row.status,
      updatedAt: row.updatedAt.toISOString(),
    })),
  };
}

export async function listStock(tenant: TenantContext, query: Page & { warehouseId?: string; productId?: string }) {
  const where: Prisma.StockLevelWhereInput = {
    businessId: tenant.businessId,
    ...(query.productId ? { productId: query.productId } : {}),
    ...(query.warehouseId ? { warehouseId: query.warehouseId } : {}),
    // A key made by a branch-limited employee sees only their warehouses.
    ...(tenant.scope ? { AND: [{ warehouseId: { in: tenant.scope.warehouseIds } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.stockLevel.findMany({
      where,
      include: {
        product: { select: { sku: true, name: true } },
        variant: { select: { name: true } },
        warehouse: { select: { code: true, name: true } },
      },
      orderBy: [{ warehouseId: "asc" }, { productId: "asc" }],
      ...window(query),
    }),
    prisma.stockLevel.count({ where }),
  ]);
  return {
    total,
    rows: rows.map((row) => ({
      productId: row.productId,
      sku: row.product.sku,
      productName: row.product.name,
      variantId: row.variantId,
      variantName: row.variant?.name ?? null,
      warehouseId: row.warehouseId,
      warehouseCode: row.warehouse.code,
      quantity: qty(row.quantity),
      reserved: qty(row.reservedQuantity),
      available: qty(row.quantity.minus(row.reservedQuantity)),
      updatedAt: row.updatedAt.toISOString(),
    })),
  };
}

function customerDto(row: {
  id: string;
  type: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  currentBalance: Prisma.Decimal;
  creditLimit: Prisma.Decimal;
  createdAt: Date;
}) {
  return {
    id: row.id,
    type: row.type,
    fullName: row.fullName,
    phone: row.phone,
    email: row.email,
    balance: row.currentBalance.toFixed(2),
    creditLimit: row.creditLimit.toFixed(2),
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listCustomers(tenant: TenantContext, query: Page & { search?: string }) {
  const where: Prisma.CustomerWhereInput = {
    businessId: tenant.businessId,
    ...(query.search
      ? {
          OR: [
            { fullName: { contains: query.search, mode: "insensitive" } },
            { phone: { contains: query.search } },
            { email: { contains: query.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.customer.findMany({ where, orderBy: { createdAt: "desc" }, ...window(query) }),
    prisma.customer.count({ where }),
  ]);
  return { total, rows: rows.map(customerDto) };
}

export async function createCustomer(
  tenant: TenantContext,
  userId: string,
  input: {
    type: "INDIVIDUAL" | "BUSINESS";
    fullName: string;
    phone?: string;
    email?: string;
    address?: string;
    notes?: string;
  },
) {
  if (input.phone) {
    const taken = await prisma.customer.findUnique({
      where: { businessId_phone: { businessId: tenant.businessId, phone: input.phone } },
    });
    if (taken) throw conflict("A customer with this phone number already exists");
  }
  const customer = await prisma.$transaction(async (tx) => {
    const created = await tx.customer.create({
      data: {
        businessId: tenant.businessId,
        type: input.type,
        fullName: input.fullName,
        phone: input.phone,
        email: input.email,
        address: input.address,
        notes: input.notes,
      },
    });
    await emitEvent(tx, tenant.businessId, "customer.created", {
      customerId: created.id,
      fullName: created.fullName,
      phone: created.phone,
      email: created.email,
      type: created.type,
    });
    await writeAudit(
      {
        businessId: tenant.businessId,
        userId,
        action: "customer.create",
        entityType: "Customer",
        entityId: created.id,
      },
      tx,
    );
    return created;
  });
  return customerDto(customer);
}

const saleInclude = {
  items: { include: { product: { select: { sku: true, name: true } } } },
  invoice: { select: { invoiceNumber: true, amountPaid: true, amountDue: true, status: true } },
  branch: { select: { code: true } },
} satisfies Prisma.SaleInclude;

function saleDto(row: Prisma.SaleGetPayload<{ include: typeof saleInclude }>, withItems: boolean) {
  return {
    id: row.id,
    saleNumber: row.saleNumber,
    status: row.status,
    type: row.type,
    branchCode: row.branch.code,
    customerId: row.customerId,
    subtotal: money(row.subtotal),
    discount: money(row.discountAmount),
    tax: money(row.taxAmount),
    total: money(row.totalAmount),
    invoice: row.invoice
      ? {
          number: row.invoice.invoiceNumber,
          status: row.invoice.status,
          amountPaid: money(row.invoice.amountPaid),
          amountDue: money(row.invoice.amountDue),
        }
      : null,
    soldAt: row.soldAt.toISOString(),
    ...(withItems
      ? {
          items: row.items.map((item) => ({
            productId: item.productId,
            sku: item.product.sku,
            name: item.product.name,
            quantity: qty(item.quantity),
            unitPrice: money(item.unitPrice),
            total: money(item.totalAmount),
          })),
        }
      : {}),
  };
}

function saleScope(tenant: TenantContext): Prisma.SaleWhereInput {
  return tenant.scope ? { branchId: { in: tenant.scope.branchIds } } : {};
}

export async function listSales(tenant: TenantContext, query: Page & { from?: Date; to?: Date; customerId?: string }) {
  const where: Prisma.SaleWhereInput = {
    businessId: tenant.businessId,
    status: { not: "DRAFT" },
    ...saleScope(tenant),
    ...(query.customerId ? { customerId: query.customerId } : {}),
    ...(query.from || query.to
      ? { soldAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lt: query.to } : {}) } }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.sale.findMany({ where, include: saleInclude, orderBy: { soldAt: "desc" }, ...window(query) }),
    prisma.sale.count({ where }),
  ]);
  return { total, rows: rows.map((row) => saleDto(row, false)) };
}

export async function getSale(tenant: TenantContext, id: string) {
  const row = await prisma.sale.findFirst({
    where: { id, businessId: tenant.businessId, ...saleScope(tenant) },
    include: saleInclude,
  });
  if (!row) throw notFound("Sale not found");
  return saleDto(row, true);
}

export async function listDebts(tenant: TenantContext, query: Page & { customerId?: string; open: boolean }) {
  const where: Prisma.CustomerDebtWhereInput = {
    businessId: tenant.businessId,
    ...(query.customerId ? { customerId: query.customerId } : {}),
    ...(query.open ? { status: { notIn: ["PAID", "CANCELLED"] } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.customerDebt.findMany({
      where,
      include: { invoice: { select: { invoiceNumber: true } }, customer: { select: { fullName: true } } },
      orderBy: { dueDate: "asc" },
      ...window(query),
    }),
    prisma.customerDebt.count({ where }),
  ]);
  return {
    total,
    rows: rows.map((row) => ({
      id: row.id,
      invoiceNumber: row.invoice.invoiceNumber,
      customerId: row.customerId,
      customerName: row.customer.fullName,
      status: row.status,
      principal: money(row.principalAmount),
      paid: money(row.amountPaid),
      outstanding: money(row.outstandingAmount),
      dueDate: row.dueDate.toISOString(),
    })),
  };
}
