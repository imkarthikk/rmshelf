import { describe, it, expect, beforeEach, vi } from "vitest";

// Newer Node ships a localStorage global that shadows the DOM one and is undefined without a file: stub it.
const mem = new Map();
vi.stubGlobal("localStorage", {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  clear: () => mem.clear(),
});

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  document.documentElement.className = "";
  document.head.innerHTML = '<meta name="theme-color" content="#ffffff">';
});

describe("theme", () => {
  it("defaults to system and reads a saved choice", async () => {
    let m = await import("./theme");
    expect(m.resolveTheme("light")).toBe("light");
    localStorage.setItem("theme", "dark");
    vi.resetModules();
    m = await import("./theme");
    expect(m.resolveTheme()).toBe("dark");
  });

  it("persists the choice, toggles .dark and the theme-color meta", async () => {
    const { setTheme } = await import("./theme");
    setTheme("dark");
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.querySelector('meta[name="theme-color"]').content).toBe("#0f0f0f");
    setTheme("light");
    expect(localStorage.getItem("theme")).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("ignores unknown values", async () => {
    const { setTheme } = await import("./theme");
    setTheme("tui");
    expect(localStorage.getItem("theme")).toBe(null);
  });
});
