import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { computeZakat, type ZakatChoices } from "../modules/zakat/domain/zakat.js";
import { createLimitedMember, registerAndOnboard } from "./customers-test-helpers.js";
import { createProduct } from "./sales-test-helpers.js";

const app = createApp();
const D = (value: string | number) => new Prisma.Decimal(value);

describe("Zakat arithmetic", () => {
  const figures = {
    cash: D(10000),
    inventoryCost: D(6000),
    inventorySelling: D(8000),
    receivablesGood: D(3000),
    receivablesDoubtful: D(1000),
    payables: D(4000),
  };
  const gold: ZakatChoices = {
    valuation: "COST",
    nisabBasis: "GOLD",
    metalPricePerGram: D(100),
    yearBasis: "LUNAR",
    includeDoubtful: false,
    otherAssets: D(0),
    otherLiabilities: D(0),
  };

  it("adds cash, stock and good receivables, takes off what is owed, and charges 2.5% above the nisab", () => {
    const result = computeZakat(figures, gold);
    expect(result.zakatableAmount.toFixed(2)).toBe("15000.00");
    expect(result.nisabAmount.toFixed(2)).toBe("8500.00");
    expect(result.zakatDue.toFixed(2)).toBe("375.00");
  });

  it("follows the owner's choices: selling price, doubtful debts, solar year, other assets and debts", () => {
    expect(computeZakat(figures, { ...gold, valuation: "SELLING" }).zakatDue.toFixed(2)).toBe("425.00");
    expect(computeZakat(figures, { ...gold, includeDoubtful: true }).zakatableAmount.toFixed(2)).toBe("16000.00");
    expect(computeZakat(figures, { ...gold, yearBasis: "SOLAR" }).zakatDue.toFixed(2)).toBe("386.55");
    const extra = computeZakat(figures, { ...gold, otherAssets: D(500), otherLiabilities: D(1500) });
    expect(extra.zakatableAmount.toFixed(2)).toBe("14000.00");
  });

  it("owes nothing below the nisab, or when debts are larger than the assets", () => {
    const small = { ...figures, cash: D(1000), inventoryCost: D(1000), receivablesGood: D(0), payables: D(0) };
    const below = computeZakat(small, gold);
    expect(below.reachesNisab).toBe(false);
    expect(below.zakatDue.toFixed(2)).toBe("0.00");
    // Silver gives a much lower nisab: 595 g at 1.00 is 595.
    expect(computeZakat(small, { ...gold, nisabBasis: "SILVER", metalPricePerGram: D(1) }).zakatDue.toFixed(2)).toBe(
      "50.00",
    );
    const owing = computeZakat({ ...figures, payables: D(50000) }, gold);
    expect(owing.zakatableAmount.isNegative()).toBe(true);
    expect(owing.zakatDue.toFixed(2)).toBe("0.00");
  });
});

describe("Zakat from the books", () => {
  it("reads cash, stock, receivables and supplier debts, then saves and records payment", async () => {
    const owner = await registerAndOnboard(app, "Zakat");
    const product = await createProduct({ businessId: owner.businessId, sellingPrice: "10.00", costPrice: "5.00" });
    const supplier = await owner.agent.post("/api/v1/suppliers").send({ name: "Zakat Supplier" });
    const purchase = await owner.agent.post("/api/v1/purchases").send({
      supplierId: supplier.body.data.id,
      warehouseId: owner.warehouseId,
      items: [{ productId: product.id, quantity: 20, unitCost: 5 }],
    });
    expect(purchase.status, JSON.stringify(purchase.body)).toBe(201);
    const cashSale = await owner.agent.post("/api/v1/sales").send({
      branchId: owner.branchId,
      warehouseId: owner.warehouseId,
      type: "CASH",
      items: [{ productId: product.id, quantity: 5, unitPrice: 10 }],
    });
    expect(cashSale.status, JSON.stringify(cashSale.body)).toBe(201);
    const customer = await owner.agent
      .post("/api/v1/customers")
      .send({ fullName: "Zakat Customer", phone: "+252615550001", creditLimit: 100 });
    const creditSale = await owner.agent.post("/api/v1/sales").send({
      branchId: owner.branchId,
      warehouseId: owner.warehouseId,
      customerId: customer.body.data.id,
      type: "CREDIT",
      dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      items: [{ productId: product.id, quantity: 3, unitPrice: 10 }],
    });
    expect(creditSale.status, JSON.stringify(creditSale.body)).toBe(201);
    const cashIn = cashSale.body.data.totalAmount as string;
    const owed = creditSale.body.data.totalAmount as string;

    const figures = await owner.agent.get("/api/v1/zakat/figures");
    expect(figures.status, JSON.stringify(figures.body)).toBe(200);
    expect(figures.body.data).toMatchObject({
      currency: "USD",
      cash: cashIn,
      inventoryCost: "60.00",
      inventorySelling: "120.00",
      receivablesGood: owed,
      receivablesDoubtful: "0.00",
      payables: purchase.body.data.amountDue,
    });

    // A debt more than 180 days past due is shown apart, for the owner to decide.
    await prisma.customerDebt.updateMany({
      where: { businessId: owner.businessId, customerId: customer.body.data.id },
      data: { dueDate: new Date(Date.now() - 200 * 24 * 60 * 60 * 1000) },
    });
    const later = await owner.agent.get("/api/v1/zakat/figures");
    expect(later.body.data).toMatchObject({ receivablesGood: "0.00", receivablesDoubtful: owed });

    const choices = { valuation: "SELLING", nisabBasis: "SILVER", metalPricePerGram: 0.1 };
    const preview = await owner.agent.post("/api/v1/zakat/preview").send(choices);
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const expected = D(cashIn).plus(120).minus(D(purchase.body.data.amountDue));
    expect(preview.body.data.result).toMatchObject({
      zakatableAmount: expected.toFixed(2),
      nisabAmount: "59.50",
      rate: "0.025",
    });

    const saved = await owner.agent.post("/api/v1/zakat/calculations").send({ ...choices, notes: "Ramadan 1448" });
    expect(saved.status, JSON.stringify(saved.body)).toBe(201);
    expect(saved.body.data.zakatDue).toBe(preview.body.data.result.zakatDue);
    expect(saved.body.data.paidAt).toBeNull();

    const paid = await owner.agent
      .post(`/api/v1/zakat/calculations/${saved.body.data.id}/paid`)
      .send({ amount: 5, paidAt: new Date().toISOString() });
    expect(paid.status).toBe(200);
    expect(paid.body.data.paidAmount).toBe("5.00");
    const twice = await owner.agent.post(`/api/v1/zakat/calculations/${saved.body.data.id}/paid`).send({ amount: 5 });
    expect(twice.status).toBe(409);

    const list = await owner.agent.get("/api/v1/zakat/calculations");
    expect(list.body.data[0]).toMatchObject({ id: saved.body.data.id, notes: "Ramadan 1448", paidAmount: "5.00" });

    const cashier = await createLimitedMember(app, owner, "ZakatCashier", ["sales.create", "sales.read"]);
    expect((await cashier.agent.get("/api/v1/zakat/figures")).status).toBe(403);
  });
});
