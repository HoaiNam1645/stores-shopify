import { expect, test, type Route } from "@playwright/test";
import { ADMIN_STATE, expectNoHorizontalOverflow, hideDevOverlay } from "./helpers";

/** Tab Trello · Làm mới bằng AI (API giả lập bằng route): gửi yêu cầu đổi năm, duyệt giữ / bỏ, làm lại kèm ghi chú. */
test.use({ storageState: ADMIN_STATE });

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("làm mới mẫu bằng AI: gửi yêu cầu, so sánh, giữ, bỏ, làm lại", async ({ page }) => {
  const cards = [1, 2, 3].map((i) => ({ id: `c${i}`, code: `FMP${i}`, prefix: "FMP", name: `FMP${i}-lich`, listName: "Lịch 2021", imageCount: i === 1 ? 3 : 1, bytes: 1000, cover: `/api/board-archive/images/i${i}?size=thumb`, active: true, refreshed: null as string | null, ai: null as object | null }));
  // FMP3 đã có bản AI ở nhiều trạng thái: thẻ ở kho phải hiện đủ.
  cards[2].ai = { queued: 1, running: 1, pending: 2, kept: 1, rejected: 1, failed: 1 };
  const item = (i: number, over: object = {}) => ({ id: `r${i}`, cardId: `c${i}`, code: `FMP${i}`, name: `FMP${i}-lich`, status: "DONE", mode: "year", year: 2027, note: null, error: null, kept: null as boolean | null, width: 1024, height: 768, costUsd: 0.05 as number | null, createdAt: "2026-12-03T00:00:00Z", finishedAt: "2026-12-03T00:01:00Z", source: `/api/board-archive/images/i${i}?size=thumb`, sourceFull: `/api/board-archive/images/i${i}`, result: `/api/board-archive/refresh/images/r${i}?size=thumb`, resultFull: `/api/board-archive/refresh/images/r${i}`, ...over });
  let items: ReturnType<typeof item>[] = [];
  const posts: { path: string; body: unknown }[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/board-archive/**", async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname.replace("/api/board-archive", "");
    if (req.method() === "POST") posts.push({ path: p, body: req.postDataJSON() });
    if (p.startsWith("/images/") || p.startsWith("/refresh/images/")) return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    if (p === "/boards") return json(route, { configured: true, boards: [] });
    if (p === "/import") return json(route, { run: null, running: false });
    if (p === "/facets") return json(route, { prefixes: [{ prefix: "FMP", count: 3 }], lists: [], boards: [], active: 3, refreshed: 0, totals: { cards: 3, images: 3, bytes: 3000 } });
    if (p === "/cards") return json(route, { cards, total: 3, page: 1, pages: 1 });
    const counts = { queued: 0, running: 0, pending: items.filter((i) => i.kept === null).length, kept: items.filter((i) => i.kept === true).length, rejected: items.filter((i) => i.kept === false).length, failed: 0 };
    const done = items.filter((i) => i.costUsd != null);
    const cost = { totalUsd: done.length * 0.05, images: done.length, perImageUsd: done.length ? 0.05 : 0.06, measured: done.length > 0 };
    if (p === "/refresh/summary") return json(route, { configured: true, model: "m", defaultYear: 2027, paused: null, counts, cost });
    if (p === "/refresh" && req.method() === "POST") {
      const b = req.postDataJSON() as { ids: string[] };
      // FMP1: 2 ảnh (bìa + ảnh 2), FMP2: 1 ảnh.
      items = b.ids.flatMap((id) => {
        const k = Number(id.slice(1));
        const cover = item(k, { position: 0, isCover: true });
        return k === 1 ? [cover, item(1, { id: "r1b", position: 1, isCover: false, sourceFull: "/api/board-archive/images/i1b", resultFull: "/api/board-archive/refresh/images/r1b" })] : [cover];
      });
      return json(route, { queued: b.ids.length, skipped: 0 }, 201);
    }
    if (p === "/refresh") {
      const state = new URL(req.url()).searchParams.get("state");
      const shown = items.filter((i) => (state === "pending" ? i.kept === null : state === "kept" ? i.kept === true : state === "rejected" ? i.kept === false : state === "" || !state));
      return json(route, { items: shown, total: shown.length, cards: new Set(shown.map((i) => i.cardId)).size, page: 1, pages: 1 });
    }
    if (p === "/refresh/decide") {
      const b = req.postDataJSON() as { ids: string[]; kept: boolean };
      items = items.map((i) => (b.ids.includes(i.id) ? { ...i, kept: b.kept } : i));
      return json(route, { updated: b.ids.length, kept: b.kept });
    }
    if (p.endsWith("/retry")) {
      items = items.map((i) => (p.includes(i.id) ? { ...i, kept: false } : i));
      items.push(item(9, { cardId: "c2", code: "FMP2", status: "QUEUED", result: null, resultFull: null, costUsd: null, note: "số năm to hơn" }));
      return json(route, { item: items.at(-1) }, 201);
    }
    return json(route, { message: "not mocked" }, 404);
  });

  await page.goto("/list-ideas?source=archive");
  await hideDevOverlay(page);
  const ai3 = page.getByLabel("AI FMP3");
  for (const t of ["2 chờ duyệt", "1 AI đang làm", "1 chờ làm", "✓ 1 đã giữ", "1 đã bỏ", "1 lỗi"]) await expect(ai3.getByText(t, { exact: true })).toBeVisible();
  await expect(page.getByLabel("AI FMP1")).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Chọn FMP1" }).check();
  await page.getByRole("checkbox", { name: "Chọn FMP2" }).check();
  await page.getByRole("button", { name: "Làm mới 2 mẫu bằng AI" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("textbox", { name: "Năm mới" })).toHaveValue("2027");
  await expect(dlg.getByText("lịch 2022-2023 → 2027-2028")).toBeVisible();
  // Mặc định làm mọi ảnh: FMP1 có 3 ảnh + FMP2 1 ảnh.
  await expect(dlg.getByTestId("rf-estimate")).toContainText("≈ 0,240 USD");
  await expect(dlg.getByRole("button", { name: "Làm mới 2 mẫu (4 ảnh)" })).toBeVisible();
  await dlg.getByRole("checkbox", { name: /Chỉ làm ảnh bìa/ }).check();
  await expect(dlg.getByTestId("rf-estimate")).toContainText("≈ 0,120 USD");
  await dlg.getByRole("checkbox", { name: /Chỉ làm ảnh bìa/ }).uncheck();
  await expect(dlg.getByTestId("rf-estimate")).toContainText("mức ước tính khi chưa có ảnh nào");
  await dlg.getByLabel("Ghi chú thêm (tuỳ chọn)").fill("giữ font gốc");
  await dlg.getByRole("button", { name: "Làm mới 2 mẫu (4 ảnh)" }).click();
  expect(posts.find((x) => x.path === "/refresh")!.body).toEqual({ ids: ["c1", "c2"], mode: "year", year: 2027, note: "giữ font gốc", again: false, scope: "all" });

  await expect(page).toHaveURL(/view=refresh/);
  await expect(page.getByRole("tab", { name: /Chờ duyệt/ })).toHaveAttribute("aria-selected", "true");
  // Một thẻ mỗi mã: FMP1 gom 2 ảnh.
  const grid = page.getByRole("list", { name: "Bản làm mới theo mẫu" });
  await expect(grid.locator(":scope > li")).toHaveCount(2);
  await expect(page.getByText("Hiện 2/2 mẫu (3/3 bản)")).toBeVisible();
  await expect(grid.getByText("2 chờ duyệt", { exact: true })).toBeVisible();
  await expect(grid.getByRole("button", { name: "Giữ FMP1" })).toHaveText("Giữ 2 ảnh");
  await grid.getByRole("button", { name: "Xem FMP1 Ảnh 2" }).click();
  const box = page.getByRole("dialog", { name: "Xem ảnh" });
  await expect(box).toContainText("4/4");
  await expect(box).toContainText("FMP1 · Ảnh 2 · Mới");
  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();

  await page.getByRole("button", { name: "Xem FMP1", exact: true }).click();
  const dlgCard = page.getByRole("dialog", { name: "FMP1 · 2 ảnh" });
  await expect(dlgCard.getByRole("img", { name: "FMP1 Ảnh 1 (bìa) mới" })).toBeVisible();
  await expect(dlgCard.getByRole("img", { name: "FMP1 Ảnh 2 mới" })).toBeVisible();
  await expect(dlgCard.getByText("1024×768 · 0,050 USD").first()).toBeVisible();
  await dlgCard.getByRole("button", { name: "Xem Ảnh 1 (bìa) mới" }).click();
  await expect(box).toContainText("2/4");
  await expect(box).toContainText("FMP1 · Ảnh 1 (bìa) · Mới");
  await box.getByRole("button", { name: "Ảnh trước" }).click();
  await expect(box).toContainText("FMP1 · Ảnh 1 (bìa) · Gốc");
  await page.keyboard.press("Escape");
  await expect(box).toBeHidden();
  await expect(dlgCard).toBeVisible();
  // Giữ một ảnh: hộp vẫn mở, còn lại ảnh 2 chờ duyệt.
  await dlgCard.getByRole("button", { name: "Giữ Ảnh 1 (bìa)" }).click();
  await expect(page.getByText("Đã giữ 1 bản làm mới.")).toBeVisible();
  expect(posts.at(-1)).toEqual({ path: "/refresh/decide", body: { ids: ["r1"], kept: true } });
  await expect(page.getByRole("dialog", { name: "FMP1 · 1 ảnh" })).toBeVisible();
  await page.getByRole("dialog", { name: "FMP1 · 1 ảnh" }).getByRole("button", { name: "Đóng" }).click();
  await expect(page.getByRole("dialog", { name: /FMP1/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Làm lại FMP2" }).click();
  await page.getByLabel("Ghi chú cho AI").fill("số năm to hơn");
  await page.getByRole("dialog").getByRole("button", { name: "Làm lại" }).click();
  await expect(page.getByText("Đã gửi làm lại FMP2.")).toBeVisible();
  expect(posts.at(-1)).toEqual({ path: "/refresh/r2/retry", body: { note: "số năm to hơn" } });

  await expect(page.getByTestId("rf-cost")).toContainText("Đã tốn 0,150 USD cho 3 ảnh");
  await page.getByRole("tab", { name: /Đã giữ/ }).click();
  await expect(page.getByRole("button", { name: "Xem FMP1", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page);
});

test("làm mới mẫu bằng AI: hàng đợi tạm dừng thì chạy tiếp; làm lại tất cả bản lỗi", async ({ page }) => {
  let paused: { reason: string; at: string } | null = { reason: "AI sửa ảnh lỗi: You exceeded your current quota", at: "2026-12-04T00:00:00Z" };
  let failed = [{ id: "f1", cardId: "c1", code: "FMP1", name: "FMP1-lich", status: "FAILED", mode: "year", year: 2027, note: null, error: "AI sửa ảnh lỗi: moderation_blocked", kept: null, width: null, height: null, costUsd: null, createdAt: "2026-12-03T00:00:00Z", finishedAt: null, source: "/api/board-archive/images/i1?size=thumb", sourceFull: "/api/board-archive/images/i1", result: null, resultFull: null }];
  const posts: { path: string; body: unknown }[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/board-archive/**", async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname.replace("/api/board-archive", "");
    if (req.method() === "POST") posts.push({ path: p, body: req.postDataJSON() });
    if (p.startsWith("/images/")) return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    if (p === "/boards") return json(route, { configured: true, boards: [] });
    if (p === "/import") return json(route, { run: null, running: false });
    if (p === "/refresh/summary") return json(route, { configured: true, model: "m", defaultYear: 2027, paused, counts: { queued: 1, running: 0, pending: 0, kept: 0, rejected: 0, failed: failed.length }, cost: { totalUsd: 0, images: 0, perImageUsd: 0.06, measured: false } });
    if (p === "/refresh/resume") {
      paused = null;
      return json(route, { resumed: true });
    }
    if (p === "/refresh/retry-failed") {
      const n = failed.length;
      failed = [];
      return json(route, { queued: n, skipped: 0 }, 201);
    }
    if (p === "/refresh") {
      const state = new URL(req.url()).searchParams.get("state");
      const shown = state === "failed" ? failed : [];
      return json(route, { items: shown, total: shown.length, page: 1, pages: 1 });
    }
    return json(route, { message: "not mocked" }, 404);
  });

  await page.goto("/list-ideas?source=archive&view=refresh");
  await hideDevOverlay(page);
  const alert = page.getByRole("alert").filter({ hasText: "Hàng đợi AI tạm dừng" });
  await expect(alert).toContainText("exceeded your current quota");
  await alert.getByRole("button", { name: "Chạy tiếp" }).click();
  await expect(page.getByText("Đã cho hàng đợi chạy tiếp.")).toBeVisible();
  await expect(alert).toHaveCount(0);

  await page.getByRole("tab", { name: /Lỗi/ }).click();
  await expect(page.getByText("moderation_blocked")).toBeVisible();
  await page.getByRole("button", { name: "Làm lại tất cả 1 bản lỗi" }).click();
  await expect(page.getByText("Đã gửi làm lại 1 bản lỗi.")).toBeVisible();
  expect(posts.at(-1)).toEqual({ path: "/refresh/retry-failed", body: {} });
});

test("làm mới một mẫu: chọn ảnh của mẫu, ảnh đã có bản AI mặc định không chọn", async ({ page }) => {
  const card = { id: "c1", code: "FMP101", prefix: "FMP", name: "FMP101-D-GISELE", listName: "Lịch 2021", imageCount: 3, bytes: 3000, cover: "/api/board-archive/images/a1?size=thumb", active: true, refreshed: null };
  const img = (id: string, isCover = false) => ({ id, name: `${id}.png`, mimeType: "image/png", bytes: 1000, width: 1165, height: 758, isCover, url: `/api/board-archive/images/${id}`, thumbUrl: `/api/board-archive/images/${id}?size=thumb` });
  const done = { id: "r1", cardId: "c1", sourceId: "a2", code: "FMP101", name: card.name, status: "DONE", mode: "year", year: 2027, note: null, error: null, kept: true, width: 1, height: 1, costUsd: 0.07, createdAt: "2026-12-03T00:00:00Z", finishedAt: null, source: "", sourceFull: "", result: null, resultFull: null };
  const posts: { path: string; body: unknown }[] = [];
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/board-archive/**", async (route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname.replace("/api/board-archive", "");
    if (req.method() === "POST") posts.push({ path: p, body: req.postDataJSON() });
    if (p.startsWith("/images/")) return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    if (p === "/boards") return json(route, { configured: true, boards: [] });
    if (p === "/import") return json(route, { run: null, running: false });
    if (p === "/facets") return json(route, { prefixes: [], lists: [], boards: [], active: 1, refreshed: 1, totals: { cards: 1, images: 3, bytes: 3000 } });
    if (p === "/cards") return json(route, { cards: [card], total: 1, page: 1, pages: 1 });
    if (p === "/cards/c1") return json(route, { card: { ...card, boardName: "KHO", url: "https://trello.com/c/c1", labels: [], images: [img("a1", true), img("a2"), img("a3")], refreshes: [done] } });
    if (p === "/refresh/summary") return json(route, { configured: true, model: "m", defaultYear: 2027, paused: null, counts: { queued: 0, running: 0, pending: 0, kept: 1, rejected: 0, failed: 0 }, cost: { totalUsd: 0.07, images: 1, perImageUsd: 0.07, measured: true } });
    if (p === "/refresh" && req.method() === "POST") return json(route, { queued: 2, skipped: 0 }, 201);
    if (p === "/refresh") return json(route, { items: [], total: 0, page: 1, pages: 1 });
    return json(route, { message: "not mocked" }, 404);
  });

  await page.goto("/list-ideas?source=archive");
  await hideDevOverlay(page);
  await page.getByRole("checkbox", { name: "Chọn FMP101" }).check();
  await page.getByRole("button", { name: "Làm mới 1 mẫu bằng AI" }).click();
  const dlg = page.getByRole("dialog");
  const pick = dlg.getByRole("list", { name: "Ảnh của mẫu" });
  await expect(pick.getByRole("listitem")).toHaveCount(3);
  await expect(dlg.getByRole("checkbox", { name: "Ảnh 1 (ảnh bìa)" })).toBeChecked();
  await expect(dlg.getByRole("checkbox", { name: "Ảnh 2", exact: true })).not.toBeChecked();
  await expect(pick.getByText("Đã có bản AI")).toBeVisible();
  await expect(dlg.getByRole("checkbox", { name: "Ảnh 3", exact: true })).toBeChecked();
  await expect(dlg.getByTestId("rf-estimate")).toContainText("2 ảnh × 0,070 USD");
  await expect(dlg.getByText("Làm cả mẫu đã có bản AI")).toHaveCount(0);

  await dlg.getByRole("checkbox", { name: "Ảnh 2", exact: true }).check();
  await expect(dlg.getByText("tốn phí lần nữa")).toBeVisible();
  await dlg.getByRole("checkbox", { name: "Ảnh 2", exact: true }).uncheck();
  await dlg.getByRole("button", { name: "Chọn tất cả", exact: true }).click();
  await expect(dlg.getByRole("button", { name: "Làm mới 3 ảnh" })).toBeEnabled();
  await dlg.getByRole("button", { name: "Bỏ chọn tất cả" }).click();
  await expect(dlg.getByRole("button", { name: "Làm mới 0 ảnh" })).toBeDisabled();
  await dlg.getByRole("button", { name: "Chọn tất cả", exact: true }).click();
  await dlg.getByRole("checkbox", { name: "Ảnh 2", exact: true }).uncheck();
  await dlg.getByRole("button", { name: "Làm mới 2 ảnh" }).click();
  expect(posts.find((x) => x.path === "/refresh")!.body).toEqual({ ids: ["c1"], mode: "year", year: 2027, images: ["a1", "a3"] });
  await expect(page.getByText("Đã gửi 2 ảnh cho AI làm mới.")).toBeVisible();
});
