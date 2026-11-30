import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext } from "@playwright/test";
import {
  ADMIN_STATE,
  expectAlignedTable,
  expectNoHorizontalOverflow,
  expectNoStrayScrollbars,
  hideDevOverlay,
  USER_STATE,
} from "./helpers";

test.use({ storageState: ADMIN_STATE });

// Từ khoá thử có tiền tố riêng để không đụng danh sách thật và dọn được.
const P = "e2ekw";

async function cleanup(request: APIRequestContext) {
  const { keywords } = await (await request.get("/api/keywords")).json();
  for (const k of keywords as { id: string; phrase: string }[]) {
    if (k.phrase.toLowerCase().startsWith(P)) await request.delete(`/api/keywords/${k.id}`);
  }
}

test.beforeEach(async ({ request }) => cleanup(request));
test.afterAll(async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: ADMIN_STATE, baseURL: test.info().project.use.baseURL });
  await cleanup(ctx.request);
  await ctx.close();
});

test("thêm nhiều dòng, báo dòng bỏ qua; thử kiểm tra tô đúng chỗ; đổi mức, sửa, xoá", async ({ page }) => {
  await page.goto("/settings/keywords");
  await hideDevOverlay(page);

  await page.getByLabel("Từ khoá hoặc cụm từ").fill(`${P} Hello Kitty\n${P}-hello-kitty\n${P} Marvel`);
  await expect(page.getByText("3 dòng sẽ được thêm")).toBeVisible();
  await page.getByLabel("Nhóm", { exact: true }).fill("Bản quyền nhân vật");
  await page.getByRole("button", { name: "Thêm", exact: true }).click();

  const result = page.getByRole("status").filter({ hasText: "Đã thêm 2 từ khoá" });
  await expect(result).toContainText("bỏ qua 1");
  await expect(result).toContainText("trùng dòng khác trong lần thêm này");
  await expect(page.getByLabel("Từ khoá hoặc cụm từ")).toHaveValue("");

  const table = page.getByRole("table", { name: "Danh sách từ khoá cấm" });
  const phrase = (t: string) => table.locator("tbody td:first-child").getByText(t, { exact: true });
  const kitty = table.locator("tbody tr", { hasText: `${P} Hello Kitty` });
  await expect(kitty).toContainText("Bản quyền nhân vật");

  // Thử kiểm tra: không dấu, khác hoa thường, ký tự phân cách khác vẫn khớp; tô đúng đoạn.
  await page.getByLabel("Văn bản thử").fill(`Áo ${P.toUpperCase()}_HELLO_KITTY cho bé`);
  await page.getByRole("button", { name: "Kiểm tra", exact: true }).click();
  await expect(page.getByText("sản phẩm này sẽ bị chặn đăng")).toBeVisible();
  await expect(page.locator(".kw-hits mark")).toHaveText(`${P.toUpperCase()}_HELLO_KITTY`);

  // Đổi mức ngay trong bảng; tải lại vẫn giữ.
  await kitty.getByLabel(`Mức của ${P} Hello Kitty`).selectOption("WARN");
  await expect(page.getByRole("status").filter({ hasText: "giờ chỉ cảnh báo" })).toBeVisible();
  await page.reload();
  await expect(table.locator("tbody tr", { hasText: `${P} Hello Kitty` }).getByLabel(`Mức của ${P} Hello Kitty`)).toHaveValue("WARN");

  // Sửa chữ qua menu ⋯.
  await table.locator("tbody tr", { hasText: `${P} Marvel` }).getByRole("button", { name: `Thao tác cho ${P} Marvel` }).click();
  await page.getByRole("menuitem", { name: "Sửa" }).click();
  const dialog = page.getByRole("dialog", { name: "Sửa từ khoá" });
  await dialog.getByLabel("Từ khoá", { exact: true }).fill(`${P} hello kitty`);
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog.getByRole("alert")).toContainText("đã có trong danh sách");
  await dialog.getByLabel("Từ khoá", { exact: true }).fill(`${P} Marvel Comics`);
  await dialog.getByRole("button", { name: "Lưu" }).click();
  await expect(dialog).toBeHidden();
  await expect(phrase(`${P} Marvel Comics`)).toBeVisible();

  // Tìm không dấu, lọc theo mức.
  await page.getByLabel("Tìm từ khoá").fill(`${P} marvel`);
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await page.getByLabel("Tìm từ khoá").fill(P);
  await page.getByLabel("Lọc theo mức").selectOption("WARN");
  await expect(table.locator("tbody tr")).toHaveCount(1);
  await page.getByLabel("Lọc theo mức").selectOption("");

  // Xoá có xác nhận.
  await table.locator("tbody tr", { hasText: `${P} Marvel Comics` }).getByRole("button", { name: /Thao tác cho/ }).click();
  await page.getByRole("menuitem", { name: "Xoá" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xoá" }).click();
  await expect(page.getByRole("status").filter({ hasText: `Đã xoá "${P} Marvel Comics"` })).toBeVisible();
  await expect(phrase(`${P} Marvel Comics`)).toHaveCount(0);
});

test.describe("bố cục", () => {
  test.beforeEach(async ({ request }) => {
    await request.post("/api/keywords", {
      data: { text: `${P} Một từ khoá rất dài để xem cột có cắt bằng dấu ba chấm hay không khi màn hẹp\n${P} ngắn`, group: "Thương hiệu", level: "BLOCK" },
    });
    await request.post("/api/keywords", { data: { text: `${P} official`, group: "Khác", level: "WARN" } });
  });

  for (const width of [1280, 1440, 1920]) {
    test(`${width}px: bảng căn đều, không thanh cuộn thừa`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/settings/keywords");
      await hideDevOverlay(page);
      await expect(page.locator("table.data-table tbody tr").first()).toBeVisible();
      await expectAlignedTable(page);
      await expectNoHorizontalOverflow(page);
      await expectNoStrayScrollbars(page);
    });
  }

  test("điện thoại 390px: không tràn ngang", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/settings/keywords");
    await expect(page.locator("table.data-table")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoStrayScrollbars(page, [".card.flush"]);
  });

  test("không có lỗi truy cập nghiêm trọng (axe)", async ({ page }) => {
    await page.goto("/settings/keywords");
    await expect(page.locator("table.data-table")).toBeVisible();
    const result = await new AxeBuilder({ page }).exclude("nextjs-portal").analyze();
    const serious = result.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
  });
});

test("User không thấy mục Từ khoá cấm và không vào được trang", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: USER_STATE, baseURL: test.info().project.use.baseURL });
  const page = await ctx.newPage();
  await page.goto("/stores");
  await expect(page.getByRole("navigation", { name: "Điều hướng chính" }).getByText("Từ khoá cấm")).toHaveCount(0);
  await page.goto("/settings/keywords");
  await expect(page.getByText("Chỉ Admin dùng được trang này")).toBeVisible();
  expect((await ctx.request.get("/api/keywords")).status()).toBe(403);
  await ctx.close();
});
