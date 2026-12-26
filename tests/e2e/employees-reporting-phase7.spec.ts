import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/** Blueprint Phase 7: employees, assignments, activity log, branch and employee reports, audited exports. */

const run = Date.now().toString(36);
const shots = process.env.E2E_SCREENSHOTS;

async function call<T>(request: APIRequestContext, method: string, path: string, body?: unknown): Promise<T> {
  const response = await request.fetch(`/api/v1${path}`, { method, data: body });
  expect(response.ok(), `${method} ${path}: ${response.status()} ${await response.text()}`).toBe(true);
  return ((await response.json()) as { data: T }).data;
}

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

test("employees work where they are assigned; reports compare branches and record exports", async ({
  page,
  browser,
}) => {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 500) failures.push(`${response.status()} ${response.url()}`);
  });
  await page.context().addCookies([{ name: "locale", value: "en", url: "http://localhost:3000" }]);
  await page.goto("/register");
  await page.fill("#fullName", "Owner");
  await page.fill("#email", `p7-owner-${run}@daljir.test`);
  await page.fill("#password", `Test-only-${run}`);
  await page.fill("#confirmPassword", `Test-only-${run}`);
  await page.click("button[type=submit]");
  await page.waitForURL("**/onboarding");
  await page.fill("#name", "Xamar Stores");
  await page.click("button[type=submit]");
  await page.waitForURL("**/dashboard");

  // A second branch with its own store, and a product to sell.
  const branch = await call<{ id: string }>(page.request, "POST", "/branches", { name: "Bakaara", code: "BKR" });
  const store = await call<{ id: string }>(page.request, "POST", "/warehouses", {
    branchId: branch.id,
    name: "Bakaara store",
    code: "BKRS",
  });
  const product = await call<{ id: string }>(page.request, "POST", "/products", {
    name: "Sugar 1kg",
    sku: `SUG-${run}`,
    sellingPrice: 4,
  });
  const supplier = await call<{ id: string }>(page.request, "POST", "/suppliers", { name: "Wholesale" });
  const [main] = await call<Array<{ id: string; branchId: string }>>(page.request, "GET", "/warehouses");
  for (const warehouseId of [main!.id, store.id]) {
    await call(page.request, "POST", "/purchases", {
      supplierId: supplier.id,
      warehouseId,
      items: [{ productId: product.id, quantity: 20, unitCost: 3 }],
    });
  }
  await call(page.request, "POST", "/sales", {
    branchId: main!.branchId,
    warehouseId: main!.id,
    type: "CASH",
    items: [{ productId: product.id, quantity: 5 }],
  });

  // Invite a cashier, who signs up in their own browser.
  const roles = await call<Array<{ id: string; slug: string }>>(page.request, "GET", "/roles");
  const invite = await call<{ token: string }>(page.request, "POST", "/users/invite", {
    email: `p7-cashier-${run}@daljir.test`,
    roleId: roles.find((role) => role.slug === "cashier")!.id,
  });
  const cashierContext = await browser.newContext({ baseURL: "http://localhost:3000" });
  await call(cashierContext.request, "POST", "/auth/register", {
    fullName: "Faadumo Cashier",
    email: `p7-cashier-${run}@daljir.test`,
    password: `Test-only-${run}`,
    invitationToken: invite.token,
  });

  // The cashier works only at Bakaara.
  await page.goto("/employees");
  await expect(page.locator("main")).toContainText("EMP-0001");
  await page.getByRole("link", { name: "Faadumo Cashier" }).click();
  await page.waitForURL(/\/employees\/[0-9a-f-]{36}$/);
  await page.getByLabel("Job title").fill("Cashier");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Profile saved")).toBeVisible();
  await page.getByRole("checkbox", { name: "Bakaara", exact: true }).check();
  await page.getByRole("button", { name: "Save workplaces" }).click();
  await expect(page.getByText("Workplaces saved")).toBeVisible();
  await shot(page, "employee-detail");

  // Selling at the main branch is refused; at Bakaara it works.
  const refused = await cashierContext.request.post("/api/v1/sales", {
    data: {
      branchId: main!.branchId,
      warehouseId: main!.id,
      type: "CASH",
      items: [{ productId: product.id, quantity: 1 }],
    },
  });
  expect(refused.status()).toBe(403);
  await call(cashierContext.request, "POST", "/sales", {
    branchId: branch.id,
    warehouseId: store.id,
    type: "CASH",
    items: [{ productId: product.id, quantity: 3 }],
  });

  // Branch comparison: Bakaara 12.00, main 20.00. Export is recorded.
  await page.goto("/reports/branches");
  await expect(page.locator("main")).toContainText("Bakaara");
  await expect(page.locator("main")).toContainText("$12.00");
  await expect(page.locator("main")).toContainText("$20.00");
  await shot(page, "branch-comparison");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  expect((await download).suggestedFilename()).toBe("branch-comparison.csv");

  await page.goto("/reports/employees");
  await expect(page.locator("main")).toContainText("Faadumo Cashier");
  await shot(page, "employee-performance");

  // Suspending the cashier stops their access.
  await page.goto("/employees");
  await page.getByRole("link", { name: "Faadumo Cashier" }).click();
  await page.getByRole("button", { name: "Suspend" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Suspend" }).click();
  await expect(page.getByText("Cannot sign in to this business")).toBeVisible();
  expect((await cashierContext.request.get("/api/v1/sales")).status()).toBe(403);

  // It is all on the activity log.
  await page.goto("/activity");
  await expect(page.locator("main")).toContainText("Employee suspended");
  await expect(page.locator("main")).toContainText("Report exported");
  await expect(page.locator("main")).toContainText("Workplaces changed");
  await shot(page, "activity-log");

  await cashierContext.close();
  expect(failures).toEqual([]);
});
