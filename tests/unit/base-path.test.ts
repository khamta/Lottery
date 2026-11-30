import { describe, expect, test } from "bun:test";

import { BASE_PATH, withBasePath } from "@/config/base-path";

describe("withBasePath", () => {
  test("เติม BASE_PATH หน้า path ภายใน", () => {
    expect(BASE_PATH).toBe("/lty");
    expect(withBasePath("/")).toBe("/lty/");
    expect(withBasePath("/login")).toBe("/lty/login");
    expect(withBasePath("/api/avatar/u1?v=1")).toBe("/lty/api/avatar/u1?v=1");
  });

  test("ไม่เติมซ้ำถ้ามี BASE_PATH อยู่แล้ว", () => {
    expect(withBasePath("/lty")).toBe("/lty");
    expect(withBasePath("/lty/")).toBe("/lty/");
    expect(withBasePath("/lty/api/avatar/u1?v=1")).toBe("/lty/api/avatar/u1?v=1");
  });

  test("ไม่แตะ URL ภายนอกหรือ data URL", () => {
    expect(withBasePath("https://example.com/a.png")).toBe("https://example.com/a.png");
    expect(withBasePath("data:image/png;base64,abc")).toBe("data:image/png;base64,abc");
  });
});
