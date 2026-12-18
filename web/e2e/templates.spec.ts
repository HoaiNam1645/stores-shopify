import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import fs from "node:fs";
import {
  ADMIN_STATE,
  createTemplate,
  deleteTemplate,
  expectNoHorizontalOverflow,
  expectNoStrayScrollbars,
  hideDevOverlay,
  USER_STATE,
  waitForEditor,
} from "./helpers";

test.use({ storageState: ADMIN_STATE });

let tpl: { id: string; code: string };

test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: ADMIN_STATE, baseURL: test.info().project.use.baseURL });
  // Mã cố định để ảnh mốc (có SKU) giống nhau giữa các lần chạy.
  tpl = await createTemplate(ctx.request, "shirt", "E2E-SNAP");
  await ctx.close();
});

test.afterAll(async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: ADMIN_STATE, baseURL: test.info().project.use.baseURL });
  await deleteTemplate(ctx.request, tpl.id);
  await ctx.close();
});

const TABS = ["Option", "Giá và phụ phí", "Biến thể và SKU", "Mô tả và SEO", "Mặc định khi đăng", "Form cá nhân hoá"];

test.describe("Danh sách template", () => {
  test("bảng chia cột cân đối, không tràn ngang, dòng bấm được", async ({ page }) => {
    await page.goto("/templates");
    const table = page.locator("table");
    await expect(table.getByText(tpl.code)).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const tableWidth = (await table.boundingBox())!.width;
    const headers = table.locator("thead th");
    const widths = await headers.evaluateAll((ths) => ths.map((th) => th.getBoundingClientRect().width));
    // Cột Template không được nuốt quá nửa bảng như bản cũ; cột hẹp nhất vẫn đủ đọc.
    expect(widths[1]! / tableWidth).toBeLessThan(0.35);
    expect(Math.min(...widths.slice(1, 8))).toBeGreaterThan(60); // cột 0 là ô chọn
    // Mọi ô trong một dòng cùng chiều cao (căn giữa, không ô nào xuống dòng bất thường).
    const row = table.locator("tbody tr", { hasText: tpl.code });
    const heights = await row.locator("td").evaluateAll((tds) => tds.map((td) => td.getBoundingClientRect().height));
    expect(new Set(heights.map(Math.round)).size).toBe(1);

    await row.locator("td").nth(2).click();
    await expect(page).toHaveURL(new RegExp(`/templates/${tpl.id}`));
  });

  test("menu ⋯ có Đăng sản phẩm, Nhân bản, Lưu trữ và Xoá, đóng bằng Esc", async ({ page }) => {
    await page.goto("/templates");
    const row = page.locator("tbody tr", { hasText: tpl.code });
    await row.getByRole("button", { name: /Thao tác khác/ }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem")).toHaveText(["Đăng sản phẩm", "Nhân bản", "Lưu trữ", "Xoá"]);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  });
});

test.describe("Trình sửa: bố cục", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`/templates/${tpl.id}`);
    await waitForEditor(page);
    await hideDevOverlay(page);
  });

  test("thanh tab một dòng, đủ 6 tab, không có thanh cuộn thừa", async ({ page }) => {
    const tabs = page.getByRole("tablist", { name: "Phần của template" });
    await expect(tabs.getByRole("tab")).toHaveCount(6);
    const tabBoxes = await tabs.getByRole("tab").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
    expect(new Set(tabBoxes.map(Math.round)).size, "tab bị xuống dòng").toBe(1);
    // Lỗi cũ: thanh tab cao hơn khung 1px → hiện thanh cuộn dọc ở góc phải.
    const { sh, ch } = await tabs.evaluate((e) => ({ sh: e.scrollHeight, ch: e.clientHeight }));
    expect(sh, "thanh tab tràn dọc").toBeLessThanOrEqual(ch);
    await expectNoStrayScrollbars(page);
  });

  test("màn rộng 1920px: không tràn, không thanh cuộn thừa ở mọi tab", async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    for (const name of TABS) {
      await page.getByRole("tab", { name: new RegExp(`^${name}`) }).click();
      await expectNoHorizontalOverflow(page);
      await expectNoStrayScrollbars(page);
    }
  });

  for (const name of TABS) {
    test(`tab "${name}": không tràn ngang, khớp ảnh mốc`, async ({ page }) => {
      await page.getByRole("tab", { name: new RegExp(`^${name}`) }).click();
      await expect(page.getByRole("tab", { name: new RegExp(`^${name}`) })).toHaveAttribute("aria-selected", "true");
      await page.waitForTimeout(400);
      await expectNoHorizontalOverflow(page);
      // Ô nhập trong cùng cột của bảng phải bằng nhau.
      for (const table of await page.locator("[role=tabpanel] table").all()) {
        const cols = await table.locator("tbody tr").first().locator("td").count();
        for (let c = 0; c < cols; c++) {
          const ws = await table.locator(`tbody tr td:nth-child(${c + 1}) input:not([type=checkbox]):not([type=color])`).evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
          if (ws.length > 1) expect(new Set(ws).size, `cột ${c + 1} có ô lệch độ rộng`).toBe(1);
        }
      }
      await expect(page).toHaveScreenshot(`tab-${name.replace(/\s+/g, "-")}.png`, {
        fullPage: true,
        mask: [page.locator(".tpl-title [role=status]"), page.locator("nav[aria-label='Điều hướng chính'] .xs")],
      });
    });
  }

  test("màn 1100px: tab cuộn ngang trong thanh, trang không tràn", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 900 });
    await expectNoHorizontalOverflow(page);
    await page.getByRole("tab", { name: /^Biến thể và SKU/ }).click();
    await expectNoHorizontalOverflow(page);
  });

  test("điện thoại 390px: không tràn ngang ở mọi tab", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const name of TABS) {
      await page.getByRole("tab", { name: new RegExp(`^${name}`) }).click();
      await expectNoHorizontalOverflow(page);
    }
  });
});

test.describe("Trình sửa: chức năng", () => {
  test("đổi tên giá trị, sửa riêng giá, tắt biến thể, lưu, tải lại, xuất CSV", async ({ page }) => {
    await page.goto(`/templates/${tpl.id}`);
    await waitForEditor(page);
    await expect(page.locator(".tpl-title .chip", { hasText: "68 / 2048" })).toBeVisible();

    const black = page.getByRole("region", { name: "Option Color" }).getByLabel("Giá trị", { exact: true }).first();
    await expect(black).toHaveValue("Black");
    await black.fill("Jet Black");
    await black.press("Enter");
    await expect(page.locator(".tpl-title").getByText("✓ Không có lỗi")).toBeVisible();

    await page.getByRole("tab", { name: /^Biến thể và SKU/ }).click();
    await page.getByLabel("Giá Unisex Tee / Jet Black / S").fill("19.99");
    await page.getByLabel("Bật Unisex Tee / Jet Black / M").uncheck();
    await expect(page.locator(".tpl-title .chip", { hasText: "67 / 2048" })).toBeVisible();

    await page.getByRole("button", { name: "Lưu template" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Đã lưu template" })).toBeVisible();
    await page.reload();
    await waitForEditor(page);
    await expect(page.locator(".tpl-title .chip", { hasText: "67 / 2048" })).toBeVisible();

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Xuất CSV" }).click();
    const file = await (await download).path();
    const lines = fs.readFileSync(file, "utf8").trim().split("\r\n");
    expect(lines).toHaveLength(1 + 67);
  });

  test("User chỉ xem: không có nút lưu, ô nhập bị khoá", async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: USER_STATE, baseURL: test.info().project.use.baseURL });
    const page = await ctx.newPage();
    await page.goto(`/templates/${tpl.id}`);
    await waitForEditor(page);
    await expect(page.getByText("Chỉ xem")).toBeVisible();
    await expect(page.getByRole("button", { name: "Lưu template" })).toHaveCount(0);
    await expect(page.getByLabel("Tên template")).toBeDisabled();
    await ctx.close();
  });
});

test.describe("Khả năng truy cập (axe)", () => {
  for (const [label, path] of [
    ["danh sách", "/templates"],
    ["trình sửa", "TEMPLATE"],
  ] as const) {
    test(`${label}: không có lỗi nghiêm trọng`, async ({ page }) => {
      await page.goto(path === "TEMPLATE" ? `/templates/${tpl.id}` : path);
      if (path === "TEMPLATE") await waitForEditor(page);
      else await expect(page.locator("table")).toBeVisible();
      const result = await new AxeBuilder({ page }).exclude("nextjs-portal").analyze();
      const serious = result.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
      expect(serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
    });
  }
});
