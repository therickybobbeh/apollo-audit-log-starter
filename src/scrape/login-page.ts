import type { Page } from "playwright";

/**
 * Page Object for the Apollo login form.
 *
 * NOTE: the selectors below are best-guess placeholders. Apollo's real login
 * markup must be confirmed with `pnpm exec playwright codegen <APOLLO_BASE_URL>`
 * and the `TODO(selector)` lines updated before this runs against production.
 */
export class LoginPage {
  constructor(private readonly page: Page) {}

  async goto(baseUrl: string): Promise<void> {
    await this.page.goto(new URL("/login", baseUrl).toString(), {
      waitUntil: "domcontentloaded",
    });
  }

  /**
   * Fill username + password and submit. Resolves once we've navigated away
   * from the login form (a proxy for "logged in"). Throws if the form is
   * still visible after submit (bad creds / MFA challenge / changed markup).
   */
  async login(username: string, password: string): Promise<void> {
    // TODO(selector): confirm against the real Apollo login DOM.
    const usernameInput = this.page.locator(
      'input[name="email"], input[type="email"]',
    );
    const passwordInput = this.page.locator(
      'input[name="password"], input[type="password"]',
    );
    const submitButton = this.page.getByRole("button", {
      name: /log ?in|sign ?in|continue/i,
    });

    await usernameInput.waitFor({ state: "visible", timeout: 30_000 });
    await usernameInput.fill(username);
    await passwordInput.fill(password);
    await Promise.all([
      this.page.waitForLoadState("networkidle"),
      submitButton.click(),
    ]);

    // If the password field is still on screen, login did not succeed.
    if (await passwordInput.isVisible().catch(() => false)) {
      throw new Error(
        "Login appears to have failed — password field still visible after " +
          "submit. Check credentials, or an MFA/SSO challenge may be blocking " +
          "headless login (see storageState reuse in browser.ts).",
      );
    }
  }
}
