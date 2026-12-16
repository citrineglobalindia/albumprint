import { test, expect } from "@playwright/test";
import path from "node:path";
import { seedRole } from "./helpers";

const bill = path.join(process.cwd(), "tests/fixtures/purchase-bill.pdf");

test("accounts records expenses: vendor payment with receipt, GST and transaction ID; a pending bill is marked paid; edit and delete", async ({ page }) => {
  test.setTimeout(90_000);
  await seedRole(page, "accounts");
  await page.goto("/");
  await page.getByRole("link", { name: "Expenses" }).first().click();
  await expect(page.getByRole("heading", { name: "Expenses", exact: true })).toBeVisible();

  // 1. a paid vendor payment with a receipt
  await page.getByRole("button", { name: "Add expense" }).click();
  const f = page.getByTestId("expense-form");
  await f.getByLabel("Category").selectOption("Vendor payment");
  await f.getByLabel("Paid to").fill("Sri Balaji Papers");
  await f.getByLabel("Amount").fill("10000");
  await f.getByLabel("GST", { exact: true }).fill("1800");
  await expect(f.getByText("Total ₹11,800")).toBeVisible();
  await f.getByLabel("Payment mode").selectOption("Bank Transfer");
  await f.getByLabel("Transaction ID").fill("UTR123456789");
  await f.getByLabel("Paid from").fill("HDFC current a/c");
  await f.getByLabel("Bill number").fill("SBP/221");
  await f.getByLabel("Description").fill("Album paper stock for December");
  await f.getByLabel("Receipt file").setInputFiles(bill);
  await page.getByRole("button", { name: "Save expense" }).click();
  await expect(page.getByText(/Expense EXP\d{4}-001 added/).first()).toBeVisible();
  const t = page.getByTestId("expenses-table");
  const row1 = t.getByRole("row").filter({ hasText: "Sri Balaji Papers" });
  await expect(row1).toContainText("₹11,800");
  await expect(row1).toContainText("UTR123456789");
  await expect(row1).toContainText("Paid");
  await expect(row1.getByRole("button", { name: "View" })).toBeVisible();          // receipt attached

  // 2. a pending bill with a custom category, overdue
  await page.getByRole("button", { name: "Add expense" }).click();
  await f.getByLabel("Category").selectOption({ label: "➕ Other – name it & save…" });
  await f.getByLabel("New category name").fill("Studio cleaning");
  await f.getByRole("button", { name: "Save", exact: true }).click();
  await expect(f.getByLabel("Category")).toHaveValue("Studio cleaning");
  await f.getByLabel("Paid to").fill("CleanCo");
  await f.getByLabel("Amount").fill("2500");
  await f.getByRole("radio", { name: "Pending (to pay)" }).click();
  await f.getByLabel("Due date").fill("2020-01-01");
  await f.getByLabel("Expense date").fill("2019-12-20");
  await page.getByRole("button", { name: "Save expense" }).click();
  const row2 = t.getByRole("row").filter({ hasText: "CleanCo" });
  await expect(row2).toContainText("Overdue");
  await expect(page.getByTestId("expenses-total")).toHaveText("₹14,300");
  // the new category is saved and offered next time
  await page.getByRole("button", { name: "Add expense" }).click();
  await expect(f.getByLabel("Category").locator("option", { hasText: "Studio cleaning" })).toHaveCount(1);
  await f.getByRole("button", { name: "Manage" }).click();
  await expect(f.getByTestId("saved-categories")).toContainText("Studio cleaning");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("tab", { name: /Overdue/ }).click();
  await expect(t.getByRole("row").filter({ hasText: "Sri Balaji Papers" })).toHaveCount(0);
  await page.getByRole("tab", { name: /^All/ }).click();


  // 3. mark it paid
  await row2.getByRole("button", { name: "Mark paid" }).click();
  const mp = page.getByTestId("mark-paid");
  await mp.getByLabel("Paid by mode").selectOption("Cash");
  await mp.getByLabel("Paid transaction ID").fill("CASH-01");
  await page.getByRole("button", { name: "Mark paid" }).last().click();
  await expect(row2).toContainText("Paid");
  await expect(row2).toContainText("CASH-01");

  // 4. edit, then delete from the details
  await row2.getByRole("button", { name: "Edit" }).click();
  await f.getByLabel("Amount").fill("3000");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(row2).toContainText("₹3,000");
  await row2.click();
  const d = page.getByTestId("expense-details");
  await expect(d).toContainText("CleanCo");
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Delete expense" }).click();
  await expect(t.getByRole("row").filter({ hasText: "CleanCo" })).toHaveCount(0);

  // kept after a reload
  await page.reload();
  await expect(t.getByRole("row").filter({ hasText: "Sri Balaji Papers" })).toContainText("₹11,800");
});

test("only admin and accounts see Expenses", async ({ page }) => {
  await seedRole(page, "reception");
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Payments" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Expenses" })).toHaveCount(0);
});

test("an expense paid to a lab counts as paid to that lab", async ({ page }) => {
  await seedRole(page, "admin");
  const labName = "Test Print Lab";
  await page.addInitScript((n) => { if (!localStorage.getItem("albumpro.v1.labs")) localStorage.setItem("albumpro.v1.labs", JSON.stringify([{ id: "LABX", name: n, active: true }])); }, labName);
  await page.goto("/expenses");
  await page.getByRole("button", { name: "Add expense" }).click();
  const f = page.getByTestId("expense-form");
  await f.getByLabel("Lab", { exact: true }).selectOption({ label: labName });
  await f.getByLabel("Category").selectOption("Lab / printing");
  await f.getByLabel("Amount").fill("4000");
  await f.getByLabel("Payment mode").selectOption("UPI");
  await page.getByRole("button", { name: "Save expense" }).click();
  await expect(page.getByTestId("expenses-table").getByRole("row").filter({ hasText: labName })).toContainText("₹4,000");
  const paid = await page.evaluate(async () => (await import("/src/lib/labs.ts")).labPayable("LABX").paid);
  expect(paid).toBe(4000);
});
