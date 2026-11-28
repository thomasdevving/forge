import { describe, expect, it } from "vitest";
import { route } from "../src/gateway-route.js";

describe("gateway routing", () => {
  it("forwards known service prefixes with the prefix stripped", () => {
    expect(route("/indexer/markets")).toEqual({ port: 8787, path: "/markets" });
    expect(route("/tx/build/open?x=1")).toEqual({ port: 8788, path: "/build/open?x=1" });
    expect(route("/rpc")).toEqual({ port: 8890, path: "/" });
    expect(route("/nope/x")).toBeNull();
  });

  it("forwards the Architect routes the Studio uses", () => {
    const id = "0b9f7c4e-2d1a-4c3b-9e8f-1a2b3c4d5e6f";
    for (const p of ["/health", "/sessions", `/sessions/${id}/messages`, `/sessions/${id}/constructions/c_1a2b3c4d`, `/sessions/${id}/prepared/c_1a2b3c4d`]) {
      expect(route(`/agent${p}`)).toEqual({ port: 8792, path: p });
    }
  });

  it("never exposes the paid hedge endpoint, however the path is spelled", () => {
    for (const p of ["/hedge", "/hedge/", "/hedge?x=1", "/%68edge", "/%2568edge", "/./hedge", "/x/../hedge", "//hedge", "/HEDGE", "/sessions/../hedge", "/sessions/%2e%2e/hedge"]) {
      expect(route(`/agent${p}`), p).toBeNull();
    }
  });
});
