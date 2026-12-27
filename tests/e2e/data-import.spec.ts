import { expect, test, type Page } from "@playwright/test";
import { onboard } from "./onboarding";

/** Data import: download a template, see every problem before saving, then import a clean file. */

const run = Date.now().toString(36);
const shots = process.env.E2E_SCREENSHOTS;

async function shot(page: Page, name: string) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}

const file = (name: string, lines: string[]) => ({
  name,
  mimeType: "text/csv",
  buffer: Buffer.from(lines.join("\r\n"), "utf8"),
});

test("a business imports products from a template, after the check shows what is wrong", async ({ page }) => {
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 500) failures.push(`${response.status()} ${response.url()}`);
  });
  await page.context().addCookies([{ name: "locale", value: "en", url: "http://localhost:3000" }]);
  await page.goto("/register");
  await page.fill("#fullName", "Owner");
  await page.fill("#email", `imp-owner-${run}@daljir.test`);
  await page.fill("#password", `Test-only-${run}`);
  await page.fill("#confirmPassword", `Test-only-${run}`);
  await page.click("button[type=submit]");
  await page.waitForURL("**/onboarding");
  await onboard(page, "Daljir Import Shop");
  await page.waitForURL("**/dashboard");

  // The products list leads to the import page.
  await page.goto("/inventory/products");
  await page.getByRole("link", { name: "Import" }).click();
  await page.waitForURL("**/imports?type=products");
  await expect(page.getByRole("heading", { name: "Import data" })).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Excel template" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/products-template\.xlsx$/);

  // A file with mistakes: every one is listed, and nothing is saved.
  await page.setInputFiles(
    '[data-testid="import-file"]',
    file("products.csv", [
      "Name *,SKU *,Selling price *,Cost price,Category,Opening quantity",
      `Rice 50kg,RICE-${run},56,48,Food,20`,
      `,OIL-${run},abc,,,`,
      `Sugar,RICE-${run},32,,,`,
    ]),
  );
  await expect(page.getByRole("tab", { name: "Errors (3)" })).toBeVisible();
  await expect(page.locator("main")).toContainText("This field is required.");
  await expect(page.locator("main")).toContainText("Must be a number.");
  await expect(page.locator("main")).toContainText("appears more than once in the file (first on row 2)");
  await expect(page.getByTestId("import-commit")).toBeDisabled();
  await shot(page, "import-errors");

  // The corrected file imports in one go, with opening stock.
  await page.setInputFiles(
    '[data-testid="import-file"]',
    file("products-fixed.csv", [
      "Name *,SKU *,Selling price *,Cost price,Category,Opening quantity",
      `Rice 50kg,RICE-${run},56,48,Food,20`,
      `Cooking oil,OIL-${run},8.5,7.2,Food,`,
      `Sugar,SUGAR-${run},32,28,,`,
    ]),
  );
  await expect(page.locator("main")).toContainText("All 3 rows are correct and ready to import.");
  await page.getByTestId("import-commit").click();
  await expect(page.getByTestId("import-result")).toContainText("3 records were saved.");
  await shot(page, "import-done");

  await page.goto("/inventory/products");
  await expect(page.locator("main")).toContainText(`OIL-${run}`);
  await page.goto("/inventory/stock-levels");
  await expect(page.locator("main")).toContainText("Rice 50kg");

  expect(failures).toEqual([]);
});
