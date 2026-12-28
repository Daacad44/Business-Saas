import { expect, test, type Page } from "@playwright/test";
import { onboard } from "./onboarding";

/** Blueprint Phase 9: insights, stock advice, unusual activity and the business assistant. */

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

test("insights, stock advice, findings and the assistant answer from the business's own figures", async ({ page }) => {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 500) failures.push(`${response.status()} ${response.url()}`);
  });
  await page.context().addCookies([{ name: "locale", value: "en", url: "http://localhost:3000" }]);
  await page.goto("/register");
  await page.fill("#fullName", "Owner");
  await page.fill("#email", `p9-owner-${run}@daljir.test`);
  await page.fill("#password", `Test-only-${run}`);
  await page.fill("#confirmPassword", `Test-only-${run}`);
  await page.click("button[type=submit]");
  await page.waitForURL("**/onboarding");
  await onboard(page, "Daljir Grocery");
  await page.waitForURL("**/dashboard");

  // Two cash sales today.
  const product = await api<{ id: string }>(page, "POST", "/products", {
    name: "Basmati rice",
    sku: `RICE-${run}`,
    sellingPrice: 12,
    trackStock: false,
  });
  const [warehouse] = await api<Array<{ id: string; branchId: string }>>(page, "GET", "/warehouses");
  for (const quantity of [2, 3]) {
    await api(page, "POST", "/sales", {
      branchId: warehouse!.branchId,
      warehouseId: warehouse!.id,
      type: "CASH",
      items: [{ productId: product.id, quantity }],
    });
  }

  await page.goto("/intelligence");
  await expect(page.getByRole("heading", { name: "Insights" })).toBeVisible();
  await expect(page.locator("main")).toContainText("60.00");
  await expect(page.locator("main")).toContainText("Basmati rice");
  await shot(page, "intelligence-insights");

  await page.goto("/intelligence/stock");
  await expect(page.getByRole("heading", { name: "Stock advice" })).toBeVisible();
  await page.getByRole("tab", { name: "Demand forecast" }).click();
  // Forecasts use complete days only, so today's sales are not history yet.
  await expect(page.locator("main")).toContainText("No sales history yet");
  await shot(page, "intelligence-stock");

  await page.goto("/intelligence/findings");
  await page.getByRole("button", { name: "Check now" }).click();
  await expect(page.getByText(/Nothing new found|new finding/)).toBeVisible();
  await expect(page.locator("main")).toContainText("Nothing unusual");

  // The assistant answers from the same figures and says what it looked at.
  await page.goto("/assistant");
  await page.getByLabel("Ask the assistant").fill("How were sales today?");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.locator("main")).toContainText("Looked at: sales");
  await expect(page.locator("main")).toContainText("60.00");
  await expect(page.getByRole("navigation", { name: "Conversations" })).toContainText("How were sales today?");
  await shot(page, "assistant");

  expect(failures).toEqual([]);
});
