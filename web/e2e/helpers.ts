import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const ADMIN_STATE = "playwright/.auth/admin.json";
export const USER_STATE = "playwright/.auth/user.json";

export const accounts = {
  admin: {
    email: process.env.E2E_ADMIN_EMAIL ?? "admin@macor.local",
    password: process.env.E2E_ADMIN_PASSWORD ?? "Macor-dev-2026!",
  },
  user: {
    email: process.env.E2E_USER_EMAIL ?? "nv1@macor.local",
    password: process.env.E2E_USER_PASSWORD ?? "Nhanvien-2026!",
  },
};

/** Tạo template từ mẫu qua API, trả về id và mã. Mã có tiền tố E2E- để dọn dễ. */
export async function createTemplate(request: APIRequestContext, preset = "shirt", fixedCode?: string) {
  const code = fixedCode ?? `E2E-${Date.now().toString(36).toUpperCase()}`;
  if (fixedCode) {
    // Dọn bản cũ còn sót (lần chạy trước bị ngắt giữa chừng).
    const { templates } = await (await request.get("/api/templates?archived=1")).json();
    for (const t of templates as { id: string; code: string }[]) if (t.code === fixedCode) await deleteTemplate(request, t.id);
  }
  const { config } = await (await request.get(`/api/templates/presets/${preset}`)).json();
  const res = await request.post("/api/templates", { data: { name: "Áo thun E2E", code, kind: "Áo", config } });
  expect(res.status(), await res.text()).toBe(201);
  const { template } = await res.json();
  return { id: template.id as string, code };
}

export async function deleteTemplate(request: APIRequestContext, id: string) {
  await request.post(`/api/templates/${id}/archive`);
  await request.delete(`/api/templates/${id}`);
}

/** Ẩn nút công cụ của Next dev để ảnh chụp ổn định. */
export async function hideDevOverlay(page: Page) {
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
}

/** Trang không được cuộn ngang. */
export async function expectNoHorizontalOverflow(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll, `trang tràn ngang ${scroll - client}px`).toBeLessThanOrEqual(client + 1);
}

/**
 * Không phần tử nào có thanh cuộn ngoài ý muốn. Chrome headless ẩn thanh cuộn nên ảnh chụp
 * không thấy; ở đây đo trực tiếp: phần tử cho phép cuộn (auto/scroll) mà nội dung lớn hơn khung.
 * `allowX` là selector các vùng được phép cuộn (vd. bảng trên điện thoại, ô soạn JSON).
 */
export async function expectNoStrayScrollbars(page: Page, allowX: string[] = []) {
  const offenders = await page.evaluate((allow) => {
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      if (el.closest("nextjs-portal")) continue;
      const cs = getComputedStyle(el);
      const scrolls = (v: string) => v === "auto" || v === "scroll";
      const name = `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).join(".") : ""}`;
      if (scrolls(cs.overflowY) && el.scrollHeight > el.clientHeight + 1 && el.clientHeight < window.innerHeight * 0.8 && !allow.some((sel) => el.matches(sel)))
        out.push(`${name}: cuộn dọc ${el.scrollHeight - el.clientHeight}px`);
      if (scrolls(cs.overflowX) && el.scrollWidth > el.clientWidth + 1 && !allow.some((s) => el.matches(s)))
        out.push(`${name}: cuộn ngang ${el.scrollWidth - el.clientWidth}px`);
    }
    return out;
  }, allowX);
  expect(offenders, "có thanh cuộn thừa").toEqual([]);
}

/**
 * Bảng dùng chung: tiêu đề căn trái (trừ cột thao tác), chữ trong ô thẳng mép với tiêu đề.
 */
export async function expectAlignedTable(page: Page, selector = "table.data-table") {
  const problems = await page.locator(selector).first().evaluate((table) => {
    const out: string[] = [];
    const ths = Array.from(table.querySelectorAll("thead th"));
    const firstRow = table.querySelector("tbody tr");
    ths.forEach((th, i) => {
      const actions = th.classList.contains("col-actions");
      const align = getComputedStyle(th).textAlign;
      if (!actions && align !== "left" && align !== "start") out.push(`cột ${i + 1} tiêu đề căn ${align}`);
      const td = firstRow?.children[i] as HTMLElement | undefined;
      if (!td || actions) return;
      const thLeft = th.getBoundingClientRect().left + parseFloat(getComputedStyle(th).paddingLeft);
      const content = td.firstElementChild as HTMLElement | null;
      const tdLeft = content ? content.getBoundingClientRect().left : td.getBoundingClientRect().left + parseFloat(getComputedStyle(td).paddingLeft);
      if (Math.abs(thLeft - tdLeft) > 1) out.push(`cột ${i + 1} lệch tiêu đề ${Math.round(tdLeft - thLeft)}px`);
    });
    // Nút, ô chọn, chip phải nằm trọn trong vùng nội dung của ô (không bị cắt, không lấn ra đệm).
    table.querySelectorAll("tbody td").forEach((td) => {
      const box = td.getBoundingClientRect();
      const cs = getComputedStyle(td);
      const left = box.left + parseFloat(cs.paddingLeft) - 1;
      const right = box.right - parseFloat(cs.paddingRight) + 1;
      const col = Array.from(td.parentElement!.children).indexOf(td) + 1;
      td.querySelectorAll("button, select, input, .chip").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.left < left || r.right > right) out.push(`cột ${col}: "${(el.textContent || (el as HTMLSelectElement).value || "").trim()}" tràn khỏi ô`);
      });
      // Chữ đang chọn trong ô chọn phải hiện đủ: chữ + đệm hai bên + mũi tên của trình duyệt (~20px).
      td.querySelectorAll("select").forEach((sel) => {
        const cs = getComputedStyle(sel);
        const ctx = document.createElement("canvas").getContext("2d")!;
        ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const text = sel.options[sel.selectedIndex]?.text ?? "";
        const need = ctx.measureText(text).width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 20;
        if (need > sel.clientWidth) out.push(`cột ${col}: ô chọn "${text}" bị cắt chữ (cần ${Math.ceil(need)}px, có ${sel.clientWidth}px)`);
      });
      // Chữ dài bị cắt thì phải có dấu "…", không cắt cụt.
      td.querySelectorAll<HTMLElement>(".cell, .cell *").forEach((el) => {
        if (el.closest(".sr-only") || el.scrollWidth <= el.clientWidth || !el.clientWidth) return;
        const s = getComputedStyle(el);
        if (s.textOverflow !== "ellipsis") out.push(`cột ${col}: "${el.textContent?.trim()}" bị cắt cụt, thiếu "…"`);
      });
    });
    return out;
  });
  expect(problems, "bảng căn lề không thống nhất").toEqual([]);
}

/** Đợi trình sửa tính xong biến thể (chip "x / 2048 biến thể" có số). */
export async function waitForEditor(page: Page) {
  await expect(page.locator(".tpl-title .chip", { hasText: /\d+ \/ 2048 biến thể/ })).toBeVisible();
}

/** Không thẻ (.card, .panel) nào bị nội dung tràn ra ngoài (nút, ô nhập lấn khỏi khung). */
export async function expectCardsContainContent(page: Page) {
  const bad = await page.evaluate(() => {
    const out: string[] = [];
    for (const card of Array.from(document.querySelectorAll<HTMLElement>(".card, .panel"))) {
      const box = card.getBoundingClientRect();
      for (const el of Array.from(card.querySelectorAll<HTMLElement>("button, input, select, textarea, .chip"))) {
        if (el.closest(".table-scroll, .sr-only") || el.offsetParent === null) continue;
        // Nằm trong vùng cuộn ngang (bảng trên điện thoại): cuộn tới được, không tính là tràn.
        let scroller: HTMLElement | null = el.parentElement;
        while (scroller && scroller !== card.parentElement) {
          const ox = getComputedStyle(scroller).overflowX;
          if ((ox === "auto" || ox === "scroll") && scroller.scrollWidth > scroller.clientWidth) break;
          scroller = scroller.parentElement;
        }
        if (scroller && scroller !== card.parentElement) continue;
        const r = el.getBoundingClientRect();
        if (r.width && (r.right > box.right + 1 || r.left < box.left - 1)) out.push(`${(el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 40)} lấn ${Math.round(r.right - box.right)}px`);
      }
    }
    return out;
  });
  expect(bad, "nội dung tràn khỏi thẻ").toEqual([]);
}
