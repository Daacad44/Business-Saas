import { expect, test, type Page } from "@playwright/test";

/** Blueprint Phase 5: request → approval → purchase order → receipt → supplier invoice; groups and statements. */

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

test("purchase request to supplier invoice; customer group and statements", async ({ page }) => {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 500) failures.push(`${response.status()} ${response.url()}`);
  });
  await page.context().addCookies([{ name: "locale", value: "en", url: "http://localhost:3000" }]);
  await page.goto("/register");
  await page.fill("#fullName", "Owner");
  await page.fill("#email", `p5-owner-${run}@daljir.test`);
  await page.fill("#password", `Test-only-${run}`);
  await page.fill("#confirmPassword", `Test-only-${run}`);
  await page.click("button[type=submit]");
  await page.waitForURL("**/onboarding");
  await page.fill("#name", "Daryeel Store");
  await page.click("button[type=submit]");
  await page.waitForURL("**/dashboard");

  await api(page, "POST", "/products", { name: "Cooking oil 3L", sku: `OIL-${run}`, sellingPrice: 8, costPrice: 5 });
  const supplier = await api<{ id: string }>(page, "POST", "/suppliers", { name: "Berbera Traders" });

  // A request for 20 bottles.
  await page.goto("/purchase-requests/new");
  await page.getByRole("combobox").first().fill(`OIL-${run}`);
  await page.getByRole("option").first().waitFor();
  await page.getByRole("combobox").first().press("Enter");
  await page.getByLabel("Qty").fill("20");
  await page.getByRole("button", { name: "Save request" }).click();
  await page.waitForURL(/\/purchase-requests\/[0-9a-f-]{36}$/);
  await page.getByRole("button", { name: "Send for approval" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Send for approval" }).click();
  await expect(page.locator("main")).toContainText("Waiting for approval");
  await page.getByRole("button", { name: "Approve" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await expect(page.locator("main")).toContainText("Approved");
  await page.getByRole("button", { name: "Create purchase order" }).click();
  await page.getByRole("dialog").getByRole("combobox").first().selectOption(supplier.id);
  await shot(page, "convert-request");
  await page.getByRole("dialog").getByRole("button", { name: "Create purchase order" }).click();
  await expect(page.locator("main")).toContainText("Ordered");

  // Receive the order, then record a bill that is 6.00 higher than received.
  const [request] = await api<Array<{ purchaseOrderId: string }>>(page, "GET", "/purchase-requests");
  const order = await api<{ items: Array<{ productId: string }> }>(
    page,
    "GET",
    `/purchase-orders/${request!.purchaseOrderId}`,
  );
  await api(page, "POST", `/purchase-orders/${request!.purchaseOrderId}/approve`);
  const [warehouse] = await api<Array<{ id: string }>>(page, "GET", "/warehouses");
  const receipt = await api<{ id: string }>(page, "POST", "/purchases", {
    purchaseOrderId: request!.purchaseOrderId,
    supplierId: supplier.id,
    warehouseId: warehouse!.id,
    items: [{ productId: order.items[0]!.productId, quantity: 20, unitCost: 5 }],
  });
  await page.goto(`/purchases/${receipt.id}`);
  await page.getByRole("button", { name: "Record supplier invoice" }).click();
  await page.getByLabel("Invoice number").fill("BT-7781");
  await page.getByLabel("Billed").fill("106");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.locator("main")).toContainText("Needs approval");
  await page.goto("/supplier-invoices");
  await page.getByRole("button", { name: "Approve difference" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Approve difference" }).click();
  await expect(page.locator("main")).toContainText("Approved");
  await shot(page, "supplier-invoices");

  await page.goto(`/suppliers/${supplier.id}/statement`);
  await expect(page.locator(".account-statement")).toContainText("Goods received");
  await expect(page.locator(".account-statement")).toContainText("$106.00");
  await shot(page, "supplier-statement");

  // A customer group, used on a customer.
  await page.goto("/customers/groups");
  await page.getByRole("button", { name: "Add group" }).click();
  await page.getByLabel("Name").fill("Wholesale");
  await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
  await expect(page.locator("main")).toContainText("Wholesale");
  const groups = await api<Array<{ id: string }>>(page, "GET", "/customer-groups");
  const customer = await api<{ id: string }>(page, "POST", "/customers", {
    fullName: "Hodan Shop",
    groupId: groups[0]!.id,
  });
  await page.goto(`/customers/${customer.id}/statement`);
  await expect(page.locator(".account-statement")).toContainText("Opening balance");

  expect(failures).toEqual([]);
});
