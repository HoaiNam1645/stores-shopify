import { expect, test, type Page } from "@playwright/test";
import { ADMIN_STATE, expectNoHorizontalOverflow, hideDevOverlay } from "./helpers";

/**
 * List Ideas · Shopify: trình duyệt đọc thẳng store (giả lập bằng route, không gọi store thật),
 * xác nhận cào thì gửi về Macor; xem trong Đã cào; chi tiết sản phẩm; xoá.
 */
test.use({ storageState: ADMIN_STATE });
test.setTimeout(120_000);

const DOMAIN = "e2e-gifts.example";
const product = (n: number) => ({
  id: 7000 + n,
  title: `E2E Mug ${n}`,
  handle: `e2e-mug-${n}`,
  body_html: "<p>Great <b>mug</b></p><script>window.__x=1</script>",
  vendor: "E2E",
  product_type: "Mug",
  tags: ["mug", "gift"],
  published_at: "2026-11-25T10:00:00-05:00",
  created_at: "2026-11-25T10:00:00-05:00",
  images: [{ id: n, src: `https://cdn.example/e2e-${n}.png`, position: 1 }],
  options: [{ name: "Size", values: ["11oz", "15oz"] }],
  variants: [
    { id: n * 10 + 1, title: "11oz", option1: "11oz", option2: null, option3: null, price: "16.00", compare_at_price: "25.00", sku: `E${n}-11`, available: true },
    { id: n * 10 + 2, title: "15oz", option1: "15oz", option2: null, option3: null, price: "19.00", compare_at_price: null, sku: `E${n}-15`, available: true },
  ],
});
const all = Array.from({ length: 60 }, (_, i) => product(i + 1));

async function fakeStore(page: Page) {
  const json = (body: unknown, status = 200) => ({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  await page.route(`https://${DOMAIN}/**`, (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/meta.json") return route.fulfill(json({ name: "E2E Gifts", currency: "USD", published_products_count: all.length }));
    if (u.pathname === "/products.json") {
      const limit = Number(u.searchParams.get("limit") ?? 30);
      const page = Number(u.searchParams.get("page") ?? 1);
      return route.fulfill(json({ products: all.slice((page - 1) * limit, page * limit) }));
    }
    const m = u.pathname.match(/^\/products\/([^/]+)\.json$/);
    if (m) {
      const p = all.find((x) => x.handle === m[1]);
      return route.fulfill(p ? json({ product: { ...p, tags: p.tags.join(", ") } }) : json({}, 404));
    }
    return route.fulfill(json({}, 404));
  });
  await page.route("https://cdn.example/**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("89504e470d0a1a0a", "hex") }));
}

test("chọn sàn Shopify: xem store, tải thêm, cào, xem Đã cào, chi tiết, xoá", async ({ page }) => {
  await fakeStore(page);
  await page.goto("/list-ideas?tab=lookup");
  await hideDevOverlay(page);
  await page.getByLabel("Sàn").selectOption("shopify");
  await expect(page).toHaveURL(/src=shopify/);
  await page.getByLabel("Link store, collection hoặc sản phẩm Shopify").fill(`https://${DOMAIN}/`);
  await page.getByRole("button", { name: "Tìm" }).click();

  const shop = page.locator(".li-shop");
  await expect(shop).toContainText("E2E Gifts");
  await expect(shop).toContainText("Shopify");
  const cards = page.locator(".idea-card");
  await expect(cards).toHaveCount(48);
  await expect(cards.first()).toContainText("$16.00 – $19.00");
  await expect(cards.first()).toContainText("2 biến thể · Mug");
  await page.getByRole("button", { name: "Tải thêm" }).click();
  await expect(cards).toHaveCount(60);
  await expect(page.getByRole("button", { name: "Tải thêm" })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  const bar = page.getByRole("region", { name: "Cào dữ liệu" });
  await expect(bar).toContainText("Đang xem, chưa lưu");
  await bar.getByLabel("Số sản phẩm").selectOption("48");
  await bar.getByRole("button", { name: "Xác nhận cào 48 sản phẩm" }).click();
  await expect(page.getByText("Đã cào và lưu 48 sản phẩm")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("link", { name: "Xem trong Đã cào" }).click();
  await expect(page.locator(".li-crawl-title .li-src")).toHaveText("Shopify");
  await expect(page.locator(".li-crawl-title .chip")).toHaveText("Shop");
  await expect(page.locator(".li-crawl-title")).toContainText("E2E Gifts");
  await expect(cards).toHaveCount(48);
  await expect(page.locator(".li-shop")).toContainText(DOMAIN);

  // Chi tiết sản phẩm: đọc thẳng từ store; mô tả dạng chữ (không chạy script)
  const href = await cards.first().getAttribute("href");
  await page.goto(href!);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("E2E Mug 1");
  await expect(page.locator(".data-table")).toContainText("E1-11");
  await expect(page.locator(".data-table")).toContainText("$25.00");
  await expect(page.locator(".li-desc")).toHaveText("Great mug");
  expect(await page.evaluate(() => (window as unknown as { __x?: number }).__x)).toBeUndefined();

  // Danh sách: lọc theo sàn, tìm theo tên miền
  await page.goto("/list-ideas?tab=saved&source=shopify");
  await expect(page.getByLabel("Sàn")).toHaveValue("shopify");
  const crawl = page.locator(".li-crawl-card", { hasText: "E2E Gifts" });
  await expect(crawl).toContainText(DOMAIN);
  await expect(page.locator(".li-crawl-card .li-src").first()).toHaveText("Shopify");
  await page.getByLabel("Tìm lần cào").fill("e2e-gifts");
  await expect(page.locator(".li-crawl-card")).toHaveCount(1);
  await page.getByLabel("Sàn").selectOption("market");
  await expect(page.locator(".li-crawl-card", { hasText: "E2E Gifts" })).toHaveCount(0);

  // Tra cứu lại store: báo đã cào; rồi xoá lần cào
  await page.goto(`/list-ideas?tab=lookup&src=shopify&q=${encodeURIComponent(`https://${DOMAIN}`)}`);
  await expect(page.getByRole("region", { name: "Cào dữ liệu" })).toContainText("Đã cào 48 sản phẩm");
  await page.getByRole("link", { name: "Xem bản đã cào" }).click();
  await page.getByRole("button", { name: "Xoá" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xoá" }).click();
  await expect(page).toHaveURL(/tab=saved$/);
});

test("store chặn hoặc link sai: báo lỗi rõ", async ({ page }) => {
  await page.route("https://blocked.example/**", (route) => route.fulfill({ status: 403, headers: { "access-control-allow-origin": "*" }, body: "blocked" }));
  await page.goto(`/list-ideas?tab=lookup&src=shopify&q=${encodeURIComponent("https://blocked.example")}`);
  await expect(page.locator(".alert-danger")).toContainText("tạm chặn truy cập");
  await page.goto(`/list-ideas?tab=lookup&src=shopify&q=${encodeURIComponent("không phải link")}`);
  await expect(page.locator(".alert-danger")).toContainText("Không nhận ra link");
});
