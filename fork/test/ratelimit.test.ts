import { describe, expect, it } from "vitest";
import { clientKey, RateLimit } from "../src/ratelimit.js";

describe("control rate limits", () => {
  it("keys on the client the first proxy saw, not the gateway", () => {
    expect(clientKey({ "x-forwarded-for": "203.0.113.7, 76.76.21.21" }, "127.0.0.1")).toBe("203.0.113.7");
    expect(clientKey({}, "127.0.0.1")).toBe("127.0.0.1");
    expect(clientKey({ "x-forwarded-for": " " }, "10.0.0.1")).toBe("10.0.0.1");
  });

  it("limits each client separately", () => {
    const rl = new RateLimit(2, 100);
    for (let i = 0; i < 2; i++) {
      expect(rl.check("a", 1_000)).toBeNull();
      rl.record("a", 1_000);
    }
    expect(rl.check("a", 1_000)).toBe("client");
    expect(rl.check("b", 1_000)).toBeNull();
  });

  it("only counts requests that were recorded, and forgets them after the window", () => {
    const rl = new RateLimit(1, 100, 60_000);
    expect(rl.check("a", 0)).toBeNull(); // checked but failed upstream: not recorded
    expect(rl.check("a", 0)).toBeNull();
    rl.record("a", 0);
    expect(rl.check("a", 30_000)).toBe("client");
    expect(rl.check("a", 60_001)).toBeNull();
  });

  it("caps everyone together as a backstop against spoofed keys", () => {
    const rl = new RateLimit(5, 3);
    for (const k of ["x", "y", "z"]) rl.record(k, 0);
    expect(rl.check("fresh", 1)).toBe("global");
  });
});
