import { expect, test, type Page, type Route } from "@playwright/test";
import { ADMIN_STATE, expectNoHorizontalOverflow, hideDevOverlay, USER_STATE } from "./helpers";

/** List Ideas · tab Trello: kho mẫu (API giả lập bằng route): lọc, xem ảnh, xoá một và xoá hàng loạt. */
test.use({ storageState: ADMIN_STATE });

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function fakeArchive(page: Page) {
  let cards = Array.from({ length: 60 }, (_, i) => ({
    id: `c${i + 1}`,
    code: `${i < 50 ? "FMP" : "SPT"}${i + 1}`,
    prefix: i < 50 ? "FMP" : "SPT",
    name: `${i < 50 ? "FMP" : "SPT"}${i + 1}-mau-lich-${i % 2 ? "cat" : "dog"}`,
    listName: "Lịch 2021",
    imageCount: 2,
    bytes: 3_000_000,
    cover: `/api/board-archive/images/i${i + 1}?size=thumb`,
    active: false,
  }));
  const activations: { ids: string[]; active: boolean }[] = [];
  const deleted: string[][] = [];
  const boards = [{ id: "B0", shortLink: "1KDbW6Ab", name: "KHO LƯU TRỮ 2021", url: "https://trello.com/b/1KDbW6Ab/kho", prefixes: ["FMP", "SPT", "CRT"], cards: 60, images: 120 }];
  const calls: { method: string; path: string; body: unknown }[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/board-archive/**", async (route) => {
    const u = new URL(route.request().url());
    const p = u.pathname.replace("/api/board-archive", "");
    if (p.startsWith("/boards") || (p === "/import" && route.request().method() === "POST")) {
      const method = route.request().method();
      const body = route.request().postDataJSON() as Record<string, string> | null;
      calls.push({ method, path: p, body });
      if (p === "/import") return json(route, { run: null }, 201);
      if (p === "/boards" && method === "GET") return json(route, { configured: true, boards });
      if (p === "/boards" && method === "POST") {
        if (!/trello\.com\/b\//.test(body!.url)) return json(route, { message: ["Link board không hợp lệ (dạng https://trello.com/b/…)"] }, 400);
        boards.push({ id: "B1", shortLink: "6F18Kip0", name: "KHO LƯU TRỮ 2021 (Fmp-Spt)", url: "https://trello.com/b/6F18Kip0/kho", prefixes: body!.prefixes.split(/[ ,]+/).map((x) => x.toUpperCase()), cards: 0, images: 0 });
        return json(route, { board: boards[1] }, 201);
      }
      const id = p.split("/")[2];
      const b = boards.find((x) => x.id === id)!;
      if (method === "PATCH") b.prefixes = body!.prefixes.split(/[ ,]+/).map((x) => x.toUpperCase());
      if (method === "DELETE") boards.splice(boards.indexOf(b), 1);
      return json(route, { board: b });
    }
    if (p.startsWith("/images/")) return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    if (p === "/import") return json(route, { run: { id: "r1", status: "DONE", totalCards: 60, doneCards: 60, images: 120, bytes: 1e9, failed: 0, error: null, startedAt: "2026-12-01T01:00:00Z", finishedAt: "2026-12-01T02:00:00Z" }, running: false });
    if (p === "/facets") {
      const by = (k: "FMP" | "SPT") => cards.filter((c) => c.prefix === k).length;
      return json(route, { active: cards.filter((c) => c.active).length, boards: [{ id: "B0", name: "KHO LƯU TRỮ 2021", count: 50 }, { id: "B1", name: "KHO LƯU TRỮ 2021 (Fmp-Spt)", count: 10 }], prefixes: [{ prefix: "FMP", count: by("FMP") }, { prefix: "SPT", count: by("SPT") }], lists: [{ name: "Lịch 2021", count: cards.length }], totals: { cards: cards.length, images: cards.length * 2, bytes: cards.length * 3_000_000 } });
    }
    if (p === "/cards/active") {
      const b = route.request().postDataJSON() as { ids: string[]; active: boolean };
      activations.push(b);
      for (const c of cards) if (b.ids.includes(c.id)) c.active = b.active;
      return json(route, { updated: b.ids.length, active: b.active });
    }
    if (p === "/cards/delete") {
      const ids = (route.request().postDataJSON() as { ids: string[] }).ids;
      deleted.push(ids);
      cards = cards.filter((c) => !ids.includes(c.id));
      return json(route, { deleted: ids.length });
    }
    if (p === "/cards") {
      const q = (u.searchParams.get("q") ?? "").toLowerCase();
      const prefix = u.searchParams.get("prefix") ?? "";
      calls.push({ method: "GET", path: `/cards?board=${u.searchParams.get("board") ?? ""}`, body: null });
      const page = Number(u.searchParams.get("page") ?? 1);
      const active = u.searchParams.get("active") ?? "";
      const rows = cards.filter((c) => (!q || c.name.toLowerCase().includes(q)) && (!prefix || c.prefix === prefix) && (!active || c.active === (active === "1")));
      return json(route, { cards: rows.slice((page - 1) * 48, page * 48), total: rows.length, page, pages: Math.max(1, Math.ceil(rows.length / 48)) });
    }
    const m = p.match(/^\/cards\/(.+)$/);
    if (m) {
      const c = cards.find((x) => x.id === m[1]);
      if (!c) return json(route, { message: "Không tìm thấy mẫu" }, 404);
      return json(route, { card: { ...c, url: "https://trello.com/c/x", labels: ["Done"], images: [1, 2].map((n) => ({ id: `${c.id}-${n}`, name: `anh-${n}.png`, mimeType: "image/png", bytes: 1_500_000, width: 2000, height: 1500, isCover: n === 1, url: `/api/board-archive/images/${c.id}-${n}`, thumbUrl: `/api/board-archive/images/${c.id}-${n}?size=thumb` })) } });
    }
    return route.fallback();
  });
  return { deleted, calls, activations };
}

test("tab Trello: lọc, xem, xoá một, xoá hàng loạt", async ({ page }) => {
  const api = await fakeArchive(page);
  await page.goto("/list-ideas");
  await hideDevOverlay(page);
  await page.getByRole("tab", { name: /Trello/ }).click();
  await expect(page).toHaveURL(/source=archive/);
  await expect(page.getByRole("tab", { name: /Trello/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(/^60 mẫu · 120 ảnh/)).toBeVisible();
  const grid = page.getByRole("list", { name: "Mẫu Trello" });
  await expect(grid.getByRole("listitem")).toHaveCount(48);
  await page.getByRole("button", { name: "Tải thêm" }).click();
  await expect(grid.getByRole("listitem")).toHaveCount(60);

  await page.getByLabel("Mã", { exact: true }).selectOption("SPT");
  await expect(grid.getByRole("listitem")).toHaveCount(10);
  await page.getByLabel("Tìm mẫu").fill("cat");
  await page.getByRole("button", { name: "Tìm", exact: true }).click();
  await expect(grid.getByRole("listitem")).toHaveCount(5);

  // Xem chi tiết rồi xoá một.
  await grid.getByRole("button", { name: "Xem SPT52" }).click();
  const detail = page.getByRole("dialog", { name: "SPT52" });
  await expect(detail.getByRole("list", { name: "Ảnh của mẫu" }).getByRole("listitem")).toHaveCount(2);
  await expect(detail.getByText("Ảnh bìa")).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await detail.getByRole("button", { name: "Xoá mẫu" }).click();
  await page.getByRole("dialog", { name: "Xoá mẫu này?" }).getByRole("button", { name: "Xoá" }).click();
  await expect(page.getByText("Đã xoá 1 mẫu.")).toBeVisible();
  await expect(grid.getByRole("listitem")).toHaveCount(4);
  expect(api.deleted).toEqual([["c52"]]);

  // Xoá hàng loạt.
  await page.getByLabel("Mã", { exact: true }).selectOption("");
  await page.getByLabel("Tìm mẫu").fill("");
  await page.getByRole("button", { name: "Tìm", exact: true }).click();
  await expect(grid.getByRole("listitem")).toHaveCount(48);
  await page.getByLabel("Chọn FMP1", { exact: true }).check();
  await page.getByLabel("Chọn FMP2", { exact: true }).check();
  await page.getByLabel(/Chọn tất cả đang hiện/).check();
  await page.getByRole("button", { name: "Xoá 48 mẫu" }).click();
  await page.getByRole("dialog", { name: "Xoá 48 mẫu?" }).getByRole("button", { name: "Xoá" }).click();
  await expect(page.getByText("Đã xoá 48 mẫu.")).toBeVisible();
  await expect(grid.getByRole("listitem")).toHaveCount(11);
  expect(api.deleted[1]).toHaveLength(48);
  await expect(page.getByRole("tab", { name: /Trello/ })).toBeVisible();
});

test("tab Trello: thêm board bằng link, sửa mã, cào một board, lọc theo board", async ({ page }) => {
  const api = await fakeArchive(page);
  await page.goto("/list-ideas?source=archive");
  await hideDevOverlay(page);
  const panel = page.getByRole("region", { name: "Board Trello" });
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  await expect(panel).toContainText("Mã: FMP, SPT, CRT · 60 mẫu");

  await panel.getByRole("button", { name: "+ Thêm board" }).click();
  const dialog = page.getByRole("dialog", { name: "Thêm board Trello" });
  await expect(dialog.getByLabel("Mã cần cào")).toHaveValue("FMP, SPT");
  await dialog.getByLabel("Link board").fill("https://example.com/x");
  await dialog.getByRole("button", { name: "Thêm board" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Link board không hợp lệ");
  await dialog.getByLabel("Link board").fill("https://trello.com/b/6F18Kip0");
  await dialog.getByRole("button", { name: "Thêm board" }).click();
  await expect(dialog).toBeHidden();
  await expect(panel.getByRole("listitem")).toHaveCount(2);
  await expect(panel).toContainText("KHO LƯU TRỮ 2021 (Fmp-Spt)");
  expect(api.calls.findLast((c) => c.method === "POST" && c.path === "/boards")?.body).toEqual({ url: "https://trello.com/b/6F18Kip0", prefixes: "FMP, SPT" });

  await panel.getByRole("button", { name: "Sửa mã KHO LƯU TRỮ 2021 (Fmp-Spt)" }).click();
  const edit = page.getByRole("dialog", { name: /Mã cần cào/ });
  await edit.getByLabel("Mã cần cào").fill("FMP, SPT, CRT");
  await edit.getByRole("button", { name: "Lưu" }).click();
  await expect(panel).toContainText("Mã: FMP, SPT, CRT · 0 mẫu");

  await panel.getByRole("button", { name: "Cào KHO LƯU TRỮ 2021 (Fmp-Spt)" }).click();
  await expect.poll(() => api.calls.find((c) => c.path === "/import")?.body).toEqual({ boardId: "B1" });
  await expect(page.getByRole("button", { name: "Cào tất cả board" })).toBeVisible();

  await page.getByLabel("Board", { exact: true }).selectOption("B1");
  await expect.poll(() => api.calls.some((c) => c.path === "/cards?board=B1")).toBe(true);

  await panel.getByRole("button", { name: "Bỏ KHO LƯU TRỮ 2021 (Fmp-Spt)" }).click();
  await page.getByRole("dialog", { name: /Bỏ board/ }).getByRole("button", { name: "Bỏ board" }).click();
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
  await page.screenshot({ path: "test-results/archive-boards.png", fullPage: true });
});

test.describe("người dùng thường", () => {
  test.use({ storageState: USER_STATE });
  test("chọn và xoá mẫu được; không thấy quản lý board, không cào", async ({ page }) => {
    const api = await fakeArchive(page);
    await page.goto("/list-ideas?source=archive");
    await hideDevOverlay(page);
    const grid = page.getByRole("list", { name: "Mẫu Trello" });
    await expect(grid.getByRole("listitem")).toHaveCount(48);
    await expect(page.getByRole("region", { name: "Board Trello" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Cào/ })).toHaveCount(0);
    await page.getByLabel("Chọn FMP1", { exact: true }).check();
    await page.getByLabel("Chọn FMP2", { exact: true }).check();
    await page.getByRole("button", { name: "Xoá 2 mẫu" }).click();
    await page.getByRole("dialog", { name: "Xoá 2 mẫu?" }).getByRole("button", { name: "Xoá" }).click();
    await expect(page.getByText("Đã xoá 2 mẫu.")).toBeVisible();
    expect(api.deleted).toEqual([["c1", "c2"]]);
    await grid.getByRole("button", { name: "Xem FMP3", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "FMP3" }).getByRole("button", { name: "Xoá mẫu" })).toBeVisible();
  });
});

test("tab Trello: xác nhận mẫu để làm lại mockup, lọc đã xác nhận, bỏ xác nhận", async ({ page }) => {
  const api = await fakeArchive(page);
  await page.goto("/list-ideas?source=archive");
  await hideDevOverlay(page);
  const grid = page.getByRole("list", { name: "Mẫu Trello" });
  await expect(grid.getByRole("listitem")).toHaveCount(48);
  await page.getByLabel("Chọn FMP1", { exact: true }).check();
  await page.getByLabel("Chọn FMP2", { exact: true }).check();
  await page.getByRole("button", { name: "Xác nhận 2 mẫu" }).click();
  const toast = page.locator(".undo-toast");
  await expect(toast).toContainText("Đã xác nhận 2 mẫu để làm lại mockup.");
  expect(api.activations).toEqual([{ ids: ["c1", "c2"], active: true }]);
  // Hoàn tác: đảo lại đúng các mẫu vừa đổi.
  await toast.getByRole("button", { name: "Hoàn tác" }).click();
  await expect(toast).toHaveText(/Đã hoàn tác\./);
  expect(api.activations[1]).toEqual({ ids: ["c1", "c2"], active: false });
  await expect(grid.getByRole("listitem").filter({ hasText: "Đã xác nhận" })).toHaveCount(0);
  await page.getByLabel("Chọn FMP1", { exact: true }).check();
  await page.getByLabel("Chọn FMP2", { exact: true }).check();
  await page.getByRole("button", { name: "Xác nhận 2 mẫu" }).click();
  await expect(toast).toContainText("Đã xác nhận 2 mẫu");
  await expect(grid.getByRole("listitem").filter({ hasText: "Đã xác nhận" })).toHaveCount(2);

  await page.getByLabel("Trạng thái").selectOption("1");
  await expect(grid.getByRole("listitem")).toHaveCount(2);
  await expect(page.getByLabel("Trạng thái").locator("option:checked")).toHaveText("Đã xác nhận (2)");

  // Bỏ xác nhận từ chi tiết mẫu.
  await grid.getByRole("button", { name: "Xem FMP1", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "FMP1" });
  // Bấm ảnh trong chi tiết: xem phóng to, ← → chuyển ảnh, Esc chỉ đóng phần xem ảnh.
  await detail.getByRole("button", { name: "Xem ảnh 1" }).click();
  const box = page.getByRole("dialog", { name: "Xem ảnh" });
  await expect(box).toContainText("1/2");
  await page.keyboard.press("ArrowRight");
  await expect(box).toContainText("2/2");
  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
  await expect(detail).toBeVisible();
  await detail.getByRole("button", { name: "Bỏ xác nhận" }).click();
  await expect(detail.getByRole("button", { name: "Xác nhận", exact: true })).toBeVisible();
  expect(api.activations[3]).toEqual({ ids: ["c1"], active: false });
  await detail.getByRole("button", { name: "Đóng" }).click();
  await expect(grid.getByRole("listitem")).toHaveCount(1);
  // Bỏ xác nhận lỡ tay trong chi tiết: đóng rồi vẫn hoàn tác được.
  await expect(toast).toContainText("Đã bỏ xác nhận 1 mẫu.");
  await toast.getByRole("button", { name: "Hoàn tác" }).click();
  expect(api.activations[4]).toEqual({ ids: ["c1"], active: true });
  await expect(grid.getByRole("listitem")).toHaveCount(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});
