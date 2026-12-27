import ExcelJS from "exceljs";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { prisma } from "../lib/prisma.js";
import { createLimitedMember, registerAndOnboard } from "./customers-test-helpers.js";

const app = createApp();
type Owner = Awaited<ReturnType<typeof registerAndOnboard>>;
type Issue = { row: number; column: string | null; code: string; params?: Record<string, unknown> };

async function xlsx(rows: Array<Array<string | number>>) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Data");
  rows.forEach((row) => sheet.addRow(row));
  return Buffer.from(await workbook.xlsx.writeBuffer());
}
const csv = (rows: string[][]) => Buffer.from(rows.map((row) => row.join(",")).join("\r\n"), "utf8");

async function preview(owner: Owner, entity: string, file: Buffer, name = "file.xlsx") {
  return owner.agent
    .post(`/api/v1/imports/${entity}/preview`)
    .set("Content-Type", "application/octet-stream")
    .set("X-File-Name", encodeURIComponent(name))
    .send(file);
}
const has = (issues: Issue[], row: number, column: string | null, code: string) =>
  issues.some((issue) => issue.row === row && issue.column === column && issue.code === code);

describe("Import templates", () => {
  let owner: Owner;
  beforeAll(async () => {
    owner = await registerAndOnboard(app, "ImpTpl");
  });

  it("gives an Excel template with the business's lists and instructions, and a CSV with headings", async () => {
    await owner.agent.post("/api/v1/categories").send({ name: "Cabitaan" });
    const res = await owner.agent
      .get("/api/v1/imports/products/template?format=xlsx&locale=so")
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => done(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("spreadsheetml");
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(res.body as unknown as ArrayBuffer);
    const data = workbook.getWorksheet("Data")!;
    expect(data.getRow(1).getCell(1).value).toBe("Magaca *");
    expect(workbook.getWorksheet("Tilmaamo")).toBeDefined();
    const lists = workbook.getWorksheet("Lists")!;
    const listed: string[] = [];
    lists.eachRow((row) => row.eachCell((cell) => listed.push(String(cell.value))));
    expect(listed).toContain("Cabitaan");

    const text = await owner.agent.get("/api/v1/imports/customers/template?format=csv&locale=en");
    expect(text.status).toBe(200);
    expect(text.text.replace("\uFEFF", "").split("\r\n")[0]).toBe(
      "Full name *,Phone,Email,Type,Address,Credit limit,Customer group,Notes",
    );
  });

  it("each import needs its own permission", async () => {
    const seller = await createLimitedMember(app, owner, "ImpSeller", ["customers.create"]);
    expect((await seller.agent.get("/api/v1/imports/products/template")).status).toBe(403);
    expect((await seller.agent.get("/api/v1/imports/customers/template?format=csv")).status).toBe(200);
    const entities = (await seller.agent.get("/api/v1/imports/entities")).body.data as Array<{
      entity: string;
      allowed: boolean;
    }>;
    expect(entities.find((row) => row.entity === "customers")!.allowed).toBe(true);
    expect(entities.find((row) => row.entity === "products")!.allowed).toBe(false);
    const res = await preview(
      seller as unknown as Owner,
      "products",
      await xlsx([
        ["Name", "SKU", "Selling price"],
        ["A", "A1", 1],
      ]),
    );
    expect(res.status).toBe(403);
  });
});

describe("Product import", () => {
  let owner: Owner;
  beforeAll(async () => {
    owner = await registerAndOnboard(app, "ImpProd");
    expect((await owner.agent.post("/api/v1/units").send({ name: "Piece", symbol: "pcs" })).status).toBe(201);
    await owner.agent
      .post("/api/v1/products")
      .send({ name: "Existing", sku: "OLD-1", barcode: "111", sellingPrice: 5 });
  });

  it("checks every row and says what is missing or wrong; nothing is saved", async () => {
    const file = await xlsx([
      [
        "Name *",
        "SKU *",
        "Barcode",
        "Category",
        "Unit",
        "Selling price *",
        "Cost price",
        "Track stock",
        "Opening quantity",
        "Warehouse code",
        "Colour",
      ],
      ["Rice 50kg", "RIC-1", "", "Food", "pcs", "56", "48", "yes", 10, "", "red"],
      ["", "RIC-2", "", "", "", "abc", "", "", "", "", ""],
      ["Oil", "RIC-1", "", "", "", "8.5", "", "", "", "", ""],
      ["Old again", "OLD-1", "111", "", "", "3", "", "", "", "", ""],
      ["Sugar", "SUG-1", "", "", "crates", "32", "", "maybe", "", "", ""],
      ["Milk", "MLK-1", "", "", "", "4.5", "", "no", 5, "", ""],
      ["Tea", "TEA-1", "", "", "", "1.5", "", "", 3, "NOPE", ""],
    ]);
    const res = await preview(owner, "products", file);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const job = res.body.data;
    expect(job.status).toBe("INVALID");
    expect(job.totalRows).toBe(7);
    const errors = job.errors as Issue[];
    expect(has(errors, 3, "name", "required")).toBe(true);
    expect(has(errors, 3, "sellingPrice", "notNumber")).toBe(true);
    expect(errors.find((issue) => issue.row === 4 && issue.code === "duplicateInFile")?.params).toMatchObject({
      firstRow: 2,
    });
    expect(has(errors, 5, "sku", "exists")).toBe(true);
    expect(has(errors, 5, "barcode", "exists")).toBe(true);
    expect(has(errors, 6, "unit", "notFound")).toBe(true);
    expect(has(errors, 6, "trackStock", "invalidChoice")).toBe(true);
    expect(has(errors, 7, "openingQuantity", "notTracked")).toBe(true);
    expect(has(errors, 8, "warehouse", "notFound")).toBe(true);
    // Row 2 is fine: its new category is a warning, and the one warehouse is used.
    expect(errors.filter((issue) => issue.row === 2)).toEqual([]);
    expect(has(job.warnings, 2, "category", "willCreate")).toBe(true);
    expect(
      (job.warnings as Issue[]).some((issue) => issue.code === "unknownColumn" && issue.params?.heading === "Colour"),
    ).toBe(true);
    expect(job.validRows).toBe(1);

    const commit = await owner.agent.post(`/api/v1/imports/${job.id}/commit`);
    expect(commit.status).toBe(409);
    expect(await prisma.product.count({ where: { businessId: owner.businessId } })).toBe(1);
  });

  it("reports a missing required column for the whole file", async () => {
    const res = await preview(
      owner,
      "products",
      await xlsx([
        ["Name", "Selling price"],
        ["A", 1],
      ]),
    );
    expect(has(res.body.data.errors, 0, "sku", "missingColumn")).toBe(true);
  });

  it("imports a clean file in Somali headings: products, new categories, opening stock through the stock engine", async () => {
    const file = await xlsx([
      ["Magaca *", "SKU *", "Baarkoodh", "Qaybta", "Brand", "Qiimaha iibka *", "Qiimaha iibsiga", "Tirada bilowga"],
      ["Bariis 50kg", "BAR-1", "6291100456789", "Cunto", "Nice", "56", "48", 100],
      ["Saliid 5L", "SAL-1", "", "Cunto", "", "8.5", "7.2", ""],
      ["Biyo 1.5L", "BIY-1", "", "Cabitaan", "", "0.5", "0.35", "1,250"],
    ]);
    const res = await preview(owner, "products", file, "alaabta.xlsx");
    expect(res.body.data.status, JSON.stringify(res.body.data.errors)).toBe("VALIDATED");
    expect(res.body.data.preview[0].values).toMatchObject({ name: "Bariis 50kg", sellingPrice: "56" });

    const commit = await owner.agent.post(`/api/v1/imports/${res.body.data.id}/commit`);
    expect(commit.status, JSON.stringify(commit.body)).toBe(200);
    expect(commit.body.data.status).toBe("IMPORTED");
    expect(commit.body.data.result).toMatchObject({
      created: 3,
      stockLines: 2,
      categoriesCreated: 2,
      brandsCreated: 1,
    });

    const rice = await prisma.product.findFirstOrThrow({
      where: { businessId: owner.businessId, sku: "BAR-1" },
      include: { category: true },
    });
    expect(rice.category?.name).toBe("Cunto");
    expect(await prisma.productBarcode.count({ where: { productId: rice.id, code: "6291100456789" } })).toBe(1);
    const levels = await prisma.stockLevel.findMany({
      where: { businessId: owner.businessId },
      include: { product: true },
    });
    expect(Object.fromEntries(levels.map((row) => [row.product.sku, row.quantity.toFixed(0)]))).toEqual({
      "BAR-1": "100",
      "BIY-1": "1250",
    });
    expect(await prisma.stockMovement.count({ where: { businessId: owner.businessId, type: "ADJUSTMENT_IN" } })).toBe(
      2,
    );
    expect(await prisma.auditLog.count({ where: { businessId: owner.businessId, action: "import.commit" } })).toBe(1);

    // Pressing again does not import twice.
    const again = await owner.agent.post(`/api/v1/imports/${res.body.data.id}/commit`);
    expect(again.body.data.status).toBe("IMPORTED");
    expect(await prisma.product.count({ where: { businessId: owner.businessId } })).toBe(4);

    // The same file uploaded again is now refused row by row.
    const repeat = await preview(owner, "products", file);
    expect(has(repeat.body.data.errors, 2, "sku", "exists")).toBe(true);

    const history = await owner.agent.get("/api/v1/imports");
    const done = (history.body.data as Array<{ id: string }>).find((job) => job.id === res.body.data.id);
    expect(done).toMatchObject({ fileName: "alaabta.xlsx", entity: "products", status: "IMPORTED" });
  });

  it("checks again at import time: a SKU taken since the check stops the whole import", async () => {
    const res = await preview(
      owner,
      "products",
      csv([
        ["Name", "SKU", "Selling price"],
        ["Late A", "LATE-1", "2"],
        ["Late B", "LATE-2", "3"],
      ]),
      "late.csv",
    );
    expect(res.body.data.status).toBe("VALIDATED");
    await owner.agent.post("/api/v1/products").send({ name: "Taken meanwhile", sku: "LATE-2", sellingPrice: 1 });
    const commit = await owner.agent.post(`/api/v1/imports/${res.body.data.id}/commit`);
    expect(commit.status).toBe(200);
    expect(commit.body.data.status).toBe("INVALID");
    expect(has(commit.body.data.errors, 3, "sku", "exists")).toBe(true);
    expect(await prisma.product.count({ where: { businessId: owner.businessId, sku: "LATE-1" } })).toBe(0);
  });

  it("refuses a file that would pass the plan's product limit", async () => {
    const limited = await registerAndOnboard(app, "ImpPlan");
    const plan = await prisma.subscriptionPlan.create({
      data: { code: `imp-${Date.now()}`, name: "Tiny", monthlyPrice: 0, maxProducts: 2, isActive: false },
    });
    await prisma.subscription.updateMany({
      where: { businessId: limited.businessId, endedAt: null },
      data: { planId: plan.id },
    });
    const res = await preview(
      limited,
      "products",
      csv([
        ["Name", "SKU", "Selling price"],
        ["A", "A1", "1"],
        ["B", "B1", "1"],
        ["C", "C1", "1"],
      ]),
    );
    expect(has(res.body.data.errors, 0, null, "planLimit")).toBe(true);
  });
});

describe("Other imports", () => {
  let owner: Owner;
  beforeAll(async () => {
    owner = await registerAndOnboard(app, "ImpOther");
  });

  it("customers: phone already used and unknown group are errors; a clean file is imported", async () => {
    await owner.agent.post("/api/v1/customers").send({ fullName: "Already Here", phone: "+252615550001" });
    const bad = await preview(
      owner,
      "customers",
      csv([
        ["Full name", "Phone", "Email", "Customer group"],
        ["Farah", "+252 61 555 0001", "", ""],
        ["Hodan", "+252615550002", "not-an-email", "VIP"],
        ["Aamina", "+252615550002", "", ""],
      ]),
      "customers.csv",
    );
    const errors = bad.body.data.errors as Issue[];
    expect(has(errors, 2, "phone", "exists")).toBe(true);
    expect(has(errors, 3, "email", "invalidEmail")).toBe(true);
    expect(has(errors, 3, "group", "notFound")).toBe(true);
    expect(has(errors, 4, "phone", "duplicateInFile")).toBe(true);

    const good = await preview(
      owner,
      "customers",
      csv([
        ["Magaca buuxa", "Taleefan", "Nooca", "Xadka deynta"],
        ["Farah Ahmed", "+252615550010", "ganacsi", "500"],
        ["Hodan Maxamed", "", "qof", ""],
      ]),
    );
    expect(good.body.data.status, JSON.stringify(good.body.data.errors)).toBe("VALIDATED");
    expect((await owner.agent.post(`/api/v1/imports/${good.body.data.id}/commit`)).body.data.status).toBe("IMPORTED");
    const farah = await prisma.customer.findFirstOrThrow({
      where: { businessId: owner.businessId, fullName: "Farah Ahmed" },
    });
    expect(farah).toMatchObject({ type: "BUSINESS", phone: "+252615550010" });
    expect(farah.creditLimit.toFixed(2)).toBe("500.00");
  });

  it("suppliers and categories (parents in the same file are created first)", async () => {
    const suppliers = await preview(
      owner,
      "suppliers",
      csv([
        ["Name", "Phone"],
        ["Sahal Wholesalers", "+252614442211"],
        ["Nuur Trading", ""],
      ]),
    );
    expect((await owner.agent.post(`/api/v1/imports/${suppliers.body.data.id}/commit`)).body.data.result).toMatchObject(
      { created: 2 },
    );
    const again = await preview(owner, "suppliers", csv([["Name"], ["sahal wholesalers"]]));
    expect(has(again.body.data.errors, 2, "name", "exists")).toBe(true);

    const categories = await preview(
      owner,
      "categories",
      csv([
        ["Name", "Parent category"],
        ["Soft drinks", "Drinks"],
        ["Drinks", ""],
        ["Juice", "Nowhere"],
      ]),
    );
    expect(has(categories.body.data.errors, 4, "parent", "notFound")).toBe(true);
    const clean = await preview(
      owner,
      "categories",
      csv([
        ["Name", "Parent category"],
        ["Soft drinks", "Drinks"],
        ["Drinks", ""],
      ]),
    );
    expect((await owner.agent.post(`/api/v1/imports/${clean.body.data.id}/commit`)).body.data.status).toBe("IMPORTED");
    const soft = await prisma.category.findFirstOrThrow({
      where: { businessId: owner.businessId, name: "Soft drinks" },
      include: { parent: true },
    });
    expect(soft.parent?.name).toBe("Drinks");
  });

  it("opening stock for products that exist, by warehouse code", async () => {
    await owner.agent.post("/api/v1/products").send({ name: "Sugar", sku: "SUG-9", sellingPrice: 32, costPrice: 28 });
    await owner.agent
      .post("/api/v1/products")
      .send({ name: "Phone", sku: "PHN-9", sellingPrice: 99, trackingMethod: "SERIAL" });
    const warehouse = await prisma.warehouse.findFirstOrThrow({ where: { businessId: owner.businessId } });
    const bad = await preview(
      owner,
      "openingStock",
      csv([
        ["SKU", "Warehouse code", "Quantity"],
        ["NOPE", warehouse.code, "1"],
        ["PHN-9", warehouse.code, "1"],
        ["SUG-9", warehouse.code, "0"],
      ]),
    );
    const errors = bad.body.data.errors as Issue[];
    expect(has(errors, 2, "sku", "notFound")).toBe(true);
    expect(has(errors, 3, "sku", "trackingNeedsAdjustment")).toBe(true);
    expect(has(errors, 4, "quantity", "belowMin")).toBe(true);

    const good = await preview(
      owner,
      "openingStock",
      csv([
        ["SKU", "Warehouse code", "Quantity"],
        ["SUG-9", warehouse.code.toLowerCase(), "40"],
      ]),
    );
    expect((await owner.agent.post(`/api/v1/imports/${good.body.data.id}/commit`)).body.data.status).toBe("IMPORTED");
    const level = await prisma.stockLevel.findFirstOrThrow({
      where: { businessId: owner.businessId, warehouseId: warehouse.id },
    });
    expect(level.quantity.toFixed(0)).toBe("40");
    const movement = await prisma.stockMovement.findFirstOrThrow({
      where: { businessId: owner.businessId, type: "ADJUSTMENT_IN" },
    });
    expect(movement.unitCost?.toFixed(2)).toBe("28.00");
  });

  it("another business cannot read or import someone else's check", async () => {
    const other = await registerAndOnboard(app, "ImpStranger");
    const mine = await preview(owner, "suppliers", csv([["Name"], ["Private Supplier"]]));
    expect((await other.agent.get(`/api/v1/imports/${mine.body.data.id}`)).status).toBe(404);
    expect((await other.agent.post(`/api/v1/imports/${mine.body.data.id}/commit`)).status).toBe(404);
  });
});
