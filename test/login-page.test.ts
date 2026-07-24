import { describe, it, expect, vi } from "vitest";
import { LoginPage } from "../src/scrape/login-page.js";

type Locator = {
  waitFor: ReturnType<typeof vi.fn>;
  fill: ReturnType<typeof vi.fn>;
  click: ReturnType<typeof vi.fn>;
  isVisible: ReturnType<typeof vi.fn>;
};

function makeLocator(visible: boolean): Locator {
  return {
    waitFor: vi.fn(async () => undefined),
    fill: vi.fn(async () => undefined),
    click: vi.fn(async () => undefined),
    isVisible: vi.fn(async () => visible),
  };
}

function makePage(opts: {
  microsoftVisible?: boolean;
  msUsernameVisible?: boolean;
  msPasswordVisible?: boolean;
  legacyPasswordVisible?: boolean;
}) {
  const microsoftButton = makeLocator(Boolean(opts.microsoftVisible));
  const msUsername = makeLocator(Boolean(opts.msUsernameVisible));
  const msPassword = makeLocator(Boolean(opts.msPasswordVisible));
  const legacyUsername = makeLocator(true);
  const legacyPassword = makeLocator(Boolean(opts.legacyPasswordVisible));
  const submitButton = makeLocator(true);
  const nextButton = makeLocator(true);
  const yesButton = makeLocator(false);
  const waitForLoadState = vi.fn(async () => undefined);

  const page = {
    locator: vi.fn((selector: string) => {
      if (selector.includes("loginfmt")) return msUsername;
      if (selector.includes("passwd")) return msPassword;
      if (selector.includes('name="password"')) return legacyPassword;
      if (selector.includes('type="password"')) return legacyPassword;
      if (selector.includes("email")) return legacyUsername;
      return legacyUsername;
    }),
    getByRole: vi.fn((role: string, options: { name: RegExp }) => {
      const pattern = options.name.source;
      if (role === "button" && pattern.includes("microsoft")) {
        return microsoftButton;
      }
      if (role === "button" && pattern.includes("next")) {
        return nextButton;
      }
      if (role === "button" && (pattern.includes("log ?in") || pattern.includes("sign ?in"))) {
        return submitButton;
      }
      if (role === "button" && pattern.includes("yes|stay signed in")) {
        return yesButton;
      }
      return {
        waitFor: vi.fn(async () => undefined),
        fill: vi.fn(async () => undefined),
        click: vi.fn(async () => undefined),
        isVisible: vi.fn(async () => false),
      };
    }),
    waitForLoadState,
  };

  return {
    page,
    locators: { microsoftButton, msUsername, msPassword, legacyUsername, legacyPassword, submitButton, nextButton, yesButton },
    waitForLoadState,
  };
}

describe("LoginPage", () => {
  it("uses the Entra/Microsoft flow when the sign-in button is present", async () => {
    const { page, locators, waitForLoadState } = makePage({
      microsoftVisible: true,
      msUsernameVisible: true,
      msPasswordVisible: true,
    });

    const login = new LoginPage(page as never);
    await login.login("alice@example.com", "secret");

    expect(locators.microsoftButton.click).toHaveBeenCalledOnce();
    expect(locators.msUsername.fill).toHaveBeenCalledWith("alice@example.com");
    expect(locators.msPassword.fill).toHaveBeenCalledWith("secret");
    expect(waitForLoadState).toHaveBeenCalled();
  });

  it("falls back to the legacy Apollo form when Microsoft sign-in is absent", async () => {
    const { page, locators } = makePage({ legacyPasswordVisible: false });

    const login = new LoginPage(page as never);
    await login.login("alice@example.com", "secret");

    expect(locators.microsoftButton.click).not.toHaveBeenCalled();
    expect(locators.legacyPassword.fill).toHaveBeenCalledWith("secret");
    expect(locators.submitButton.click).toHaveBeenCalledOnce();
  });
});