import { expect, test } from "@playwright/test";
import fs from "node:fs";
import { ADMIN_STATE, hideDevOverlay, USER_STATE } from "./helpers";

test.use({ storageState: ADMIN_STATE });

/** Dựa trên lượt đăng đã có trong hệ thống; không tạo sản phẩm mới trên Shopify. */
test.beforeEach(async ({ request }) => {
  const { listings } = await (await request.get("/api/listings")).json();
  test.skip(!listings.length, "Cần ít nhất một lượt đăng trong hệ thống");
});

test("lọc, chọn, xuất CSV chuẩn Shopify, mở chi tiết", async ({ page }) => {
  await page.goto("/history");
  await hideDevOverlay(page);
  const table = page.getByRole("table", { name: "Lịch sử đăng" });
  const first = table.locator("tbody tr").first();
  await expect(first).toBeVisible();
  const title = (await first.locator("td").nth(2).locator("div[title]").first().getAttribute("title"))!;

  // Tìm không có kết quả rồi xoá tìm
  await page.getByLabel("Tìm sản phẩm").fill("zzz-khong-co-san-pham-nay");
  await expect(table.getByText("Không có lượt đăng nào khớp bộ lọc")).toBeVisible();
  await expect(page.getByRole("button", { name: "Xuất CSV theo bộ lọc" })).toBeDisabled();
  await page.getByLabel("Tìm sản phẩm").fill("");
  await expect(first).toBeVisible();

  // Chọn một dòng → xuất đúng sản phẩm đó
  await first.getByRole("checkbox").check();
  const button = page.getByRole("button", { name: "Xuất CSV 1 sản phẩm đã chọn" });
  const download = page.waitForEvent("download");
  await button.click();
  const file = await (await download).path();
  const text = fs.readFileSync(file, "utf8").replace(/^﻿/, "");
  const [header, firstRow] = text.split("\r\n");
  expect(header!.startsWith("Title,URL handle,Description")).toBe(true);
  expect(firstRow!.startsWith(`"${title.replace(/"/g, '""')}"`) || firstRow!.startsWith(title)).toBe(true);

  // Bấm dòng mở trang kết quả
  await first.locator("td").nth(1).click();
  await expect(page).toHaveURL(/\/publish\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
});

test("lọc theo trạng thái và thời gian giữ bảng gọn, không lỗi", async ({ page }) => {
  await page.goto("/history");
  await page.getByLabel("Trạng thái").selectOption("succeeded");
  await page.getByLabel("Thời gian").selectOption("30");
  // Đăng xong thì hiện trạng thái thật trên Shopify (như Shopify admin), không phải "Hoàn tất".
  const chips = page.getByRole("table", { name: "Lịch sử đăng" }).locator("tbody .chip");
  for (const c of await chips.all()) await expect(c).toHaveText(/^(Active|Draft|Archived|Unlisted)( · (Active|Draft|Archived|Unlisted))*$/);
});

test("đồng bộ với Shopify khi mở trang; lọc sản phẩm đã xoá trên store", async ({ page }) => {
  await page.goto("/history");
  await expect(page.getByRole("status").filter({ hasText: /Đã đồng bộ với Shopify lúc|Không đồng bộ được/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByLabel("Trên store")).toHaveValue("");
  // Mặc định: không có dòng nào đã xoá trên mọi store
  const chips = page.getByRole("table", { name: "Lịch sử đăng" }).locator("tbody .chip");
  for (const c of await chips.all()) await expect(c).not.toHaveText("Đã xoá");
  await page.getByLabel("Trên store").selectOption("deleted");
  await expect.poll(async () => (await chips.allInnerTexts()).every((t) => t === "Đã xoá")).toBe(true);
  await page.getByRole("button", { name: "Đồng bộ ngay" }).click();
  await expect(page.getByRole("button", { name: "Đồng bộ ngay" })).toBeEnabled({ timeout: 60_000 });
});

test("User chỉ thấy lượt của mình, không có lọc người đăng", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: USER_STATE, baseURL: test.info().project.use.baseURL });
  const page = await ctx.newPage();
  await page.goto("/history");
  await expect(page.getByText("Các lượt đăng của bạn.")).toBeVisible();
  await expect(page.getByLabel("Người đăng")).toHaveCount(0);
  const { listings } = await (await ctx.request.get("/api/listings")).json();
  const me = await (await ctx.request.get("/api/auth/me")).json();
  expect(listings.every((l: { createdBy: { id: string } | null }) => l.createdBy?.id === me.user.id)).toBe(true);
  await ctx.close();
});
