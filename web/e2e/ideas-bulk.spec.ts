import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN_STATE, createTemplate, deleteTemplate, expectAlignedTable, expectCardsContainContent, expectNoHorizontalOverflow, expectNoStrayScrollbars, hideDevOverlay } from "./helpers";

/**
 * Đăng hàng loạt từ Ideas (không bấm Đăng thật: tạo sản phẩm thật trên Shopify).
 * Chọn trên lưới → trang đăng hàng loạt → bảng xem lại theo template E2E.
 */
test.use({ storageState: ADMIN_STATE });
test.setTimeout(180_000);

let template: { id: string; code: string };

test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: ADMIN_STATE });
  const r = await (await ctx.request.get("/api/ideas/products?perPage=1")).json();
  if (r.meta?.total) template = await createTemplate(ctx.request, "shirt", "E2E-BULK");
  await ctx.close();
});

test.afterAll(async ({ browser }) => {
  if (!template) return;
  const ctx = await browser.newContext({ storageState: ADMIN_STATE });
  await deleteTemplate(ctx.request, template.id);
  await ctx.close();
});

test.beforeEach(() => {
  test.skip(!template, "Cần sản phẩm Ideas trong DB");
});

/** Chọn n sản phẩm đầu (đang có đơn) trên lưới Ideas. */
async function pick(page: Page, n: number) {
  await page.goto("/ideas?sold=1");
  await hideDevOverlay(page);
  const boxes = page.locator(".idea-pick input");
  await expect(boxes.first()).toBeVisible();
  for (let i = 0; i < n; i++) await boxes.nth(i).check();
  await expect(page.getByRole("region", { name: "Sản phẩm đã chọn" })).toContainText(`Đã chọn ${n}/50`);
}

/** Mở trang đăng hàng loạt, chọn template E2E và store đầu tiên, chờ kiểm tra xong. */
async function openBulk(page: Page, n: number) {
  await pick(page, n);
  await page.getByRole("link", { name: "Đăng hàng loạt" }).click();
  await expect(page).toHaveURL(/\/publish\/bulk$/);
  await hideDevOverlay(page);
  const value = await page.locator("#b-tpl option").filter({ hasText: `(${template.code})` }).getAttribute("value");
  await page.locator("#b-tpl").selectOption(value!);
  const store = page.locator("fieldset", { hasText: "Đăng lên" }).locator("input[type=checkbox]:not([disabled])").first();
  if (!(await store.isChecked())) await store.check();
  await expect(page.locator("#h-review").locator("..").getByText(/sẽ đăng/)).toBeVisible({ timeout: 150_000 });
}

test("chọn trên lưới: tick từng sản phẩm, chọn cả trang, giữ khi đổi trang, bỏ chọn", async ({ page }) => {
  await pick(page, 3);
  const bar = page.getByRole("region", { name: "Sản phẩm đã chọn" });
  // Bấm ô chọn không mở tab chi tiết
  expect(page.context().pages()).toHaveLength(1);
  await expect(page.locator(".idea-card.selected")).toHaveCount(3);
  await page.locator(".idea-pick input").first().uncheck();
  await expect(bar).toContainText("Đã chọn 2/50");

  // Lọc lại / tải lại trang vẫn giữ lựa chọn
  await page.reload();
  await expect(bar).toContainText("Đã chọn 2/50");

  await page.getByRole("button", { name: "Chọn cả trang" }).click();
  await expect(bar).toContainText(/Đã chọn (4[89]|50)\/50/);
  await bar.getByRole("button", { name: "Bỏ chọn" }).click();
  await expect(bar).toBeHidden();
});

test("xem lại lô: mỗi dòng có biến thể, ảnh, giá, kiểm tra; sửa tên kiểm tra lại; bỏ tick thì số đăng giảm", async ({ page }) => {
  await openBulk(page, 3);
  const table = page.getByRole("table", { name: "Sản phẩm trong lô" });
  await expect(table.locator("tbody tr")).toHaveCount(3);
  await expect(table.locator("tbody tr").first()).toContainText(/\d+\/68/);
  await expectAlignedTable(page, "table[aria-label='Sản phẩm trong lô']:visible");

  // Giá mặc định theo TikTok, ghi rõ nguồn ở từng dòng
  await expect(page.getByRole("group", { name: "Giá bán" }).getByRole("radio", { name: /Theo giá gốc/ })).toBeChecked();
  await expect(table.locator("tbody tr").first()).toContainText(/Theo giá gốc|Giá gốc · \d+ theo template/);

  const firstTitle = table.getByRole("textbox").first();
  const t = await firstTitle.inputValue();
  expect(t.length).toBeGreaterThan(3);
  expect(t).not.toMatch(/^\s*\[/);

  const status = page.locator("#h-review").locator("..");
  const before = Number((await status.innerText()).match(/(\d+) sẽ đăng/)![1]);
  await firstTitle.fill(`${t} sửa`);
  await expect(status.getByText(/Đang kiểm tra/)).toBeVisible();
  await expect(status.getByText(/sẽ đăng/)).toBeVisible({ timeout: 30_000 });

  const on = table.locator("tbody input[type=checkbox]:checked:not([disabled])").first();
  if (before > 0) {
    await on.uncheck();
    await expect(status).toContainText(`${before - 1} sẽ đăng`);
    await expect(page.getByRole("button", { name: `Đăng ${before - 1} sản phẩm` })).toBeVisible();
  }

  // Bỏ một sản phẩm khỏi danh sách
  await table.getByRole("button", { name: /^Bỏ .* khỏi danh sách$/ }).first().click();
  await expect(table.locator("tbody tr")).toHaveCount(2);
});

test("tự nhận diện: mặc định mỗi dòng có template riêng kèm độ chắc chắn; dòng chưa chắc không tự tick", async ({ page }) => {
  await pick(page, 3);
  await page.getByRole("link", { name: "Đăng hàng loạt" }).click();
  await hideDevOverlay(page);
  await expect(page.locator("#b-tpl")).toHaveValue("");
  const store = page.locator("fieldset", { hasText: "Đăng lên" }).locator("input[type=checkbox]:not([disabled])").first();
  if (!(await store.isChecked())) await store.check();
  await expect(page.locator("#h-review").locator("..").getByText(/sẽ đăng/)).toBeVisible({ timeout: 150_000 });
  const table = page.getByRole("table", { name: "Sản phẩm trong lô" });
  const rows = table.locator("tbody tr");
  await expect(rows).toHaveCount(3);
  for (let i = 0; i < 3; i++) {
    const row = rows.nth(i);
    const select = row.getByRole("combobox", { name: /^Template cho / });
    const chip = row.locator(".bulk-tpl .chip");
    await expect(chip).toHaveText(/Tự nhận diện|Cần xác nhận|Không nhận diện được/);
    const label = (await chip.innerText()).trim();
    const tick = row.getByRole("checkbox", { name: /^Đăng / });
    if (label === "Không nhận diện được") {
      await expect(select).toHaveValue("");
      await expect(tick).toBeDisabled();
    } else {
      expect(await select.inputValue()).not.toBe("");
      if (label === "Cần xác nhận") await expect(tick).not.toBeChecked();
    }
  }
  // Chọn tay template E2E cho dòng đầu: dòng đó dùng template đã chọn
  const first = rows.first().getByRole("combobox", { name: /^Template cho / });
  const value = await first.locator("option").filter({ hasText: template.code }).getAttribute("value");
  await first.selectOption(value!);
  await expect(rows.first().locator(".bulk-tpl")).toContainText("Chọn tay", { timeout: 60_000 });
  await expect(first).toHaveValue(value!);
});

test("chưa chọn store: báo rõ cần chọn store, không hiện như đang tải; chọn store thì nhận diện chạy", async ({ page }) => {
  await pick(page, 1);
  await page.getByRole("link", { name: "Đăng hàng loạt" }).click();
  await hideDevOverlay(page);
  const stores = page.locator("fieldset", { hasText: "Đăng lên" }).locator("input[type=checkbox]:not([disabled])");
  await expect(stores.first()).toBeVisible();
  for (const c of await stores.all()) if (await c.isChecked()) await c.uncheck();
  const row = page.getByRole("table", { name: "Sản phẩm trong lô" }).locator("tbody tr").first();
  await expect(page.getByText("Chọn ít nhất một store để bắt đầu nhận diện template và kiểm tra.")).toBeVisible();
  await expect(row).toContainText("Chọn store ở mục 1");
  await expect(row).not.toContainText("Đang nhận diện");
  await expect(row).not.toContainText("Đang kiểm tra");
  await stores.first().check();
  await expect(row.locator(".bulk-tpl")).toContainText(/Tự nhận diện|Cần xác nhận|Không nhận diện được/, { timeout: 120_000 });
});

for (const width of [1280, 390]) {
  test(`${width}px: trang đăng hàng loạt không tràn, không thanh cuộn thừa`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openBulk(page, 2);
    await expectNoHorizontalOverflow(page);
    await expectNoStrayScrollbars(page, [".card.flush"]);
    await expectCardsContainContent(page);
  });
}

test("trang trống khi chưa chọn; danh sách lô mở được", async ({ page }) => {
  await page.goto("/publish/bulk");
  await expect(page.getByText("Chưa chọn sản phẩm nào")).toBeVisible();
  await page.goto("/publish/batches");
  await expect(page.getByRole("heading", { name: "Các lô đăng hàng loạt" })).toBeVisible();
  await expectNoStrayScrollbars(page, [".card.flush"]);
});

test("không có lỗi truy cập nghiêm trọng (axe)", async ({ page }) => {
  await openBulk(page, 2);
  const r = await new AxeBuilder({ page }).exclude("nextjs-portal").analyze();
  expect(r.violations.filter((v) => v.impact === "critical" || v.impact === "serious").map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" | ")}`)).toEqual([]);
});
