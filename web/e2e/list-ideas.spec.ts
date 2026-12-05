import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { ADMIN_STATE, expectCardsContainContent, expectNoHorizontalOverflow, hideDevOverlay } from "./helpers";

/** List Ideas: tra cứu nguồn sản phẩm tham khảo (dữ liệu thật, cần LIST_IDEAS_* trong api/.env). */
test.use({ storageState: ADMIN_STATE });
test.setTimeout(120_000);

test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: ADMIN_STATE });
  const r = await ctx.request.post("/api/list-ideas/lookup", { data: { q: "calendar" } });
  test.skip(r.status() === 503, "Chưa cấu hình nguồn List Ideas");
  await ctx.close();
});

test("tìm theo từ khoá: lưới sản phẩm; sắp theo đang lên; tải thêm", async ({ page }) => {
  await page.goto("/list-ideas?tab=lookup");
  await hideDevOverlay(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("List Ideas");
  await page.getByLabel("Từ khoá, link sản phẩm hoặc link shop").fill("embroidered sweatshirt");
  await page.getByRole("button", { name: "Tìm" }).click();
  await expect(page).toHaveURL(/q=embroidered/);
  const cards = page.locator(".idea-card");
  await expect(cards.first()).toBeVisible({ timeout: 60_000 });
  const n = await cards.count();
  expect(n).toBeGreaterThan(10);
  // Bấm ảnh: xem phóng to ngay trên trang, không mở tab mới.
  const tabs = page.context().pages().length;
  await cards.first().locator(".idea-media").click();
  const box = page.getByRole("dialog", { name: "Xem ảnh" });
  await expect(box.locator("img")).toBeVisible();
  expect(page.context().pages()).toHaveLength(tabs);
  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
  await page.getByLabel("Sắp xếp").selectOption("trending");
  await expect(page.getByText(`Sắp lại ${n} sản phẩm đã tải`)).toBeVisible();
  await page.getByRole("button", { name: "Tải thêm" }).click();
  await expect.poll(() => cards.count(), { timeout: 60_000 }).toBeGreaterThan(n);
});

test("link sản phẩm: thẻ shop; xem mọi sản phẩm của shop; trang chi tiết", async ({ page }) => {
  // Lấy một sản phẩm thật từ kết quả tìm, rồi dán dạng đường dẫn sản phẩm
  const r = await (await page.request.post("/api/list-ideas/lookup", { data: { q: "funny calendar 2027" } })).json();
  const id = r.items[0].listingId as string;
  await page.goto("/list-ideas?tab=lookup");
  await page.getByLabel("Từ khoá, link sản phẩm hoặc link shop").fill(`/listing/${id}/some-title`);
  await page.getByRole("button", { name: "Tìm" }).click();
  const shop = page.locator(".li-shop");
  await expect(shop).toBeVisible({ timeout: 60_000 });
  await expect(shop).toContainText("Đã bán (cả shop)");
  await shop.getByRole("link", { name: "Xem mọi sản phẩm của shop" }).click();
  await expect(page.getByText(/sản phẩm đang bán của/)).toBeVisible({ timeout: 60_000 });

  await page.goto(`/list-ideas/${id}`);
  await hideDevOverlay(page);
  await expect(page.locator(".idea-bigprice")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Yêu thích", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Mở trang gốc ↗" }).first()).toHaveAttribute("target", "_blank");
  await page.locator(".idea-gallery-main img").click();
  const box = page.getByRole("dialog", { name: "Xem ảnh" });
  await expect(box.locator("img")).toBeVisible();
  await box.getByRole("button", { name: "Đóng xem ảnh" }).click();
  await expect(box).toBeHidden();
  // Bấm vùng trống cạnh ảnh: đóng
  await page.locator(".idea-gallery-main img").click();
  await expect(box.locator("img")).toBeVisible();
  await page.mouse.click(30, 300);
  await expect(box).toBeHidden();
  // Đánh giá: chưa cào thì xem đánh giá mới nhất từ nguồn
  await expect(page.getByRole("region", { name: "Đánh giá" })).toContainText(/Đang xem \d+ đánh giá mới nhất|Chưa có đánh giá/);
});

test("trang chính: tab theo sàn, nút Tra cứu mở popup, Esc đóng", async ({ page }) => {
  await page.goto("/list-ideas");
  await hideDevOverlay(page);
  const tabs = page.getByRole("tablist", { name: "Sàn đã cào" });
  await expect(tabs.getByRole("tab", { name: /Marketplace/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await tabs.getByRole("tab", { name: /Shopify/ }).click();
  await expect(page).toHaveURL(/source=shopify/);
  await expect(tabs.getByRole("tab", { name: /Shopify/ })).toHaveAttribute("aria-selected", "true");
  await page.locator(".page-head").getByRole("link", { name: "Tra cứu" }).click();
  const dialog = page.getByRole("dialog", { name: "Tra cứu" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Sàn")).toHaveValue("shopify");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/source=shopify/);
});

test("chỉ xem cho tới khi xác nhận cào; cào xong xem ở tab Đã cào; xoá", async ({ page }) => {
  const r = await (await page.request.post("/api/list-ideas/lookup", { data: { q: "funny calendar 2027" } })).json();
  const id = r.items[1].listingId as string;
  await page.goto(`/list-ideas?q=${encodeURIComponent(`/listing/${id}`)}`);
  await hideDevOverlay(page);
  const bar = page.getByRole("region", { name: "Cào dữ liệu" });
  await expect(bar).toContainText("Đang xem, chưa lưu", { timeout: 60_000 });
  await bar.getByRole("button", { name: "Xác nhận cào sản phẩm này" }).click();
  await expect(page.getByText("Đã cào và lưu")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("link", { name: "Xem trong Đã cào" }).click();
  await expect(page).toHaveURL(/tab=saved&crawl=/);
  await expect(page.locator(".li-crawl-title")).toContainText(id);
  await expect(page.getByRole("dialog", { name: "Tra cứu" })).toHaveCount(0);
  await expect(page.locator(".idea-card")).toHaveCount(1);

  // Sản phẩm đã lưu: đăng lẻ và chọn để đăng hàng loạt
  const grid = page.getByRole("list", { name: "Sản phẩm đã cào" });
  await expect(grid.getByRole("link", { name: /^Đăng / })).toHaveAttribute("href", `/publish?idea=0:${id}`);
  await grid.getByRole("checkbox").check();
  const picked = page.getByRole("region", { name: "Sản phẩm đã chọn" });
  await expect(picked).toContainText("Đã chọn 1");
  await expect(picked.getByRole("link", { name: "Đăng hàng loạt" })).toHaveAttribute("href", "/publish/bulk");
  await picked.getByRole("button", { name: "Bỏ chọn" }).click();
  await expect(picked).toHaveCount(0);

  // Tra cứu lại cùng sản phẩm: báo đã cào
  await page.goto(`/list-ideas?q=${encodeURIComponent(`/listing/${id}`)}`);
  await expect(page.getByRole("region", { name: "Cào dữ liệu" })).toContainText("Đã cào 1 sản phẩm", { timeout: 60_000 });

  // Danh sách lần cào, mở và xoá
  await page.goto("/list-ideas");
  await page.locator(".li-crawl-card", { hasText: id }).click();
  await page.getByRole("button", { name: "Xoá" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xoá" }).click();
  await expect(page).toHaveURL(/\/list-ideas$/);
  await expect(page.locator(".li-crawl-card", { hasText: id })).toHaveCount(0);
});

test("ô nhập không nhận ra: báo lỗi rõ", async ({ page }) => {
  await page.goto("/list-ideas?q=https%3A%2F%2Fexample.com%2Fabout");
  await expect(page.locator(".alert-danger")).toContainText("Không nhận ra link");
});

for (const width of [1280, 390]) {
  test(`${width}px: không tràn ngang`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/list-ideas?q=calendar");
    await hideDevOverlay(page);
    await expect(page.locator(".idea-card").first()).toBeVisible({ timeout: 60_000 });
    await expectNoHorizontalOverflow(page);
    await expectCardsContainContent(page);
  });
}

test("không có lỗi truy cập nghiêm trọng (axe)", async ({ page }) => {
  await page.goto("/list-ideas?q=calendar");
  await expect(page.locator(".idea-card").first()).toBeVisible({ timeout: 60_000 });
  const r = await new AxeBuilder({ page }).exclude("nextjs-portal").analyze();
  expect(r.violations.filter((v) => v.impact === "critical" || v.impact === "serious").map((v) => `${v.id}: ${v.nodes.map((x) => x.target).join(" | ")}`)).toEqual([]);
});
