import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import { ADMIN_STATE, expectAlignedTable, expectCardsContainContent, expectNoHorizontalOverflow, expectNoStrayScrollbars, hideDevOverlay, USER_STATE } from "./helpers";

/** Dựa trên store đang kết nối và số đã kéo về (job chạy khi API khởi động). */
test.use({ storageState: ADMIN_STATE });

async function openOverview(page: Page) {
  await page.goto("/analytics");
  await hideDevOverlay(page);
  await expect(page.locator(".kpi:visible")).toHaveCount(5);
  await expect(page.getByRole("table", { name: "So sánh store" }).locator("tbody tr").first()).toBeVisible();
}

async function openStore(page: Page) {
  await openOverview(page);
  await page.getByRole("table", { name: "So sánh store" }).getByRole("link", { name: "Chi tiết" }).first().click();
  await expect(page).toHaveURL(/\/analytics\/[0-9a-f-]{36}/);
  await expect(page.locator(".kpi:visible")).toHaveCount(8);
}

test("tổng quan: 5 chỉ số, bộ lọc đổi kỳ so sánh, đổi tiền tệ; sang chi tiết store", async ({ page }) => {
  await openOverview(page);
  await expect(page.locator(".kpi-label:visible")).toHaveText(["Doanh thu", "Đơn hàng", "Giá trị đơn TB (AOV)", "Sessions", "Tỷ lệ chuyển đổi"]);
  await page.getByLabel("Khoảng thời gian").selectOption("7");
  await expect(page.getByLabel("So sánh với").locator("option:checked")).toHaveText(/So với kỳ trước \(\d+\/\d+ – \d+\/\d+\)/);
  await page.getByLabel("So sánh với").selectOption("previous_year");
  await expect(page.getByLabel("So sánh với").locator("option:checked")).toHaveText(/cùng kỳ năm trước \(\d+\/\d+\/\d{4} – \d+\/\d+\/\d{4}\)/);
  await page.getByLabel("Khoảng thời gian").selectOption("custom");
  await expect(page.getByLabel("Từ ngày")).toBeVisible();
  await page.getByLabel("Tiền tệ hiển thị").selectOption("original");
  await expect(page.getByText("tiền gốc của từng store")).toBeVisible();
  await page.getByRole("table", { name: "So sánh store" }).getByRole("link", { name: "Chi tiết" }).first().click();
  await expect(page.locator(".kpi-label:visible")).toHaveText(["Tổng doanh thu", "Doanh thu gộp", "Đơn hàng", "Đơn đã giao vận chuyển", "Giá trị đơn TB", "Sessions", "Tỷ lệ chuyển đổi", "Đơn từ khách quay lại"]);
});

test("chi tiết store: phễu, traffic, trang đích, rê chuột xem số theo ngày, xuất CSV", async ({ page }) => {
  await openStore(page);
  await expect(page.getByRole("region", { name: "Phễu chuyển đổi" }).locator("li")).toHaveCount(4);
  await expect(page.getByRole("table", { name: "Trang đích hàng đầu" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Sản phẩm đăng từ Macor" })).toBeVisible();

  // Biểu đồ sessions có số: rê chuột hiện bảng số
  const chart = page.getByRole("region", { name: "Sessions theo thời gian" }).locator("svg");
  if (await chart.count()) {
    await chart.scrollIntoViewIfNeeded();
    const box = (await chart.boundingBox())!;
    await page.mouse.move(box.x + box.width - 20, box.y + box.height / 2);
    await expect(page.locator(".chart-tip")).toBeVisible();
  }

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Xuất CSV" }).click();
  const text = fs.readFileSync(await (await download).path(), "utf8").replace(/^﻿/, "");
  const lines = text.trim().split("\r\n");
  expect(lines[0]!.startsWith("Ngày,Tổng doanh thu,Doanh thu gộp")).toBe(true);
  expect(lines).toHaveLength(31);
});

for (const width of [1280, 1440, 1920]) {
  test(`${width}px: tổng quan và chi tiết không tràn, bảng thẳng hàng`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openOverview(page);
    await expectNoHorizontalOverflow(page);
    await expectNoStrayScrollbars(page);
    await expectCardsContainContent(page);
    await expectAlignedTable(page, "table[aria-label='So sánh store']:visible");
    await openStore(page);
    await expectNoHorizontalOverflow(page);
    await expectNoStrayScrollbars(page);
    await expectCardsContainContent(page);
    await expectAlignedTable(page, "table[aria-label='Trang đích hàng đầu']:visible");
    await expectAlignedTable(page, "table[aria-label='Phân rã doanh thu']:visible");
  });
}

test("điện thoại 390px: không tràn ngang", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openStore(page);
  await expectNoHorizontalOverflow(page);
  await expectCardsContainContent(page);
});

test("không có lỗi truy cập nghiêm trọng (axe)", async ({ page }) => {
  await openStore(page);
  const result = await new AxeBuilder({ page }).exclude("nextjs-portal").analyze();
  const serious = result.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
});

test("User không thấy mục Thống kê, không vào được trang và API", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: USER_STATE, baseURL: test.info().project.use.baseURL });
  const page = await ctx.newPage();
  await page.goto("/stores");
  await expect(page.getByRole("navigation", { name: "Điều hướng chính" }).getByText("Thống kê")).toHaveCount(0);
  await page.goto("/analytics");
  await expect(page.getByText("Chỉ Admin dùng được trang này")).toBeVisible();
  expect((await ctx.request.get("/api/analytics/overview?from=2026-11-01&to=2026-11-02")).status()).toBe(403);
  await ctx.close();
});
