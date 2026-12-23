import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { createLimitedMember, registerAndOnboard } from "./purchases-test-helpers.js";

const app = createApp();
type Tenant = Awaited<ReturnType<typeof registerAndOnboard>>;

async function product(tenant: Tenant, body: Record<string, unknown>) {
  const res = await tenant.agent.post("/api/v1/products").send({ sellingPrice: 10, costPrice: 4, ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data.id as string;
}

describe("catalog: brands", () => {
  it("creates, renames, archives, and links brands to products", async () => {
    const tenant = await registerAndOnboard(app, "Brands");
    const create = await tenant.agent.post("/api/v1/catalog/brands").send({ name: "Samsung" });
    expect(create.status).toBe(201);
    expect((await tenant.agent.post("/api/v1/catalog/brands").send({ name: "Samsung" })).status).toBe(409);

    const id = await product(tenant, { name: "TV", sku: "TV1", brandId: create.body.data.id });
    const saved = await prisma.product.findUniqueOrThrow({ where: { id } });
    expect(saved.brandId).toBe(create.body.data.id);

    const list = await tenant.agent.get("/api/v1/catalog/brands");
    expect(list.body.data[0]).toMatchObject({ name: "Samsung", productCount: 1 });

    const archived = await tenant.agent.delete(`/api/v1/catalog/brands/${create.body.data.id}`);
    expect(archived.body.data.status).toBe("ARCHIVED");
  });

  it("does not let one business use or see another's brand", async () => {
    const a = await registerAndOnboard(app, "BrandA");
    const b = await registerAndOnboard(app, "BrandB");
    const brand = await a.agent.post("/api/v1/catalog/brands").send({ name: "Private label" });
    const res = await b.agent
      .post("/api/v1/products")
      .send({ name: "X", sku: "X", sellingPrice: 1, brandId: brand.body.data.id });
    expect(res.status).toBe(404);
    expect((await b.agent.patch(`/api/v1/catalog/brands/${brand.body.data.id}`).send({ name: "Mine" })).status).toBe(
      404,
    );
    expect((await b.agent.get("/api/v1/catalog/brands")).body.data).toEqual([]);
  });
});

describe("catalog: attributes", () => {
  it("defined attribute values are enforced on variants", async () => {
    const tenant = await registerAndOnboard(app, "Attributes");
    const size = await tenant.agent.post("/api/v1/catalog/attributes").send({ name: "Size", values: ["S", "M", "L"] });
    expect(size.status).toBe(201);
    expect(size.body.data.values.map((v: { value: string }) => v.value)).toEqual(["S", "M", "L"]);
    const added = await tenant.agent
      .post(`/api/v1/catalog/attributes/${size.body.data.id}/values`)
      .send({ value: "XL" });
    expect(added.body.data.values).toHaveLength(4);

    const shirt = await product(tenant, { name: "Shirt", sku: "SH" });
    const bad = await tenant.agent
      .post(`/api/v1/products/${shirt}/variants`)
      .send({ name: "Shirt Medium", sku: "SH-MED", sellingPrice: 10, attributes: { Size: "Medium" } });
    expect(bad.status).toBe(400);
    const good = await tenant.agent
      .post(`/api/v1/products/${shirt}/variants`)
      .send({ name: "Shirt M", sku: "SH-M", sellingPrice: 10, attributes: { Size: "M", Fabric: "cotton" } });
    expect(good.status, JSON.stringify(good.body)).toBe(201);
  });
});

describe("catalog: barcodes", () => {
  it("a code is unique across products and variants, and lookup resolves products, variants and packs", async () => {
    const tenant = await registerAndOnboard(app, "Barcodes");
    const soda = await product(tenant, { name: "Soda", sku: "SODA", barcode: "1001" });
    const juice = await product(tenant, { name: "Juice", sku: "JUICE" });

    // The primary code lives in product_barcodes too.
    expect((await tenant.agent.get(`/api/v1/catalog/products/${soda}/barcodes`)).body.data).toHaveLength(1);

    // Another product cannot take it, neither as product code nor as variant code.
    expect((await tenant.agent.patch(`/api/v1/products/${juice}`).send({ barcode: "1001" })).status).toBe(409);
    const variant = await tenant.agent
      .post(`/api/v1/products/${juice}/variants`)
      .send({ name: "Juice 1L", sku: "JUICE-1L", sellingPrice: 3, barcode: "1001" });
    expect(variant.status).toBe(409);

    // A pack barcode: one scan = one crate of 24.
    const unit = await tenant.agent.post("/api/v1/units").send({ name: "Crate", symbol: "crate" });
    const pack = await tenant.agent
      .post(`/api/v1/catalog/products/${soda}/units`)
      .send({ unitId: unit.body.data.id, conversionFactor: 24, sellingPrice: 200 });
    expect(pack.status, JSON.stringify(pack.body)).toBe(201);
    expect(pack.body.data.conversionFactor).toBe("24.000000");
    const packCode = await tenant.agent
      .post(`/api/v1/catalog/products/${soda}/barcodes`)
      .send({ code: "2001", productUnitId: pack.body.data.id });
    expect(packCode.status).toBe(201);
    expect(packCode.body.data.isPrimary).toBe(false);

    const scan = await tenant.agent.get("/api/v1/catalog/lookup").query({ code: "2001" });
    expect(scan.status).toBe(200);
    expect(scan.body.data.product.id).toBe(soda);
    expect(scan.body.data.packUnit.conversionFactor).toBe("24.000000");
    expect((await tenant.agent.get("/api/v1/catalog/lookup").query({ code: "nope" })).status).toBe(404);

    // Search by any code.
    const search = await tenant.agent.get("/api/v1/products").query({ search: "2001" });
    expect(search.body.data.map((p: { id: string }) => p.id)).toEqual([soda]);

    // Removing the primary code clears the product's barcode field.
    const primary = (await tenant.agent.get(`/api/v1/catalog/products/${soda}/barcodes`)).body.data.find(
      (row: { isPrimary: boolean }) => row.isPrimary,
    );
    expect((await tenant.agent.delete(`/api/v1/catalog/products/${soda}/barcodes/${primary.id}`)).status).toBe(200);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: soda } })).barcode).toBeNull();
  });

  it("cashiers can scan but do not see cost and cannot change the catalog", async () => {
    const owner = await registerAndOnboard(app, "ScanOwner");
    await product(owner, { name: "Bread", sku: "BREAD", barcode: "3001" });
    const cashier = await createLimitedMember(app, owner, "Cashier", ["sales.create"]);
    const scan = await cashier.agent.get("/api/v1/catalog/lookup").query({ code: "3001" });
    expect(scan.status).toBe(200);
    expect(scan.body.data.product.costPrice).toBeNull();
    expect((await cashier.agent.post("/api/v1/catalog/brands").send({ name: "Nope" })).status).toBe(403);
  });
});

describe("catalog: images", () => {
  it("keeps exactly one primary image and accepts only https URLs", async () => {
    const tenant = await registerAndOnboard(app, "Images");
    const id = await product(tenant, { name: "Chair", sku: "CH" });
    const url = (n: number) => `https://cdn.example.com/chair-${n}.jpg`;
    expect(
      (await tenant.agent.post(`/api/v1/catalog/products/${id}/images`).send({ url: "http://x.com/a.jpg" })).status,
    ).toBe(400);
    const first = await tenant.agent.post(`/api/v1/catalog/products/${id}/images`).send({ url: url(1) });
    expect(first.body.data.isPrimary).toBe(true);
    const second = await tenant.agent
      .post(`/api/v1/catalog/products/${id}/images`)
      .send({ url: url(2), isPrimary: true });
    expect(second.body.data.isPrimary).toBe(true);
    await tenant.agent.delete(`/api/v1/catalog/products/${id}/images/${second.body.data.id}`);
    const left = (await tenant.agent.get(`/api/v1/catalog/products/${id}/images`)).body.data;
    expect(left).toHaveLength(1);
    expect(left[0].isPrimary).toBe(true);
  });
});

describe("catalog: bundles", () => {
  it("validates parts: not itself, not a bundle, not serial-tracked, not another tenant's", async () => {
    const tenant = await registerAndOnboard(app, "BundleRules");
    const other = await registerAndOnboard(app, "BundleOther");
    const kit = await product(tenant, { name: "Kit", sku: "KIT", isBundle: true, trackStock: false });
    const kit2 = await product(tenant, { name: "Kit 2", sku: "KIT2", isBundle: true, trackStock: false });
    const phone = await product(tenant, { name: "Phone", sku: "PH", trackingMethod: "SERIAL" });
    const soap = await product(tenant, { name: "Soap", sku: "SOAP" });
    const foreign = await product(other, { name: "Foreign", sku: "F" });
    const set = (items: object[]) => tenant.agent.put(`/api/v1/catalog/products/${kit}/bundle-items`).send({ items });

    expect((await set([{ productId: kit, quantity: 1 }])).status).toBe(400);
    expect((await set([{ productId: kit2, quantity: 1 }])).status).toBe(400);
    expect((await set([{ productId: phone, quantity: 1 }])).status).toBe(400);
    expect((await set([{ productId: foreign, quantity: 1 }])).status).toBe(404);
    expect(
      (
        await set([
          { productId: soap, quantity: 1 },
          { productId: soap, quantity: 2 },
        ])
      ).status,
    ).toBe(400);
    const ok = await set([{ productId: soap, quantity: 2 }]);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data[0].quantity).toBe("2.000");

    // Only bundles have parts.
    expect((await tenant.agent.put(`/api/v1/catalog/products/${soap}/bundle-items`).send({ items: [] })).status).toBe(
      409,
    );
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});
