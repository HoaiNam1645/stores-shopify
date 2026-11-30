import { expect, test as setup } from "@playwright/test";
import { accounts, ADMIN_STATE, USER_STATE } from "./helpers";

for (const [role, file] of [
  ["admin", ADMIN_STATE],
  ["user", USER_STATE],
] as const) {
  setup(`đăng nhập ${role}`, async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(accounts[role].email);
    await page.getByLabel("Mật khẩu").fill(accounts[role].password);
    await page.getByRole("button", { name: "Đăng nhập" }).click();
    await expect(page).toHaveURL(/\/stores/);
    await page.context().storageState({ path: file });
  });
}
