import type { Page } from "@playwright/test";

/**
 * Walk through the five-step business setup (English): type, details,
 * settings, plan (the default plan stays chosen), finish.
 */
export async function onboard(page: Page, name: string, type?: string) {
  if (type) await page.click(`[data-type="${type}"]`);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.fill("#name", name);
  for (let step = 0; step < 3; step += 1) {
    await page.getByRole("button", { name: "Continue" }).click();
  }
  await page.getByRole("button", { name: "Finish setup" }).click();
}
