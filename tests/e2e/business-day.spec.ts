import { expect, test, type Page } from "@playwright/test";

/** The workflows in blueprint 20.3, as one business day. */

const run = Date.now().toString(36);
const password = `Test-only-${run}`;

async function english(page: Page) {
  await page.context().addCookies([{ name: "locale", value: "en", url: "http://localhost:3000" }]);
}

async function register(page: Page, url: string, name: string, email: string) {
  await page.goto(url);
  await page.fill("#fullName", name);
  await page.fill("#email", email);
  await page.fill("#password", password);
  await page.fill("#confirmPassword", password);
  await page.click("button[type=submit]");
}

/** Calls the API with the page's own cookies, renewing the session when needed. */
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

test("Somali is the default language", async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator("html")).toHaveAttribute("lang", "so");
});

test("from an empty account to reports, with an employee and a second business", async ({ page, browser }) => {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 500) failures.push(`${response.status()} ${response.url()}`);
  });
  await english(page);

  // Create a business. The pharmacy template brings its own units.
  await register(page, "/register", "Owner", `owner-${run}@daljir.test`);
  await page.waitForURL("**/onboarding");
  await page.fill("#name", "Botan Pharmacy");
  await page.selectOption("#type", "PHARMACY");
  await page.click("button[type=submit]");
  await page.waitForURL("**/dashboard");
  const units = await api<Array<{ symbol: string }>>(page, "GET", "/units");
  expect(units.map((unit) => unit.symbol)).toContain("tab");

  // Create a product and receive stock from a supplier.
  const product = await api<{ id: string }>(page, "POST", "/products", {
    name: "Paracetamol",
    sku: `PAR-${run}`,
    sellingPrice: 2,
  });
  const supplier = await api<{ id: string }>(page, "POST", "/suppliers", { name: "Medical supplier" });
  const [warehouse] = await api<Array<{ id: string }>>(page, "GET", "/warehouses");
  await api(page, "POST", "/purchases", {
    supplierId: supplier.id,
    warehouseId: warehouse!.id,
    items: [{ productId: product.id, quantity: 100, unitCost: 1 }],
  });

  // Invite an employee, who can sell and see nothing else.
  await page.goto("/settings/team");
  await page.fill("#email", `cashier-${run}@daljir.test`);
  await page.selectOption("#roleId", { label: "Cashier" });
  await page.click("form button[type=submit]");
  const invitation = await page.locator("p.font-mono").innerText();
  const cashier = await (await browser.newContext({ timezoneId: "Africa/Mogadishu" })).newPage();
  await english(cashier);
  // A till for the counter; the cashier opens its drawer before selling.
  const branches = await api<Array<{ id: string }>>(page, "GET", "/branches");
  const warehouses = await api<Array<{ id: string }>>(page, "GET", "/warehouses");
  await api(page, "POST", "/pos/terminals", {
    name: "Counter 1",
    code: "C1",
    branchId: branches[0]!.id,
    warehouseId: warehouses[0]!.id,
  });
  await register(cashier, invitation, "Cashier", `cashier-${run}@daljir.test`);
  await cashier.waitForURL("**/pos");
  await cashier.getByRole("button", { name: "Open drawer" }).click();
  await expect(cashier.getByRole("button", { name: "Close drawer" })).toBeVisible();
  await expect(cashier.getByRole("navigation").getByText("Settings")).toHaveCount(0);

  // The access token expires while the cart is open; the sale still goes through, once.
  await cashier.getByRole("combobox").first().fill(`PAR-${run}`);
  await cashier.getByRole("option").first().waitFor();
  await cashier.getByRole("combobox").first().press("Enter");
  await expect(cashier.getByRole("list", { name: "Cart", exact: true })).toContainText("Paracetamol");
  await cashier.waitForTimeout(11_000);
  await cashier.keyboard.press("F12");
  await cashier.getByRole("dialog").getByRole("button").last().click();
  await cashier.waitForURL("**/pos/receipts/**");
  await expect(cashier.locator("main")).toContainText("S-000001");
  await expect(cashier.locator("main")).toContainText("R-000001");
  expect(await api<unknown[]>(page, "GET", "/sales")).toHaveLength(1);

  // The report matches the sale: 1 x 2.00 sold, 1.00 cost.
  await page.goto("/dashboard");
  await expect(page.locator("main")).toContainText("$2.00");
  await expect(page.locator("main")).toContainText("$1.00");

  // A second business starts empty, and switching back restores the first.
  await page.getByRole("button", { name: /Current business/ }).click();
  await page.getByRole("link", { name: "Create another business" }).click();
  await page.waitForURL("**/onboarding?new=1");
  await page.fill("#name", "Botan Electronics");
  await page.selectOption("#type", "ELECTRONICS");
  await page.click("button[type=submit]");
  await page.waitForURL("**/dashboard");
  await expect(page.getByRole("button", { name: /Current business: Botan Electronics/ })).toBeVisible();
  await page.goto("/inventory/products");
  await expect(page.locator("main")).not.toContainText("Paracetamol");
  await page.getByRole("button", { name: /Current business/ }).click();
  await page.getByRole("button", { name: /^Botan Pharmacy/ }).click();
  await expect(page.getByRole("button", { name: /Current business: Botan Pharmacy/ })).toBeVisible();
  await page.goto("/inventory/products");
  await expect(page.locator("main")).toContainText("Paracetamol");

  expect(failures).toEqual([]);
});

test("every workspace page renders in both languages", async ({ page }) => {
  await english(page);
  await register(page, "/register", "Reader", `reader-${run}@daljir.test`);
  await page.waitForURL("**/onboarding");
  await page.fill("#name", "Empty shop");
  await page.click("button[type=submit]");
  await page.waitForURL("**/dashboard");
  const paths = [
    "dashboard pos sales invoices inventory/products inventory/categories inventory/units inventory/stock-levels",
    "inventory/stock-movements inventory/stock-adjustments inventory/stock-adjustments/new inventory/stock-transfers",
    "inventory/stock-transfers/new customers debts suppliers purchase-orders purchase-orders/new purchases purchases/new",
    "purchases/returns payments payments/new payables expenses expenses/new expenses/categories settings",
    "settings/team settings/roles settings/locations settings/subscription account reports/sales reports/profit",
    "reports/inventory reports/receivables reports/purchases reports/payables",
    "pos/sessions pos/offline-sales sales-orders sales-orders/new settings/tills",
    "purchase-requests purchase-requests/new supplier-invoices customers/groups",
    "accounting/reports accounting/journals accounting/journals/new accounting/accounts",
    "accounting/payment-accounts accounting/periods accounting/health",
    "employees activity reports/branches reports/employees",
    "settings/integrations payment-requests",
    "intelligence intelligence/stock intelligence/findings assistant",
  ].flatMap((line) => line.split(" "));
  for (const locale of ["en", "so"]) {
    await page.context().addCookies([{ name: "locale", value: locale, url: "http://localhost:3000" }]);
    for (const path of paths) {
      await page.goto(`/${path}`);
      const main = page.locator("main");
      await expect(main, `${locale} /${path}`).toHaveText(/(\S\s*){25}/);
      await expect(main, `${locale} /${path}`).not.toContainText(/MISSING_MESSAGE|Invalid Date|NaN|undefined/);
    }
  }
});
