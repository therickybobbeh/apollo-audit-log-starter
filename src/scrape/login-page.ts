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
   * Best-guess login flow for Apollo behind Entra/Microsoft SSO.
   *
   * We first try a Microsoft/Entra sign-in button or redirect path. If the
   * page is still the legacy email/password form, we fall back to that flow so
   * local fixtures and older tenants can still be exercised.
   */
  async login(username: string, password: string): Promise<void> {
    const microsoftButton = this.page.getByRole("button", {
      name: /microsoft|entra|single sign ?on|sign in with microsoft/i,
    });
    const usernameInput = this.page.locator(
      'input[name="loginfmt"], input[name="email"], input[type="email"]',
    );
    const legacyPasswordInput = this.page.locator(
      'input[name="password"], input[type="password"]',
    );

    if (await this.tryMicrosoftLogin(microsoftButton, username, password)) {
      return;
    }

    await this.loginWithForm(
      usernameInput,
      legacyPasswordInput,
      username,
      password,
    );
  }

  private async tryMicrosoftLogin(
    microsoftButton: ReturnType<Page["getByRole"]>,
    username: string,
    password: string,
  ): Promise<boolean> {
    const buttonVisible = await microsoftButton.isVisible().catch(() => false);
    if (!buttonVisible) {
      return false;
    }

    await Promise.all([
      this.page.waitForLoadState("domcontentloaded"),
      microsoftButton.click(),
    ]);

    const msUsername = this.page.locator(
      'input[name="loginfmt"], input[type="email"]',
    );
    const msPassword = this.page.locator(
      'input[name="passwd"], input[type="password"]',
    );
    const nextButton = this.page.getByRole("button", {
      name: /next|sign in|continue/i,
    });
    const yesButton = this.page.getByRole("button", {
      name: /yes|stay signed in/i,
    });

    if (!(await msUsername.isVisible().catch(() => false))) {
      return false;
    }

    await msUsername.fill(username);
    await Promise.all([
      this.page.waitForLoadState("domcontentloaded"),
      nextButton.click(),
    ]);

    if (await msPassword.isVisible().catch(() => false)) {
      await msPassword.fill(password);
      await Promise.all([
        this.page.waitForLoadState("networkidle"),
        nextButton.click(),
      ]);
    }

    if (await yesButton.isVisible().catch(() => false)) {
      await Promise.all([
        this.page.waitForLoadState("networkidle"),
        yesButton.click(),
      ]);
    }

    return true;
  }

  private async loginWithForm(
    usernameInput: ReturnType<Page["locator"]>,
    passwordInput: ReturnType<Page["locator"]>,
    username: string,
    password: string,
  ): Promise<void> {
    // TODO(selector): confirm against the real Apollo login DOM.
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

    if (await passwordInput.isVisible().catch(() => false)) {
      throw new Error(
        "Login appears to have failed — password field still visible after " +
          "submit. Check credentials, or an MFA/SSO challenge may be blocking " +
          "headless login (see storageState reuse in browser.ts).",
      );
    }
  }
}
