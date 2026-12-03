import { describe, it, expect, vi, beforeEach } from "vitest";
import { toast, getToast } from "./toast";

beforeEach(() => { vi.useFakeTimers(); toast.dismiss(); vi.runAllTimers(); });

describe("toast", () => {
  it("shows the newest toast only and auto-dismisses", () => {
    toast.success("One.");
    toast.error("Two.");
    expect(getToast()).toMatchObject({ type: "error", message: "Two." });
    vi.advanceTimersByTime(6000 + 200);
    expect(getToast()).toBe(null);
  });

  it("keeps react-toastify's promise shape", async () => {
    vi.useRealTimers();
    const p = toast.promise(Promise.resolve(true), {
      pending: "Uploading…",
      success: { render: ({ data }) => (data ? "Uploaded." : "Stopped.") },
      error: "Failed.",
    });
    expect(getToast()).toMatchObject({ type: "loading", message: "Uploading…" });
    await p;
    await Promise.resolve();
    expect(getToast()).toMatchObject({ type: "success", message: "Uploaded." });
  });

  it("renders the error from a rejected promise", async () => {
    vi.useRealTimers();
    const p = toast.promise(Promise.reject(new Error("disk full")), { pending: "Saving…", error: { render: ({ data }) => `Failed. ${data.message}` } });
    await p.catch(() => {});
    await Promise.resolve();
    expect(getToast()).toMatchObject({ type: "error", message: "Failed. disk full" });
  });
});
