import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { ADMIN_STATE, expectAlignedTable, expectCardsContainContent, expectNoHorizontalOverflow, expectNoStrayScrollbars, hideDevOverlay, USER_STATE } from "./helpers";

/** Dựa trên sản phẩm đã lưu trong Macor (đồng bộ từ Feline). Không bấm Đồng bộ trong test. */
test.use({ storageState: ADMIN_STATE });

test.beforeEach(async ({ request }) => {
  const r = await (await request.get("/api/ideas/products?perPage=1")).json();
  test.skip(!r.meta?.total, "Cần có sản phẩm Ideas trong DB");
});

test("lọc, sắp xếp, tìm; bộ lọc nằm trên URL và còn nguyên khi quay lại từ chi tiết", async ({ page }) => {
  await page.goto("/ideas");
  await hideDevOverlay(page);
  const cards = page.locator(".idea-card");
  await expect(cards.first()).toBeVisible();

  await page.getByLabel("Sắp xếp").selectOption("sold_7d");
  await expect(page).toHaveURL(/sort=sold_7d/);
  await page.getByLabel("Chỉ sản phẩm có đơn 30 ngày").click();
  await expect(page).toHaveURL(/sold=1/);
  await expect(page.getByLabel("Chỉ sản phẩm có đơn 30 ngày")).toBeChecked();
  const soldText = await cards.first().locator(".idea-sales b").innerText();
  expect(Number(soldText.replace(/\D/g, ""))).toBeGreaterThan(0);

  const title = (await cards.first().locator(".idea-title").getAttribute("title"))!;
  const word = title.split(/\s+/).find((w) => w.length > 5 && /^[a-z]+$/i.test(w))!;
  await page.getByLabel("Tìm sản phẩm").fill(word);
  await expect(page).toHaveURL(new RegExp(`q=${word}`));
  await expect(cards.first().locator(".idea-title")).toContainText(new RegExp(word, "i"));

  // Bấm sản phẩm mở tab mới; tab danh sách giữ nguyên bộ lọc.
  const [detail] = await Promise.all([page.context().waitForEvent("page"), cards.first().click()]);
  await expect(detail).toHaveURL(/\/ideas\/\d+\/\d+$/);
  await expect(detail.locator(".idea-bigprice")).toBeVisible({ timeout: 60_000 });
  await detail.close();
  await expect(page).toHaveURL(/sort=sold_7d.*sold=1|sold=1.*sort=sold_7d/);
  await expect(page.getByLabel("Tìm sản phẩm")).toHaveValue(word);
});

test("sắp xếp bán chạy hôm nay / hôm qua: số theo ngày là số nguyên, đúng thứ tự", async ({ page, request }) => {
  const top = (await (await request.get("/api/ideas/products?sort=sold_today&perPage=5")).json()).data as { soldToday: number; soldYesterday: number }[];
  for (let i = 1; i < top.length; i++) expect(top[i - 1]!.soldToday).toBeGreaterThanOrEqual(top[i]!.soldToday);
  await page.goto("/ideas");
  await hideDevOverlay(page);
  for (const [value, label] of [["sold_today", "Bán chạy hôm nay"], ["sold_yesterday", "Bán chạy hôm qua"]]) {
    await page.getByLabel("Sắp xếp").selectOption({ label });
    await expect(page).toHaveURL(new RegExp(`sort=${value}`));
    await expect(page.locator(".idea-card").first()).toBeVisible();
  }
  // Nhãn trên ảnh: số nguyên của hôm nay và hôm qua, không còn số trung bình "/ngày".
  const badge = page.locator(".idea-media .idea-badge").first();
  if (top[0] && (top[0].soldToday || top[0].soldYesterday)) await expect(badge).toHaveText(/^Hôm nay \d+ · Hôm qua \d+$/);
  await expect(page.getByText(/\/ngày/)).toHaveCount(0);
});

test("chi tiết: ảnh chuyển được, lọc biến thể theo option, bảng thẳng hàng", async ({ page }) => {
  await page.goto("/ideas?sold=1");
  await page.goto((await page.locator(".idea-card").first().getAttribute("href"))!);
  await expect(page.locator(".idea-bigprice")).toBeVisible({ timeout: 60_000 });
  await hideDevOverlay(page);

  const counter = page.locator(".gal-count");
  if (await counter.count()) {
    await expect(counter).toHaveText(/^1\//);
    await page.getByRole("button", { name: "Ảnh sau" }).click();
    await expect(counter).toHaveText(/^2\//);
  }

  const table = page.getByRole("table", { name: "Biến thể" });
  const firstSelect = page.locator("select[id^=iv-]").first();
  const opt = await firstSelect.locator("option").nth(1).getAttribute("value");
  await firstSelect.selectOption(opt!);
  const col = await table.locator("tbody tr td:first-child").allInnerTexts();
  expect(col.every((t) => t.trim() === opt)).toBe(true);

  await expectAlignedTable(page, "table[aria-label='Biến thể']:visible");
  await expectNoHorizontalOverflow(page);
  await expectNoStrayScrollbars(page);
  await expectCardsContainContent(page);
});

for (const width of [1280, 1920]) {
  test(`${width}px: lưới và chỉ số không tràn`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/ideas");
    await expect(page.locator(".idea-card").first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoStrayScrollbars(page);
    await expectCardsContainContent(page);
  });
}

test("điện thoại 390px: danh sách và chi tiết không tràn", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ideas");
  await expect(page.locator(".idea-card").first()).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expect(page.locator(".idea-card").first()).toHaveAttribute("target", "_blank");
  await page.goto((await page.locator(".idea-card").first().getAttribute("href"))!);
  await expect(page.locator(".idea-bigprice")).toBeVisible({ timeout: 60_000 });
  await expectNoHorizontalOverflow(page);
});

test("không có lỗi truy cập nghiêm trọng (axe)", async ({ page }) => {
  await page.goto("/ideas");
  await expect(page.locator(".idea-card").first()).toBeVisible();
  const r = await new AxeBuilder({ page }).exclude("nextjs-portal").analyze();
  expect(r.violations.filter((v) => v.impact === "critical" || v.impact === "serious").map((v) => `${v.id} (${v.nodes.length})`)).toEqual([]);
});

test("User xem được Ideas nhưng không có nút Đồng bộ, API đồng bộ bị chặn", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: USER_STATE, baseURL: test.info().project.use.baseURL });
  const page = await ctx.newPage();
  await page.goto("/ideas");
  await expect(page.locator(".idea-card").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Đồng bộ" })).toHaveCount(0);
  expect((await ctx.request.post("/api/ideas/sync")).status()).toBe(403);
  await ctx.close();
});
