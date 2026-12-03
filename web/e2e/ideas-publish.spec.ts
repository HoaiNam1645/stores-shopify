import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { ADMIN_STATE, createTemplate, deleteTemplate, expectCardsContainContent, expectNoHorizontalOverflow, expectNoStrayScrollbars, hideDevOverlay } from "./helpers";

/**
 * Đăng từ Ideas (không bấm Đăng thật): mở form từ trang chi tiết, form điền sẵn từ TikTok,
 * khớp option với template E2E. Dùng sản phẩm Ideas có màu + size + ảnh theo màu trong DB.
 */
test.use({ storageState: ADMIN_STATE });
// Lần đầu mở form phải tải ảnh TikTok về (sau đó lấy từ bộ nhớ đệm).
test.setTimeout(180_000);

let template: { id: string; code: string };
let idea: { storeId: number; productId: string; title: string };

async function findIdea(request: APIRequestContext) {
  const r = await (await request.get("/api/ideas/products?perPage=20&sort=sold_30d")).json();
  return (r.data as { storeId: number; productId: string; title: string; skuCount: number }[] | undefined)?.find((p) => p.skuCount > 10) ?? null;
}

test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: ADMIN_STATE });
  const found = await findIdea(ctx.request);
  if (found) {
    idea = found;
    template = await createTemplate(ctx.request, "shirt", "E2E-IDEA");
  }
  await ctx.close();
});

test.afterAll(async ({ browser }) => {
  if (!template) return;
  const ctx = await browser.newContext({ storageState: ADMIN_STATE });
  await deleteTemplate(ctx.request, template.id);
  await ctx.close();
});

test.beforeEach(() => {
  test.skip(!idea, "Cần sản phẩm Ideas có biến thể trong DB");
});

/** Mở form đăng từ trang chi tiết Ideas và chờ điền sẵn xong (tải ảnh TikTok có thể mất ~10 giây). */
async function openPublish(page: Page) {
  await page.goto(`/ideas/${idea.storeId}/${idea.productId}`);
  await expect(page.locator(".idea-bigprice")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("link", { name: "Đăng lên Shopify" }).click();
  await expect(page).toHaveURL(new RegExp(`/publish\\?idea=${idea.storeId}:${idea.productId}$`));
  await expect(page.getByRole("region", { name: "Sản phẩm gốc" })).not.toHaveAttribute("aria-busy", "true", { timeout: 90_000 });
  await hideDevOverlay(page);
  const value = await page.locator("#p-tpl option").filter({ hasText: `(${template.code})` }).getAttribute("value");
  await page.locator("#p-tpl").selectOption(value!);
  await expect(page.locator(".match-report")).toContainText("Khớp với TikTok", { timeout: 30_000 });
}

test("điền sẵn từ TikTok: tên đã làm sạch, mô tả TikTok, ảnh tải về Macor, option khớp template", async ({ page }) => {
  await openPublish(page);
  const title = await page.locator("#p-title").inputValue();
  expect(title.length).toBeGreaterThan(5);
  expect(title).not.toMatch(/^\s*[[【]/);
  await expect(page.getByRole("region", { name: "Sản phẩm gốc" })).toContainText(idea.title.slice(0, 30));

  // Ảnh đã nằm trong Macor (/api/uploads), không dùng link TikTok
  const imgs = page.locator("#sec-images img");
  await expect(imgs.first()).toBeVisible();
  const srcs = await imgs.evaluateAll((els) => els.map((e) => (e as HTMLImageElement).getAttribute("src") ?? ""));
  expect(srcs.length).toBeGreaterThan(0);
  expect(srcs.every((s) => s.startsWith("/api/uploads/"))).toBe(true);

  await expect(page.getByRole("radio", { name: /Mô tả từ sản phẩm gốc/ })).toBeChecked();
  const report = await page.locator(".match-report").innerText();
  const m = report.match(/còn (\d+)\/(\d+) biến thể/);
  expect(m, report).not.toBeNull();
  expect(Number(m![1])).toBeGreaterThan(0);
  expect(Number(m![1])).toBeLessThanOrEqual(Number(m![2]));
  // Số biến thể ở khung xem trước đúng bằng số sau khi khớp
  await expect(page.locator(".dl dd strong").first()).toHaveText(m![1]!, { timeout: 15_000 });

  // Đổi sang mô tả template rồi đổi lại
  await page.getByRole("radio", { name: /Mô tả của template/ }).check();
  await expect(page.getByRole("radio", { name: /Mô tả của template/ })).toBeChecked();
  await page.getByRole("radio", { name: /Mô tả từ sản phẩm gốc/ }).check();

  // Chọn store thì nút đăng bật (không bấm)
  const store = page.locator("#sec-stores input[type=checkbox]:not([disabled])").first();
  if (await store.count()) {
    if (!(await store.isChecked())) await store.check();
    await expect(page.getByRole("button", { name: /Đăng lên \d+ store/ })).toBeEnabled({ timeout: 20_000 });
  }
});

test("tự nhận diện template khi mở form từ Ideas: chọn sẵn hoặc yêu cầu chọn tay, có lý do", async ({ page }) => {
  await page.goto(`/publish?idea=${idea.storeId}:${idea.productId}`);
  await hideDevOverlay(page);
  const box = page.getByRole("region", { name: "Tự nhận diện template" });
  await expect(box).toBeVisible({ timeout: 90_000 });
  await expect(box.locator(".chip").first()).toHaveText(/Tự nhận diện|Cần xác nhận|Không nhận diện được/);
  const label = (await box.locator(".chip").first().innerText()).trim();
  if (label === "Không nhận diện được") {
    await expect(page.locator("#p-tpl")).toHaveValue("");
  } else {
    expect(await page.locator("#p-tpl").inputValue()).not.toBe("");
    await expect(page.locator(".match-report")).toContainText("Khớp với TikTok", { timeout: 60_000 });
  }
  if (label === "Cần xác nhận") {
    await box.getByRole("button", { name: "Đúng template này" }).click();
    await expect(box.locator(".chip").first()).toHaveText("Đã xác nhận");
  }
});

test("giá theo TikTok mặc định; điều chỉnh % làm đổi giá; đổi sang giá template", async ({ page }) => {
  await openPublish(page);
  const box = page.getByRole("group", { name: "Giá bán" });
  await expect(box.getByRole("radio", { name: /Theo giá gốc/ })).toBeChecked();
  const report = page.locator(".match-report");
  await expect(report).toContainText("Giá: lấy từ sản phẩm gốc cho");
  const own = page.locator('#sec-options input.own[aria-label^="Giá "]:not([aria-label^="Giá gạch"])').first();
  await expect(own).toBeVisible({ timeout: 15_000 });
  const before = Number(await own.inputValue());
  expect(before).toBeGreaterThan(0);
  // Giá gạch ngang tự tính = giá bán × 1.3
  await expect(box.getByLabel("Giá gạch ngang", { exact: true })).toHaveValue("multiply");
  await expect(box.getByLabel("Hệ số giá gạch ngang")).toHaveValue("1.3");
  const cmpInput = page.locator('#sec-options input.own[aria-label^="Giá gạch ngang "]').first();
  await expect(cmpInput).toHaveValue((Math.round(before * 1.3 * 100) / 100).toFixed(2));

  // +10% và làm tròn .99: giá riêng đổi theo, nút Đăng khoá trong lúc khớp lại
  await box.getByLabel("Điều chỉnh").selectOption("percent");
  await box.getByLabel("Phần trăm điều chỉnh").fill("10");
  await box.getByLabel("Làm tròn lên .99").check();
  await expect(box.getByText(/bán \$40\.99, gạch ngang \$53\.99/)).toBeVisible();
  await expect.poll(async () => Number(await page.locator('#sec-options input.own[aria-label^="Giá "]:not([aria-label^="Giá gạch"])').first().inputValue()), { timeout: 20_000 }).not.toBe(before);
  const after = Number(await page.locator('#sec-options input.own[aria-label^="Giá "]:not([aria-label^="Giá gạch"])').first().inputValue());
  expect(Math.round((after % 1) * 100)).toBe(99);
  expect(after).toBeGreaterThanOrEqual(before * 1.1 - 0.01);

  await box.getByRole("radio", { name: /Theo template/ }).check();
  await expect(report).not.toContainText("Giá: lấy từ sản phẩm gốc", { timeout: 20_000 });
  await expect(box.getByLabel("Điều chỉnh")).toHaveCount(0);
});

for (const width of [1280, 390]) {
  test(`${width}px: form đăng từ Ideas không tràn, không thanh cuộn thừa`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openPublish(page);
    await expectNoHorizontalOverflow(page);
    // Bảng giá được phép cuộn ngang trong khung của nó (giống form đăng thường).
    await expectNoStrayScrollbars(page, [".table-scroll"]);
    await expectCardsContainContent(page);
  });
}

test("không có lỗi truy cập nghiêm trọng (axe)", async ({ page }) => {
  await openPublish(page);
  const r = await new AxeBuilder({ page }).include(".idea-src").include(".match-report").include("#sec-basic").analyze();
  expect(r.violations.filter((v) => v.impact === "critical" || v.impact === "serious")).toEqual([]);
});
