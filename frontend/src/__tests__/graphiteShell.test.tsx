import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LangProvider } from "../i18n";
import AppLayout from "../layouts/AppLayout";
import tokens from "../design-tokens.css?raw";

vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({
    user: { full_name: "Demo Operator" },
    activeOrg: { id: "demo", name: "Demo", role: "viewer" },
    organizations: [],
  }),
}));

function renderShell() {
  return renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><LangProvider>
    <MemoryRouter initialEntries={["/network"]}><AppLayout /></MemoryRouter>
  </LangProvider></QueryClientProvider>);
}

function luminance(color: string) {
  const linear = color.slice(1).match(/../g)!.map(channel => {
    const number = parseInt(channel, 16) / 255;
    return number <= .04045 ? number / 12.92 : ((number + .055) / 1.055) ** 2.4;
  });
  return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
}

afterEach(() => vi.unstubAllGlobals());

describe("Graphite application shell", () => {
  it("defaults to collapsed navigation and exposes labeled links and current route", () => {
    vi.stubGlobal("localStorage", { getItem: () => null });
    const markup = renderShell();
    expect(markup).toContain('aria-controls="desktop-navigation"');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('aria-label="Ağ Haritası" aria-current="page"');
    for (const path of ["/assets", "/network", "/risks", "/sensors", "/reports", "/settings"]) {
      expect(markup).toContain(`href="${path}"`);
    }
  });

  it("renders the opposite theme action and honors the saved sidebar preference", () => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => ({ "fg.theme": "light", "fg.sidebarCollapsed": "false" })[key] ?? null });
    const light = renderShell();
    expect(light).toContain('aria-label="Koyu temaya geç"');
    expect(light).toContain('aria-label="Kenar çubuğunu daralt"');
    vi.stubGlobal("localStorage", { getItem: () => "dark" });
    expect(renderShell()).toContain('aria-label="Açık temaya geç"');
  });

  it.each(["light", "dark"])("keeps normal text and accent controls legible in %s", theme => {
    const [light, dark] = tokens.split(":root.dark");
    const palette = theme === "light" ? light : dark;
    const token = (name: string) => palette.match(new RegExp(`--fg-${name}: (#[0-9a-f]{6});`, "i"))![1];
    for (const [fore, back] of [["text", "bg"], ["muted", "surface"], ["accent", "surface"], ["on-accent", "accent"]]) {
      const values = [luminance(token(fore)), luminance(token(back))].sort((a, b) => b - a);
      expect((values[0] + .05) / (values[1] + .05)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
