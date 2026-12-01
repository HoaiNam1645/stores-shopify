import { expect, test, type Page, type Route } from "@playwright/test";
import { ADMIN_STATE, expectNoHorizontalOverflow, hideDevOverlay } from "./helpers";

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
  }));
  const deleted: string[][] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/board-archive/**", async (route) => {
    const u = new URL(route.request().url());
    const p = u.pathname.replace("/api/board-archive", "");
    if (p.startsWith("/images/")) return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    if (p === "/import") return json(route, { run: { id: "r1", status: "DONE", totalCards: 60, doneCards: 60, images: 120, bytes: 1e9, failed: 0, error: null, startedAt: "2026-12-01T01:00:00Z", finishedAt: "2026-12-01T02:00:00Z" }, running: false });
    if (p === "/facets") {
      const by = (k: "FMP" | "SPT") => cards.filter((c) => c.prefix === k).length;
      return json(route, { prefixes: [{ prefix: "FMP", count: by("FMP") }, { prefix: "SPT", count: by("SPT") }], lists: [{ name: "Lịch 2021", count: cards.length }], totals: { cards: cards.length, images: cards.length * 2, bytes: cards.length * 3_000_000 } });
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
      const page = Number(u.searchParams.get("page") ?? 1);
      const rows = cards.filter((c) => (!q || c.name.toLowerCase().includes(q)) && (!prefix || c.prefix === prefix));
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
  return { deleted };
}

test("tab Trello: lọc, xem, xoá một, xoá hàng loạt", async ({ page }) => {
  const api = await fakeArchive(page);
  await page.goto("/list-ideas");
  await hideDevOverlay(page);
  await page.getByRole("tab", { name: /Trello/ }).click();
  await expect(page).toHaveURL(/source=archive/);
  await expect(page.getByRole("tab", { name: /Trello/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("60 mẫu · 120 ảnh")).toBeVisible();
  const grid = page.getByRole("list", { name: "Mẫu Trello" });
  await expect(grid.getByRole("listitem")).toHaveCount(48);
  await page.getByRole("button", { name: "Tải thêm" }).click();
  await expect(grid.getByRole("listitem")).toHaveCount(60);

  await page.getByLabel("Mã").selectOption("SPT");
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
  await page.getByLabel("Mã").selectOption("");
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
