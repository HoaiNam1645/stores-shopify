import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import zlib from "node:zlib";
import { ADMIN_STATE, createTemplate, deleteTemplate, expectCardsContainContent, expectNoHorizontalOverflow, expectNoStrayScrollbars, hideDevOverlay } from "./helpers";

/**
 * Màn Đăng sản phẩm. Test dừng trước nút Đăng: bấm Đăng sẽ tạo sản phẩm thật trên store đang kết nối.
 * Luồng đăng thật (Shopify) đã có test e2e phía API với Shopify giả, và chạy thử trên store Maconor.
 */
test.use({ storageState: ADMIN_STATE });

let tpl: { id: string; code: string };
const KW = "e2ekwpub";

function png(seed: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const x of buf) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(64, 0);
  ihdr.writeUInt32BE(64, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(64 * 3, seed)]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(Array.from({ length: 64 }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}

test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: ADMIN_STATE, baseURL: test.info().project.use.baseURL });
  tpl = await createTemplate(ctx.request, "shirt", "E2E-PUB");
  await ctx.close();
});

test.afterAll(async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: ADMIN_STATE, baseURL: test.info().project.use.baseURL });
  await deleteTemplate(ctx.request, tpl.id);
  const { keywords } = await (await ctx.request.get("/api/keywords")).json();
  for (const k of keywords as { id: string; phrase: string }[]) if (k.phrase.startsWith(KW)) await ctx.request.delete(`/api/keywords/${k.id}`);
  await ctx.close();
});

async function open(page: Page) {
  await page.goto(`/publish?template=${tpl.id}`);
  await hideDevOverlay(page);
  await expect(page.getByLabel("Template", { exact: true })).toHaveValue(tpl.id);
  await expect(page.getByRole("table", { name: "Giá riêng theo biến thể" })).toBeVisible();
}

const summary = (page: Page) => page.getByRole("region", { name: "Xem trước" });

test("điền form: ảnh, bỏ giá trị option, giá riêng, giá hàng loạt; kiểm tra sạch thì nút Đăng bật", async ({ page }) => {
  await open(page);
  const button = page.getByRole("button", { name: /^Đăng lên/ });
  await expect(button).toBeDisabled();
  await expect(page.locator(".check-list .error")).toContainText(["Chưa nhập tên sản phẩm", "Chưa có ảnh sản phẩm"]);

  await page.getByLabel("Tên sản phẩm").fill("Áo thun E2E Gia đình");
  await expect(page.getByText("Handle: ao-thun-e2e-gia-dinh")).toBeVisible();

  // Ảnh: tải 2 file, file không phải ảnh bị từ chối ngay trên trình duyệt.
  await page.locator("input[type=file]").setInputFiles([
    { name: "den.png", mimeType: "image/png", buffer: png(20) },
    { name: "trang.png", mimeType: "image/png", buffer: png(230) },
    { name: "ghi-chu.txt", mimeType: "text/plain", buffer: Buffer.from("x") },
  ]);
  await expect(page.locator(".img-tile img")).toHaveCount(2);
  await expect(page.getByText("Chỉ nhận JPG, PNG, WebP, GIF")).toBeVisible();
  await expect(page.locator(".img-pos").first()).toHaveText("1 · chính");
  await page.getByLabel("Gán ảnh 1 cho").selectOption({ label: "Color: Black" });
  // Đổi thứ tự bằng nút: ảnh 2 lên đầu
  await page.getByRole("button", { name: "Đưa ảnh 2 lên trước" }).click();
  await expect(page.getByLabel("Gán ảnh 2 cho")).toHaveValue("color\u0000Black");

  // Bỏ style Hoodie: 68 → 44 biến thể
  await expect(summary(page).getByText("68", { exact: true })).toBeVisible();
  await page.getByRole("group", { name: /Style/ }).getByRole("button", { name: "Hoodie" }).click();
  await expect(summary(page).getByText("44", { exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: /Style/ }).getByRole("button", { name: "Hoodie" })).toHaveAttribute("aria-pressed", "false");

  // Giá riêng: nhập giá cho một biến thể
  const price = page.getByLabel("Giá Unisex Tee / Black / S", { exact: true });
  await price.fill("19.5");
  await price.press("Enter");
  await expect(page.getByLabel("Giá Unisex Tee / Black / S", { exact: true })).toHaveClass(/own/);
  await expect(summary(page)).toContainText("19.50 –");
  await expect(page.getByRole("button", { name: "Đặt lại theo template (1)" })).toBeEnabled();

  // Giá hàng loạt cho tab Women's Tee (20 biến thể)
  await page.getByRole("tab", { name: /Women's Tee/ }).click();
  await page.getByLabel("Giá cho các biến thể đang hiện").fill("23");
  await page.getByRole("button", { name: "Áp dụng cho 20" }).click();
  await expect(page.getByRole("button", { name: "Đặt lại theo template (21)" })).toBeVisible();
  await page.getByRole("button", { name: "Đặt lại theo template (21)" }).click();
  await expect(page.getByRole("button", { name: /^Đặt lại theo template$/ })).toBeDisabled();

  // Giá gạch ngang ≤ giá bán là lỗi chặn đăng
  await page.getByRole("tab", { name: /Unisex Tee/ }).click();
  const cmp = page.getByLabel("Giá gạch ngang Unisex Tee / Navy / M");
  await cmp.fill("10");
  await cmp.press("Enter");
  await expect(page.locator(".check-list .error")).toContainText(["Giá gạch ngang không lớn hơn giá bán: Unisex Tee / Navy / M (10.00 ≤ 24.99)"]);
  await cmp.fill("0");
  await cmp.press("Enter");
  await expect(page.locator(".check-list .error")).toHaveCount(0);

  // Store: có ít nhất một store đang kết nối thì nút Đăng bật
  const stores = page.getByRole("group", { name: "Đăng lên" }).getByRole("checkbox");
  if ((await stores.count()) && !(await stores.first().isChecked())) await stores.first().check();
  await expect(button).toBeEnabled();
  await expect(button).toHaveText(/^Đăng lên 1 store$/);
});

test("từ khoá cấm trong tên: báo lỗi, tô chỗ khớp, khoá nút Đăng", async ({ page, request }) => {
  await request.post("/api/keywords", { data: { text: `${KW} brand`, group: "Thương hiệu", level: "BLOCK" } });
  await open(page);
  await page.getByLabel("Tên sản phẩm").fill(`Áo ${KW.toUpperCase()}-Brand cho bé`);
  await expect(page.locator(".check-list .error")).toContainText([`Từ khoá cấm “${KW} brand” trong tên sản phẩm`]);
  await expect(page.locator(".kw-hits mark").first()).toHaveText(`${KW.toUpperCase()}-Brand`);
  await expect(page.getByRole("button", { name: /^Đăng lên/ })).toBeDisabled();
});

test("xem như trên store: chọn biến thể đổi giá, SKU, ảnh theo màu; form cá nhân hoá; mô tả", async ({ page }) => {
  await open(page);
  await page.getByLabel("Tên sản phẩm").fill("Áo thun E2E Cửa hàng");
  await page.locator("input[type=file]").setInputFiles([
    { name: "trang.png", mimeType: "image/png", buffer: png(230) },
    { name: "den.png", mimeType: "image/png", buffer: png(20) },
  ]);
  await expect(page.locator(".img-tile img")).toHaveCount(2);
  await page.getByLabel("Gán ảnh 2 cho").selectOption({ label: "Color: Black" });
  const price = page.getByLabel("Giá Unisex Tee / Black / S", { exact: true });
  await price.fill("19.5");
  await price.press("Enter");
  await expect(page.getByLabel("Giá Unisex Tee / Black / S", { exact: true })).toHaveClass(/own/);

  const card = page.locator(".sf-card");
  await expect(card).toContainText("Áo thun E2E Cửa hàng");
  await expect(card).toContainText("From $19.50");
  await card.click();
  const dlg = page.getByRole("dialog", { name: "Xem trước trang sản phẩm trên store" });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole("heading", { level: 1 })).toHaveText("Áo thun E2E Cửa hàng");
  await expect(dlg.locator(".sf-url")).toContainText("/products/ao-thun-e2e-cua-hang");

  const pill = (name: string) => dlg.locator(".sf-option", { hasText: name });
  await pill("Style").getByRole("button", { name: "Unisex Tee" }).click();
  await pill("Size").getByRole("button", { name: "S", exact: true }).click();
  await pill("Color").getByRole("button", { name: "Black" }).click();
  await expect(dlg.locator(".sf-price")).toContainText("$19.50");
  await expect(dlg.locator(".sf-sku")).toHaveText(new RegExp(`^SKU: ${tpl.code}-\\d+-UT-BLK-S$`, "i"));
  // Ảnh gán cho Black được hiện khi chọn Black
  await expect(dlg.locator(".sf-thumbs button").nth(1)).toHaveAttribute("aria-current", "true");
  await pill("Size").getByRole("button", { name: "M", exact: true }).click();
  await expect(dlg.locator(".sf-price")).toContainText("$24.99");
  await expect(dlg.locator(".sf-sku")).toContainText("-M");

  // Form cá nhân hoá của template và mô tả đã lọc
  await expect(dlg.locator(".sf-personalize")).toBeVisible();
  await expect(dlg.locator(".sf-desc")).not.toBeEmpty();

  const r = await new AxeBuilder({ page }).include(".sf-dialog").analyze();
  expect(r.violations.filter((v) => v.impact === "critical" || v.impact === "serious").map((v) => v.id)).toEqual([]);

  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();

  // Điện thoại: một cột, không tràn ngang trong khung
  await page.setViewportSize({ width: 390, height: 844 });
  await card.click();
  await expect(dlg).toBeVisible();
  expect(await dlg.locator(".sf-scroll").evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  await dlg.getByRole("button", { name: "Đóng" }).click();
  await expect(dlg).toBeHidden();
});

for (const width of [1280, 1440, 1920]) {
  test(`${width}px: không tràn, không thanh cuộn thừa`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page);
    await expectNoHorizontalOverflow(page);
    await expectNoStrayScrollbars(page, [".table-scroll"]);
    await expectCardsContainContent(page);
  });
}

test("điện thoại 390px: không tràn ngang", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expectNoHorizontalOverflow(page);
  await expectCardsContainContent(page);
  // Ảnh xếp ít nhất 2 cột, không chiếm cả chiều ngang
  await page.locator("input[type=file]").setInputFiles([{ name: "a.png", mimeType: "image/png", buffer: png(10) }]);
  await expect(page.locator(".img-tile img")).toHaveCount(1);
  const [tile, grid] = await Promise.all([page.locator(".img-tile").first().boundingBox(), page.locator(".img-grid").boundingBox()]);
  expect(tile!.width).toBeLessThan(grid!.width / 2);
});

test("không có lỗi truy cập nghiêm trọng (axe)", async ({ page }) => {
  await open(page);
  const result = await new AxeBuilder({ page }).exclude("nextjs-portal").analyze();
  const serious = result.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
});
