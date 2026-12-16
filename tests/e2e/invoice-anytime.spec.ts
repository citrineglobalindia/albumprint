import { test, expect } from "@playwright/test";
import { readFileSync, copyFileSync, mkdirSync } from "node:fs";
import { buildOrder, seedRole } from "./helpers";

// The invoice can be generated at any time: from the order builder on any step (a draft), from the orders list and the order page.
const keep = (src: string, name: string) => { try { mkdirSync("test-results/invoices", { recursive: true }); copyFileSync(src, `test-results/invoices/${name}`); } catch { /* only for a look */ } };

test("invoice PDF from the builder before finalizing, from the orders list and from the order page", async ({ page }) => {
  await seedRole(page, "reception");
  await page.goto("/orders/new");
  await page.getByRole("radio", { name: /Album Printing Only|Printing Only/ }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: /^Search customer/ }).click();
  await page.getByRole("button", { name: /^Sharma Studio/ }).first().click();
  // on the event step already: the draft invoice can be downloaded
  const [d1] = await Promise.all([page.waitForEvent("download"), page.getByTestId("builder-invoice-pdf").click()]);
  expect(d1.suggestedFilename()).toBe("Invoice_draft.pdf");
  const p1 = readFileSync((await d1.path())!); expect(p1.subarray(0, 4).toString()).toBe("%PDF"); keep((await d1.path())!, "draft.pdf");

  await page.goto("/orders");
  const row = page.getByRole("row").filter({ hasText: "IDP" }).first();
  await row.getByRole("button", { name: /actions|more/i }).last().click();
  const [d2] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Invoice PDF" }).click()]);
  expect(d2.suggestedFilename()).toMatch(/^Invoice_.+\.pdf$/);
  expect(readFileSync((await d2.path())!).subarray(0, 4).toString()).toBe("%PDF"); keep((await d2.path())!, "order.pdf");

  await page.goto("/orders/IDP00001");
  const [d3] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Invoice PDF" }).click()]);
  expect(readFileSync((await d3.path())!).subarray(0, 4).toString()).toBe("%PDF");
});

test("an order waiting for admin approval (discount above the limit) can still give its invoice PDF", async ({ page }) => {
  await seedRole(page, "reception");
  await buildOrder(page, { type: /Album Printing Only/, eventName: "Veeresh-Baskar", discountPct: "15", finalize: false,
    albums: [{ name: "Wedding album", sheets: 34, copies: 2, cover: "Leatherette cover (sample)", box: "Premium box (sample)" }, { name: "Reception album", sheets: 20 }] });
  await page.getByRole("button", { name: /^Finalize/ }).click().catch(() => {});
  await expect(page.getByTestId("finalized")).toHaveCount(0);                     // reception cannot finalize it…
  const [d] = await Promise.all([page.waitForEvent("download"), page.getByTestId("builder-invoice-pdf").click()]);
  expect(d.suggestedFilename()).toBe("Invoice_draft.pdf");
  expect(readFileSync((await d.path())!).subarray(0, 4).toString()).toBe("%PDF"); keep((await d.path())!, "approval.pdf");
});
