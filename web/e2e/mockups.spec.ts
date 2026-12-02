import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { ADMIN_STATE, expectNoHorizontalOverflow, hideDevOverlay, USER_STATE } from "./helpers";

/**
 * Mockup với API thật (Python + OpenCV dựng thật): tạo cảnh, đặt vùng bằng kéo thả, lưới uốn, hoàn tác,
 * lưu, dựng thử trên máy chủ; tạo mockup từ thiết kế tải lên; Đã tạo: tải ZIP, xoá hàng loạt. Dữ liệu E2E-*, dọn sau khi chạy.
 */
test.setTimeout(180_000);

/** Ảnh PNG vẽ bằng canvas trong trình duyệt. */
async function pngOf(page: Page, kind: "base" | "design"): Promise<Buffer> {
  const b64 = await page.evaluate(async (k) => {
    const c = document.createElement("canvas");
    c.width = k === "base" ? 1600 : 900;
    c.height = k === "base" ? 1000 : 600;
    const x = c.getContext("2d")!;
    if (k === "base") {
      x.fillStyle = "#8a7a66";
      x.fillRect(0, 0, 1600, 1000);
      x.fillStyle = "#f7f7f5";
      x.beginPath();
      x.moveTo(420, 180);
      x.lineTo(1220, 220);
      x.lineTo(1190, 820);
      x.lineTo(440, 800);
      x.closePath();
      x.fill();
    } else {
      x.fillStyle = "#c0392b";
      x.fillRect(0, 0, 450, 600);
      x.fillStyle = "#2c3e95";
      x.fillRect(450, 0, 450, 600);
    }
    const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/png"));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (const v of bytes) s += String.fromCharCode(v);
    return btoa(s);
  }, kind);
  return Buffer.from(b64, "base64");
}

async function cleanup(request: APIRequestContext) {
  const { scenes } = await (await request.get("/api/mockups/scenes")).json();
  const sIds = (scenes as { id: string; name: string }[]).filter((s) => s.name.startsWith("E2E")).map((s) => s.id);
  if (sIds.length) await request.post("/api/mockups/scenes/delete", { data: { ids: sIds } });
  const { renders } = await (await request.get("/api/mockups/renders?q=E2E")).json();
  const rIds = (renders as { id: string }[]).map((r) => r.id);
  if (rIds.length) await request.post("/api/mockups/renders/delete", { data: { ids: rIds } });
  const { designs } = await (await request.get("/api/mockups/designs?q=E2E")).json();
  const dIds = (designs as { id: string }[]).map((d) => d.id);
  if (dIds.length) await request.post("/api/mockups/designs/delete", { data: { ids: dIds } });
}

async function dragTo(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

/** Toạ độ màn hình của một điểm trên ảnh nền (1600×1000). */
async function screenOf(page: Page, x: number, y: number) {
  const box = (await page.getByTestId("mk-stage-svg").boundingBox())!;
  return { x: box.x + (x / 1600) * box.width, y: box.y + (y / 1000) * box.height };
}

test.describe("Mockup (Admin)", () => {
  test.use({ storageState: ADMIN_STATE });
  test.beforeEach(async ({ request }) => cleanup(request));
  test.afterEach(async ({ request }) => cleanup(request));

  test("tạo cảnh, đặt vùng, uốn, lưu, dựng thử; tạo mockup; tải ZIP; xoá", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/mockups?tab=scenes");
    await hideDevOverlay(page);
    await page.getByRole("button", { name: "+ Cảnh mới" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Tên cảnh").fill("E2E Lịch treo tường");
    await dialog.getByLabel("Ảnh nền").setInputFiles({ name: "nen.png", mimeType: "image/png", buffer: await pngOf(page, "base") });
    await dialog.getByRole("button", { name: "Tạo và đặt vùng" }).click();
    await expect(page).toHaveURL(/\/mockups\/scenes\/[0-9a-f-]+$/);
    await expect(page.getByLabel("Tên cảnh")).toHaveValue("E2E Lịch treo tường");
    await expect(page.getByText("1600×1000 px")).toBeVisible();

    // Thêm vùng và kéo 4 góc khớp tờ giấy.
    await page.getByRole("button", { name: "+ Thêm vùng" }).click();
    const targets: [number, number][] = [[420, 180], [1220, 220], [1190, 820], [440, 800]];
    for (const [k, [x, y]] of targets.entries()) {
      const handle = (await page.getByTestId(`corner-${k}`).boundingBox())!;
      await dragTo(page, { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }, await screenOf(page, x, y));
    }
    const x0 = Number(await page.getByLabel("Trên trái X").inputValue());
    const y2 = Number(await page.getByLabel("Dưới phải Y").inputValue());
    expect(Math.abs(x0 - 420)).toBeLessThan(4);
    expect(Math.abs(y2 - 820)).toBeLessThan(4);

    // Nhập số chính xác; mũi tên dịch điểm đang chọn; hoàn tác.
    await page.getByLabel("Trên trái X").fill("420");
    await page.getByLabel("Trên trái Y").fill("180");
    await page.getByTestId("corner-0").click();
    await page.keyboard.press("Shift+ArrowRight");
    await expect(page.getByLabel("Trên trái X")).toHaveValue("430");
    await page.getByRole("button", { name: "↶" }).click();
    await expect(page.getByLabel("Trên trái X")).toHaveValue("420");

    // Lưới uốn 3×3: kéo nút giữa mép trên.
    await page.getByLabel("Lưới uốn (giấy cong, gáy lò xo)").selectOption("3");
    const node = (await page.getByTestId("node-1").boundingBox())!;
    await dragTo(page, { x: node.x + node.width / 2, y: node.y + node.height / 2 }, { x: node.x + node.width / 2, y: node.y + node.height / 2 + 12 });
    await page.getByLabel("Cách đặt").selectOption("fill");

    await expect(page.getByText("Chưa lưu")).toBeVisible();
    await page.getByRole("button", { name: "Lưu", exact: true }).click();
    await expect(page.getByText("Đã lưu cảnh.")).toBeVisible();
    await expect(page.getByText("Chưa lưu")).toHaveCount(0);
    await page.screenshot({ path: "test-results/mockup-editor.png" });

    // Dựng thử trên máy chủ bằng ảnh thử mặc định (mẫu kiểm tra).
    await page.getByRole("button", { name: "Dựng thử trên máy chủ" }).click();
    const preview = page.getByRole("dialog", { name: "Bản dựng trên máy chủ" });
    await expect(preview.getByRole("img", { name: "Ảnh dựng thử" })).toBeVisible({ timeout: 60_000 });
    await expect(preview).toContainText("Python + OpenCV dựng trong");
    await preview.screenshot({ path: "test-results/mockup-server-preview.png" });
    await preview.getByRole("button", { name: "Đóng" }).click();

    // Tạo mockup từ thiết kế tải lên.
    await page.goto("/mockups?tab=studio");
    const option = page.getByRole("button", { name: /E2E Lịch treo tường/ });
    await expect(option).toBeVisible(); // trang đã chạy xong (hydrate) trước khi chọn file
    await page.getByLabel("Ảnh thiết kế").setInputFiles({ name: "E2E-thiet-ke.png", mimeType: "image/png", buffer: await pngOf(page, "design") });
    await expect(page.getByRole("list", { name: "Thiết kế đã chọn" }).getByRole("listitem")).toHaveCount(1);
    if ((await option.getAttribute("aria-pressed")) !== "true") await option.click();
    await page.getByLabel("Định dạng").selectOption("png");
    await page.getByRole("button", { name: "Tạo 1 mockup" }).click();
    const results = page.getByRole("region", { name: "Kết quả" }).or(page.locator("section", { has: page.getByRole("heading", { name: "Kết quả" }) }));
    await expect(results.getByRole("img", { name: /E2E-thiet-ke-E2E-Lich-treo-tuong\.png/ })).toBeVisible({ timeout: 60_000 });
    await expect(results).toContainText("1 xong / 1");
    await expectNoHorizontalOverflow(page);
    const zip = page.waitForEvent("download");
    await results.getByRole("button", { name: "Tải tất cả (.zip)" }).click();
    expect((await zip).suggestedFilename()).toMatch(/^mockup-\d+\.zip$/);
    await page.screenshot({ path: "test-results/mockup-studio.png", fullPage: true });

    // Đã tạo: xem, xoá hàng loạt.
    await results.getByRole("link", { name: "Xem trong Đã tạo" }).click();
    await expect(page.getByRole("tab", { name: "Đã tạo" })).toHaveAttribute("aria-selected", "true");
    await page.getByLabel("Tìm ảnh mockup").fill("E2E");
    await page.getByRole("button", { name: "Tìm" }).click();
    const card = page.locator(".ar-card", { hasText: "E2E-thiet-ke" });
    await expect(card).toHaveCount(1);
    await card.getByRole("button", { name: /Xem/ }).click();
    await expect(page.getByRole("dialog")).toContainText("E2E Lịch treo tường");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Chọn tất cả đang hiện" }).click();
    await page.getByRole("button", { name: "Xoá 1 ảnh" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Xoá" }).click();
    await expect(page.getByText("Đã xoá 1 ảnh.")).toBeVisible();
  });
});

test.describe("Mockup (User)", () => {
  test.use({ storageState: USER_STATE });

  test("người dùng thường không tạo / sửa cảnh", async ({ page }) => {
    await page.goto("/mockups?tab=scenes");
    await expect(page.getByRole("tab", { name: "Cảnh mockup" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("button", { name: "+ Cảnh mới" })).toHaveCount(0);
    await page.getByRole("tab", { name: "Tạo mockup" }).click();
    await expect(page.getByRole("heading", { name: /Thiết kế/ })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoHorizontalOverflow(page);
  });
});
