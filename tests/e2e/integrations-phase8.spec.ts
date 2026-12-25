import { expect, test, type Page } from "@playwright/test";

/** Blueprint Phase 8: payment providers, mobile payment requests, webhooks and API keys. */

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

test("connect a provider, ask a customer to pay by mobile, add a webhook and an API key", async ({ page }) => {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 500) failures.push(`${response.status()} ${response.url()}`);
  });
  await page.context().addCookies([{ name: "locale", value: "en", url: "http://localhost:3000" }]);
  await page.goto("/register");
  await page.fill("#fullName", "Owner");
  await page.fill("#email", `p8-owner-${run}@daljir.test`);
  await page.fill("#password", `Test-only-${run}`);
  await page.fill("#confirmPassword", `Test-only-${run}`);
  await page.click("button[type=submit]");
  await page.waitForURL("**/onboarding");
  await page.fill("#name", "Daljir Pharmacy");
  await page.click("button[type=submit]");
  await page.waitForURL("**/dashboard");

  // Connect the test payment provider.
  await page.goto("/settings/integrations");
  const sandbox = page.locator("section", { hasText: "Test payments" });
  await sandbox.getByRole("button", { name: "Connect" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Connect" }).click();
  await expect(sandbox.getByText("Connected")).toBeVisible();
  await shot(page, "integrations-providers");

  // A credit sale leaves a debt.
  const product = await api<{ id: string }>(page, "POST", "/products", {
    name: "Paracetamol",
    sku: `PCM-${run}`,
    sellingPrice: 8,
    trackStock: false,
  });
  const customer = await api<{ id: string }>(page, "POST", "/customers", {
    fullName: "Hodan Ali",
    phone: "0615550009",
    creditLimit: 100,
  });
  const [warehouse] = await api<Array<{ id: string; branchId: string }>>(page, "GET", "/warehouses");
  const sale = await api<{ debt: { id: string } }>(page, "POST", "/sales", {
    branchId: warehouse!.branchId,
    warehouseId: warehouse!.id,
    type: "CREDIT",
    customerId: customer.id,
    dueDate: new Date(Date.now() + 14 * 86_400_000).toISOString(),
    items: [{ productId: product.id, quantity: 3 }],
  });

  // Ask Hodan to pay from her wallet.
  await page.goto(`/debts/${sale.debt.id}`);
  await page.getByRole("button", { name: "Ask to pay by mobile" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Phone")).toHaveValue("0615550009");
  await dialog.getByRole("button", { name: "Send to phone" }).click();
  await expect(page.getByText("Sent — waiting for the customer")).toBeVisible();
  await expect(page.locator("main")).toContainText("PR-000001");
  await expect(page.locator("main")).toContainText("Waiting to send");
  await shot(page, "debt-payment-request");
  // Withdrawn before the provider was called.
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("main")).toContainText("Cancelled");

  // A webhook: the signing secret is shown once.
  await page.goto("/settings/integrations?tab=webhooks");
  await page.getByRole("button", { name: "Add webhook" }).first().click();
  await page.getByLabel("Address (https)").fill("http://127.0.0.1:9/hooks");
  await page.getByRole("dialog").getByRole("button", { name: "Add webhook" }).click();
  await expect(page.getByTestId("secret-value")).toContainText("whsec_");
  await page.getByRole("button", { name: "I have saved it" }).click();
  await expect(page.locator("main")).toContainText("http://127.0.0.1:9/hooks");
  await page.getByRole("button", { name: "Test", exact: true }).click();
  await expect(page.getByText("A test event is on its way")).toBeVisible();
  await shot(page, "integrations-webhooks");

  // An API key that reads products.
  await page.goto("/settings/integrations?tab=api-keys");
  await page.getByRole("button", { name: "Create API key" }).first().click();
  await page.getByLabel("Name").fill("Online shop");
  await page.getByRole("dialog").getByRole("button", { name: "Create API key" }).click();
  const key = (await page.getByTestId("secret-value").textContent())!.trim();
  expect(key).toMatch(/^dj_/);
  await page.getByRole("button", { name: "I have saved it" }).click();
  const products = await page.request.get("/api/ext/v1/products", { headers: { Authorization: `Bearer ${key}` } });
  expect(products.status()).toBe(200);
  expect(JSON.stringify(await products.json())).toContain("Paracetamol");
  await shot(page, "integrations-api-keys");

  await page.getByRole("button", { name: "Revoke" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Revoke" }).click();
  await expect(page.locator("main")).toContainText("Revoked");
  const refused = await page.request.get("/api/ext/v1/products", { headers: { Authorization: `Bearer ${key}` } });
  expect(refused.status()).toBe(401);

  expect(failures).toEqual([]);
});
