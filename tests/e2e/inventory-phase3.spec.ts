import { expect, test, type Page } from "@playwright/test";

/** Phase 3 screens: tracked products, batch receipts, a stock count, reconciliation. */

const run = Date.now().toString(36);
const password = `Test-only-${run}`;

async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  const call = () => page.request.fetch(`/api/v1${path}`, { method, data: body });
  let response = await call();
  if (response.status() === 401) {
    await page.request.post("/api/v1/auth/refresh");
    response = await call();
  }
  expect(response.ok(), `${method} ${path}: ${response.status()} ${await response.text()}`).toBe(true);
  return ((await response.json()) as { data: T }).data;
}

test("batch-tracked product: receive by batch, count the shelf, post, reconcile", async ({ page }) => {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 500) failures.push(`${response.status()} ${response.url()}`);
  });
  await page.context().addCookies([{ name: "locale", value: "en", url: "http://localhost:3000" }]);

  await page.goto("/register");
  await page.fill("#fullName", "Stock Owner");
  await page.fill("#email", `stock-${run}@daljir.test`);
  await page.fill("#password", password);
  await page.fill("#confirmPassword", password);
  await page.click("button[type=submit]");
  await page.waitForURL("**/onboarding");
  await page.fill("#name", "Hodan Dairy");
  await page.click("button[type=submit]");
  await page.waitForURL("**/dashboard");

  // A brand, from its screen.
  await page.goto("/inventory/brands");
  await page.getByRole("button", { name: "Add brand" }).click();
  await page.getByLabel("Name").fill("Dalsan Milk");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("cell", { name: "Dalsan Milk" })).toBeVisible();

  // A batch-tracked product, from the product form.
  await page.goto("/inventory/products");
  await page.getByRole("button", { name: "Add product" }).click();
  await page.getByLabel("Name").fill("Fresh milk 1L");
  await page.getByLabel("SKU").fill(`MILK-${run}`);
  await page.getByLabel("Selling price").fill("1.5");
  await page.getByLabel("Brand").selectOption({ label: "Dalsan Milk" });
  await page.getByLabel("Stock tracking").selectOption("BATCH");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page.getByText("Product created")).toBeVisible();
  const [product] = await api<Array<{ id: string; trackingMethod: string; brandId: string | null }>>(
    page,
    "GET",
    `/products?search=MILK-${run}`,
  );
  expect(product?.trackingMethod).toBe("BATCH");
  expect(product?.brandId).toBeTruthy();

  // Receive 12 into batch B-77, using the adjustment form's batch fields.
  await page.goto("/inventory/stock-adjustments/new");
  await page.getByLabel("Warehouse").selectOption({ index: 1 });
  await page.getByLabel("Product").selectOption(product!.id);
  await page.getByLabel("Quantity change").fill("12");
  await page.getByLabel("Unit cost").fill("0.9");
  await page.getByLabel("Batch number").fill("B-77");
  await page.getByLabel("Expiry date").fill("2031-03-01");
  await page.getByRole("button", { name: "Create adjustment" }).click();
  await page.waitForURL("**/inventory/stock-adjustments");
  const batches = await api<Array<{ batchNumber: string; quantity: string }>>(
    page,
    "GET",
    `/batches?productId=${product!.id}`,
  );
  expect(batches.map((batch) => [batch.batchNumber, batch.quantity])).toEqual([["B-77", "12.000"]]);

  // Count the shelf: 10 found.
  await page.goto("/inventory/stock-counts");
  await page.getByRole("button", { name: "New count" }).click();
  await page.getByRole("button", { name: "Start count" }).click();
  await page.waitForURL(/\/inventory\/stock-counts\/[0-9a-f-]+$/);
  await expect(page.getByText("Batch B-77")).toBeVisible();
  await page.getByLabel("Counted quantity for Fresh milk 1L").fill("10");
  await page.getByRole("button", { name: "Save counts" }).click();
  await expect(page.getByText("Counts saved")).toBeVisible();
  await expect(page.getByRole("cell", { name: "-2.000" })).toBeVisible();
  await page.getByRole("button", { name: "Post count" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /post|confirm/i })
    .click();
  await expect(page.getByText("Count posted")).toBeVisible();
  const after = await api<Array<{ quantity: string }>>(page, "GET", `/batches?productId=${product!.id}`);
  expect(after[0]?.quantity).toBe("10.000");

  // Reconciliation finds nothing wrong.
  await page.goto("/inventory/reconciliation");
  await page.getByRole("button", { name: "Run check now" }).click();
  await expect(page.getByText("Everything reconciles").first()).toBeVisible();

  expect(failures).toEqual([]);
});
