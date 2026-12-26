import { expect, test, type Page } from "@playwright/test";

/** Blueprint Phase 6: documents post to a balanced ledger; manual journals post and reverse; months close. */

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

test("sales and expenses reach balanced statements; a manual journal posts and reverses", async ({ page }) => {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 500) failures.push(`${response.status()} ${response.url()}`);
  });
  await page.context().addCookies([{ name: "locale", value: "en", url: "http://localhost:3000" }]);
  await page.goto("/register");
  await page.fill("#fullName", "Owner");
  await page.fill("#email", `p6-owner-${run}@daljir.test`);
  await page.fill("#password", `Test-only-${run}`);
  await page.fill("#confirmPassword", `Test-only-${run}`);
  await page.click("button[type=submit]");
  await page.waitForURL("**/onboarding");
  await page.fill("#name", "Hiigsi Shop");
  await page.click("button[type=submit]");
  await page.waitForURL("**/dashboard");

  // Buy 10 at 7.00, sell 2 at 12.00 for cash, and pay one expense.
  const product = await api<{ id: string }>(page, "POST", "/products", {
    name: "Tea 1kg",
    sku: `TEA-${run}`,
    sellingPrice: 12,
  });
  const supplier = await api<{ id: string }>(page, "POST", "/suppliers", { name: "Hamar Wholesale" });
  const [warehouse] = await api<Array<{ id: string }>>(page, "GET", "/warehouses");
  const [branch] = await api<Array<{ id: string }>>(page, "GET", "/branches");
  await api(page, "POST", "/purchases", {
    supplierId: supplier.id,
    warehouseId: warehouse!.id,
    items: [{ productId: product.id, quantity: 10, unitCost: 7 }],
  });
  await api(page, "POST", "/sales", {
    branchId: branch!.id,
    warehouseId: warehouse!.id,
    type: "CASH",
    items: [{ productId: product.id, quantity: 2 }],
  });
  const category = await api<{ id: string }>(page, "POST", "/expense-categories", { name: "Electricity" });
  await api(page, "POST", "/expenses", { categoryId: category.id, amount: 5, description: "Power", method: "CASH" });

  // Reports post pending documents first and come out balanced.
  await page.goto("/accounting/reports");
  await expect(page.locator("main")).toContainText("Balanced");
  await shot(page, "trial-balance");
  await page.getByRole("tab", { name: "Profit and loss" }).click();
  await expect(page.locator("main")).toContainText("Net profit");
  await expect(page.locator("main")).toContainText("General expenses");
  await page.getByRole("tab", { name: "Balance sheet" }).click();
  await expect(page.locator("main")).toContainText("Balanced");
  await shot(page, "balance-sheet");

  // A manual journal: the owner puts 500.00 in the bank.
  await page.goto("/accounting/journals/new");
  await page.getByLabel("Memo").fill("Owner deposit");
  await page.getByLabel("Account 1").selectOption({ label: "1010 Bank" });
  await page.getByLabel("Debit 1").fill("500");
  await page.getByLabel("Account 2").selectOption({ label: "3000 Owner's equity" });
  await page.getByLabel("Credit 2").fill("500");
  await expect(page.getByRole("status")).toContainText("Debits equal credits");
  await page.getByRole("button", { name: "Save draft" }).click();
  await page.waitForURL(/\/accounting\/journals\/[0-9a-f-]{36}$/);
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Post" }).click();
  await expect(page.locator("main h1")).toHaveText(/^JE-/);
  await shot(page, "journal-posted");
  await page.getByRole("button", { name: "Reverse" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Reverse" }).click();
  await expect(page.locator("main")).toContainText("This entry reverses another.");

  // Every check agrees.
  await page.goto("/accounting/health");
  await expect(page.locator("main")).not.toContainText("Needs attention");
  await expect(page.locator("main")).toContainText("OK");
  await shot(page, "ledger-health");

  // Close this month.
  await page.goto("/accounting/periods");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Close period" }).click();
  await expect(page.locator("main")).toContainText("Closed");

  expect(failures).toEqual([]);
});
