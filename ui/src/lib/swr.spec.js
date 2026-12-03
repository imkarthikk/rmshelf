import { describe, it, expect, beforeEach, vi } from "vitest";

const mem = new Map();
vi.stubGlobal("localStorage", {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
  key: (i) => [...mem.keys()][i],
  get length() { return mem.size; },
});

beforeEach(() => {
  vi.resetModules();
  mem.clear();
  localStorage.setItem("currentUser", JSON.stringify({ UserID: "me" }));
});

describe("swr", () => {
  it("dedupes, persists per user, serves fresh copies, clears", async () => {
    const fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ n: 1 }) }));
    vi.stubGlobal("fetch", fetch);
    const swr = await import("./swr.js");
    await Promise.all([swr.revalidate("stats"), swr.revalidate("stats")]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem("rmshelf:swr:me:stats"))).toEqual({ n: 1 });
    await swr.prefetch("stats"); // fresh: no second request
    expect(fetch).toHaveBeenCalledTimes(1);
    swr.clear();
    expect(localStorage.getItem("rmshelf:swr:me:stats")).toBeNull();
    expect(swr.peek("stats")).toBeUndefined();
  });
});
