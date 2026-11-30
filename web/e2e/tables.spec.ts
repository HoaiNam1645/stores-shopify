import { expect, test } from "@playwright/test";
import {
  ADMIN_STATE,
  expectAlignedTable,
  expectNoHorizontalOverflow,
  expectNoStrayScrollbars,
  hideDevOverlay,
  USER_STATE,
} from "./helpers";

/** Mọi danh sách dùng chung một bảng: cùng căn lề, cùng đệm, cùng chiều cao dòng. */
const PAGES = [
  { name: "Template", path: "/templates", state: ADMIN_STATE },
  { name: "Store (Admin)", path: "/stores", state: ADMIN_STATE },
  { name: "Store (User)", path: "/stores", state: USER_STATE },
  { name: "Tài khoản", path: "/settings/users", state: ADMIN_STATE },
  // Cần ít nhất một lượt đăng trong hệ thống (dữ liệu dev có sẵn sản phẩm [TEST Macor]).
  { name: "Lịch sử đăng", path: "/history", state: ADMIN_STATE },
];

for (const p of PAGES) {
  test.describe(`Bảng ${p.name}`, () => {
    test.use({ storageState: p.state });

    for (const width of [1280, 1440, 1920]) {
      test(`${width}px: căn lề thống nhất, không thanh cuộn thừa`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(p.path);
        await hideDevOverlay(page);
        const table = page.locator("table.data-table");
        await expect(table).toBeVisible();
        await expect(table.locator("tbody tr").first()).toBeVisible();

        await expectAlignedTable(page);
        await expectNoHorizontalOverflow(page);
        await expectNoStrayScrollbars(page);

        // Bảng lấp đầy khung, các cột phụ không bị bóp dưới độ rộng đặt sẵn.
        const { tableW, cardW } = await table.evaluate((t) => ({
          tableW: t.getBoundingClientRect().width,
          cardW: t.parentElement!.clientWidth,
        }));
        expect(Math.abs(tableW - cardW), "bảng không lấp đầy thẻ").toBeLessThanOrEqual(1);

        // Đệm trái/phải mọi ô bằng nhau.
        const pads = await table.locator("th, td").evaluateAll((cells) =>
          cells.map((c) => `${getComputedStyle(c).paddingLeft}/${getComputedStyle(c).paddingRight}`),
        );
        expect(new Set(pads).size, `đệm ô không đều: ${[...new Set(pads)].join(", ")}`).toBe(1);

        // Trong một dòng, mọi ô cùng chiều cao.
        for (const row of await table.locator("tbody tr").all()) {
          const hs = await row.locator("td").evaluateAll((tds) => tds.map((td) => Math.round(td.getBoundingClientRect().height)));
          expect(new Set(hs).size).toBe(1);
        }
      });
    }

    test("điện thoại 390px: bảng cuộn trong thẻ, trang không tràn", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(p.path);
      await expect(page.locator("table.data-table")).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expectNoStrayScrollbars(page, [".card.flush"]);
    });
  });
}
