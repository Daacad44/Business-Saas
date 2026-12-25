import { expect, test, type Page } from "@playwright/test";

/** Blueprint Phase 4: a till with a cash drawer, split payment, receipt, and a quotation through to a sale. */

const run = Date.now().toString(36);
const shots = process.env.E2E_SCREENSHOTS;

async function api<T>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  const response = await page.request.fetch(`/api/v1${path}`, { method, data: body });
  expect(response.ok(), `${method} ${path}: ${response.status()} ${await response.text()}`).toBe(true);
  return ((await response.json()) as { data: T }).data;
}

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

test("till: open drawer, split payment, receipt, close drawer; quotation to sale", async ({ page }) => {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 500) failures.push(`${response.status()} ${response.url()}`);
  });
  await page.context().addCookies([{ name: "locale", value: "en", url: "http://localhost:3000" }]);
  await page.goto("/register");
  await page.fill("#fullName", "Owner");
  await page.fill("#email", `pos-owner-${run}@daljir.test`);
  await page.fill("#password", `Test-only-${run}`);
  await page.fill("#confirmPassword", `Test-only-${run}`);
  await page.click("button[type=submit]");
  await page.waitForURL("**/onboarding");
  await page.fill("#name", "Hodan Market");
  await page.click("button[type=submit]");
  await page.waitForURL("**/dashboard");

  const product = await api<{ id: string }>(page, "POST", "/products", {
    name: "Rice 5kg",
    sku: `RICE-${run}`,
    sellingPrice: 12.5,
  });
  const supplier = await api<{ id: string }>(page, "POST", "/suppliers", { name: "Wholesaler" });
  const [warehouse] = await api<Array<{ id: string }>>(page, "GET", "/warehouses");
  await api(page, "POST", "/purchases", {
    supplierId: supplier.id,
    warehouseId: warehouse!.id,
    items: [{ productId: product.id, quantity: 40, unitCost: 9 }],
  });

  // Add a till in settings.
  await page.goto("/settings/tills");
  await page.getByRole("button", { name: "Add till" }).click();
  await page.getByLabel("Name").fill("Counter 1");
  await page.getByLabel("Code").fill("C1");
  await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
  await expect(page.locator("main")).toContainText("Counter 1");
  await shot(page, "tills");

  // Open the drawer with a float of 20.
  await page.goto("/pos");
  await page.getByLabel("Opening float").fill("20");
  await page.getByRole("button", { name: "Open drawer" }).click();
  await expect(page.getByRole("button", { name: "Close drawer" })).toBeVisible();

  // Two bags: 25.00, paid 10 by EVC Plus and 20 in cash, 5.00 change.
  // A scanner types the code and presses Enter.
  await page.getByLabel("Scan barcode").fill(`RICE-${run}`);
  await page.getByLabel("Scan barcode").press("Enter");
  await expect(page.getByRole("list", { name: "Cart", exact: true })).toContainText("Rice 5kg");
  await page.getByLabel("Scan barcode").fill(`RICE-${run}`);
  await page.getByLabel("Scan barcode").press("Enter");
  await expect(page.getByLabel("Qty")).toHaveValue("2.000");
  await page.getByLabel("Payment method 1").selectOption("EVC_PLUS");
  await page.getByLabel("Amount 1").fill("10");
  await page.getByRole("button", { name: "Split payment" }).click();
  await page.getByLabel("Payment method 2").selectOption("CASH");
  await page.getByLabel("Amount 2").fill("20");
  await expect(page.locator("main")).toContainText("Change");
  await shot(page, "pos-cart");
  await page.getByRole("button", { name: "Checkout" }).click();
  await page.getByRole("dialog").getByRole("button").last().click();
  await page.waitForURL("**/pos/receipts/**");
  await expect(page.locator(".pos-receipt")).toContainText("R-000001");
  await expect(page.locator(".pos-receipt")).toContainText("EVC Plus");
  await expect(page.locator(".pos-receipt")).toContainText("$5.00");
  await shot(page, "receipt");

  // Close the drawer: 20 float + 15 cash kept = 35 expected.
  await page.goto("/pos");
  await expect(page.locator("main")).toContainText("$35.00 in drawer");
  await page.getByRole("button", { name: "Close drawer" }).click();
  await page.getByLabel("Cash counted").fill("35");
  await shot(page, "close-drawer");
  await page.getByRole("dialog").getByRole("button", { name: "Close drawer" }).click();
  await expect(page.getByRole("button", { name: "Open drawer" })).toBeVisible();
  await page.goto("/pos/sessions");
  await expect(page.locator("main")).toContainText("$35.00");

  // Quotation -> confirmed (stock held) -> fulfilled.
  await page.goto("/sales-orders/new");
  await page.getByRole("combobox").first().fill(`RICE-${run}`);
  await page.getByRole("option").first().waitFor();
  await page.getByRole("combobox").first().press("Enter");
  await expect(page.locator("table")).toContainText("Rice 5kg");
  await page.getByRole("button", { name: "Save quotation" }).click();
  await page.waitForURL(/\/sales-orders\/[0-9a-f-]{36}$/);
  await page.getByRole("button", { name: "Confirm order" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm order" }).click();
  await expect(page.locator("main")).toContainText("Confirmed");
  await shot(page, "order-confirmed");
  await page.getByRole("button", { name: "Fulfil" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Fulfil" }).click();
  await page.waitForURL(/\/sales\/[0-9a-f-]{36}$/);
  const orders = await api<Array<{ status: string }>>(page, "GET", "/sales-orders");
  expect(orders[0]?.status).toBe("FULFILLED");

  expect(failures).toEqual([]);
});
