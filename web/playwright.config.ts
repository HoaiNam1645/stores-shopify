import { defineConfig, devices } from "@playwright/test";

/**
 * Test giao diện. Cần API (localhost:4000) đang chạy; web tự khởi động nếu chưa chạy.
 * Tài khoản test lấy từ biến môi trường E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD / E2E_USER_EMAIL / E2E_USER_PASSWORD.
 *
 *   npx playwright test                 chạy toàn bộ
 *   npx playwright test --update-snapshots   chụp lại ảnh mốc sau khi đổi giao diện có chủ đích
 *   npx playwright show-report          xem báo cáo HTML
 */
const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  timeout: 60_000,
  expect: {
    // Máy chủ Next chế độ dev biên dịch JS theo yêu cầu: đã đo có lần 4,7 s từ lúc có HTML tới lúc
    // trang gọi API (API tự trả trong ~30 ms). 10 s tránh báo lỗi giả; bản production không có độ trễ này.
    timeout: 10_000,
    toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: "disabled", caret: "hide" },
  },
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    locale: "vi-VN",
    timezoneId: "Asia/Ho_Chi_Minh",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "desktop",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
      dependencies: ["setup"],
    },
  ],
  webServer: {
    // Cổng theo E2E_BASE_URL (máy có app khác chiếm 3000 thì chạy E2E_BASE_URL=http://localhost:3001).
    command: `npx next dev -p ${new URL(BASE_URL).port || 3000}`,
    url: `${BASE_URL}/login`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
