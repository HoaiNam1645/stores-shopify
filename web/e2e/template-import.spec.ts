import AxeBuilder from "@axe-core/playwright";
import { expect, test, type APIRequestContext } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { ADMIN_STATE, deleteTemplate, expectNoHorizontalOverflow, expectNoStrayScrollbars, hideDevOverlay, USER_STATE } from "./helpers";

test.use({ storageState: ADMIN_STATE });

const FIXTURE = path.resolve("../api/test/fixtures/team-thai-lich.json");
const CODE = "E2E-IMP";

async function cleanup(request: APIRequestContext) {
  const { templates } = await (await request.get("/api/templates?archived=1")).json();
  for (const t of templates as { id: string; code: string }[]) if (t.code === CODE) await deleteTemplate(request, t.id);
}
test.beforeEach(async ({ request }) => cleanup(request));
test.afterAll(async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: ADMIN_STATE, baseURL: test.info().project.use.baseURL });
  await cleanup(ctx.request);
  await ctx.close();
});

test("chọn file JSON → phân tích → thấy cảnh báo và đối chiếu → tạo template, mở trình sửa", async ({ page }) => {
  await page.goto("/templates");
  await page.getByRole("link", { name: "Nhập từ JSON" }).click();
  await hideDevOverlay(page);
  await page.locator("input[type=file]").setInputFiles(FIXTURE);
  await expect(page.getByLabel("Nội dung JSON")).toHaveValue(/shopify_options/);
  await page.getByRole("button", { name: "Phân tích" }).click();

  const card = page.getByRole("region", { name: "Team Thái - Lịch" });
  await expect(card.getByText("✓ Khớp 5/5 biến thể với JSON")).toBeVisible();
  await expect(card.getByText("5 biến thể · 2 nhóm giá")).toBeVisible();
  await expect(card).toContainText("Mô tả nói về áo nhưng template là lịch");
  await expect(card).toContainText("Health & Beauty");
  await expect(card.locator("dd", { hasText: "{{template}}-{{product}}-{{material}}-{{size}}" })).toBeVisible();

  await card.locator("summary").click();
  // Dữ liệu dev có thể đã có mã CAL (hệ thống tự đổi CAL-2)
  await expect(card.getByRole("table")).toContainText(/CAL(-\d+)?-0001-GLOSSY-14X115/);

  // Sửa mã: SKU mẫu đổi theo
  await card.getByLabel("Mã (dùng trong SKU)").fill(CODE);
  await expect(card.getByRole("table")).toContainText(`${CODE}-0001-GLOSSY-14X115`);
  await page.getByRole("button", { name: "Tạo 1 template" }).click();
  await expect(page).toHaveURL(/\/templates\/[0-9a-f-]{36}$/);
  await expect(page.locator(".tpl-title .chip", { hasText: "5 / 2048 biến thể" })).toBeVisible();
});

test("JSON hỏng: báo lỗi rõ, không có bản nháp", async ({ page }) => {
  await page.goto("/templates/import");
  await page.getByLabel("Nội dung JSON").fill('{ "options": [');
  await page.getByRole("button", { name: "Phân tích" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "JSON không hợp lệ" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Tạo/ })).toHaveCount(0);
});

test("bố cục 1280px và 390px, không lỗi truy cập", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/templates/import");
  await page.getByLabel("Nội dung JSON").fill(fs.readFileSync(FIXTURE, "utf8"));
  await page.getByRole("button", { name: "Phân tích" }).click();
  await expect(page.getByText("✓ Khớp 5/5 biến thể với JSON")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await expectNoStrayScrollbars(page, [".json-input"]);
  const axe = await new AxeBuilder({ page }).exclude("nextjs-portal").analyze();
  expect(axe.violations.filter((v) => v.impact === "critical" || v.impact === "serious").map((v) => v.id)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});

test("User không vào được", async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: USER_STATE, baseURL: test.info().project.use.baseURL });
  const page = await ctx.newPage();
  await page.goto("/templates/import");
  await expect(page.getByText("Chỉ Admin dùng được trang này")).toBeVisible();
  await ctx.close();
});
