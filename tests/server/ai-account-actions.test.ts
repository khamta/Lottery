import { beforeEach, describe, expect, mock, test } from "bun:test";

/**
 * เทสต์ server action ของ module ai-accounts — เฉพาะผู้ดูแลระบบ และห้ามบันทึก apiKey ดิบลง audit log
 */
type Row = Record<string, unknown>;

const db = {
  accounts: new Map<string, Row>(),
  dealerResets: [] as Array<{ where: Row; data: Row }>,
  auditRows: [] as Row[],
  throwOnCreate: null as unknown,
  disabled: new Set<string>(),
};

const revalidated: string[] = [];
let currentUser: { id: string; role: "ADMIN" | "USER" } | null = { id: "admin-1", role: "ADMIN" };
let nextId = 1;

const tx = {
  aiAccount: {
    create: async ({ data }: { data: Row }) => {
      if (db.throwOnCreate) throw db.throwOnCreate;
      const account = {
        id: `acc-${nextId++}`,
        pausedUntil: null,
        lastError: null,
        ...data,
      };
      db.accounts.set(account.id as string, account);
      return account;
    },
    findUnique: async ({ where }: { where: { id: string } }) => db.accounts.get(where.id) ?? null,
    update: async ({ where, data }: { where: { id: string }; data: Row }) => {
      const updated = { ...db.accounts.get(where.id)!, ...data };
      db.accounts.set(where.id, updated);
      return updated;
    },
    delete: async ({ where }: { where: { id: string } }) => {
      const existing = db.accounts.get(where.id)!;
      db.accounts.delete(where.id);
      return existing;
    },
  },
  dealer: {
    updateMany: async (args: { where: Row; data: Row }) => {
      db.dealerResets.push(args);
      return { count: 1 };
    },
  },
  user: {
    findUnique: async ({ where }: { where: { id: string } }) =>
      currentUser && where.id === currentUser.id
        ? { role: currentUser.role, isActive: !db.disabled.has(where.id) }
        : null,
  },
  auditLog: {
    create: async ({ data }: { data: Row }) => {
      db.auditRows.push(data);
      return data;
    },
  },
};

mock.module("@/lib/prisma", () => ({
  prisma: {
    ...tx,
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(tx),
  },
}));

mock.module("@/lib/auth", () => ({
  requireUser: async () => {
    if (!currentUser) throw new Error("UNAUTHORIZED");
    return currentUser;
  },
  requireRole: async (roles: string[]) => {
    if (!currentUser) throw new Error("UNAUTHORIZED");
    if (!roles.includes(currentUser.role)) throw new Error("FORBIDDEN");
    return currentUser;
  },
}));

mock.module("next/headers", () => ({
  headers: async () => new Headers(),
}));

mock.module("next/cache", () => ({
  revalidatePath: (path: string) => {
    revalidated.push(path);
  },
}));

const { createAiAccount, updateAiAccount, toggleAiAccount, resetAiAccountStatus, deleteAiAccount } = await import(
  "@/app/(dashboard)/ai-accounts/actions"
);

const validClaude = {
  name: "Claude Account 1",
  provider: "CLAUDE" as const,
  apiKey: "sk-ant-api03-secret-key-9876",
  host: "",
  priority: 1,
  enabled: true,
};

beforeEach(() => {
  db.accounts.clear();
  db.dealerResets = [];
  db.auditRows = [];
  db.throwOnCreate = null;
  db.disabled.clear();
  revalidated.length = 0;
  currentUser = { id: "admin-1", role: "ADMIN" };
  nextId = 1;
});

describe("createAiAccount", () => {
  test("ผู้ดูแลระบบสร้างบัญชีได้ และ audit log ไม่เก็บ API key ดิบ", async () => {
    const result = await createAiAccount(validClaude);

    expect(result.ok).toBe(true);
    expect([...db.accounts.values()][0]).toMatchObject({
      name: "Claude Account 1",
      provider: "CLAUDE",
      apiKey: "sk-ant-api03-secret-key-9876",
      host: null,
      priority: 1,
    });
    expect(db.auditRows).toHaveLength(1);
    expect(db.auditRows[0]).toMatchObject({ action: "CREATE", entity: "AiAccount", userId: "admin-1" });
    const serialized = JSON.stringify(db.auditRows[0]!.changes);
    expect(serialized).not.toContain("secret-key");
    expect(serialized).toContain("sk-ant-…9876");
  });

  test("ผู้ใช้ทั่วไป (USER) สร้างไม่ได้ → FORBIDDEN", async () => {
    currentUser = { id: "user-1", role: "USER" };
    const result = await createAiAccount(validClaude);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("FORBIDDEN");
    expect(db.accounts.size).toBe(0);
  });

  test("apiKey ว่าง / host ผิดรูปแบบ → VALIDATION", async () => {
    expect((await createAiAccount({ ...validClaude, apiKey: "   " })).ok).toBe(false);
    expect((await createAiAccount({ ...validClaude, provider: "OLLAMA", host: "not-a-url" })).ok).toBe(false);
    expect(db.accounts.size).toBe(0);
  });
});

describe("updateAiAccount / toggleAiAccount / resetAiAccountStatus / deleteAiAccount", () => {
  test("แก้ไขโดยเว้น apiKey ว่าง → คง key เดิมไว้ · เปลี่ยน key ใหม่ → ล้างสถานะพัก", async () => {
    const created = await createAiAccount(validClaude);
    const id = created.ok ? created.data.id : "";
    db.accounts.get(id)!.pausedUntil = new Date("2026-12-30T18:00:00Z");
    db.accounts.get(id)!.lastError = "credit balance is too low";
    db.auditRows = [];

    const kept = await updateAiAccount({ ...validClaude, id, name: "Claude หลัก", apiKey: "" });
    expect(kept.ok).toBe(true);
    expect(db.accounts.get(id)!.apiKey).toBe(validClaude.apiKey);
    expect(db.accounts.get(id)!.pausedUntil).not.toBeNull();

    const rotated = await updateAiAccount({ ...validClaude, id, name: "Claude หลัก", apiKey: "sk-ant-new-key-1111" });
    expect(rotated.ok).toBe(true);
    expect(db.accounts.get(id)!.apiKey).toBe("sk-ant-new-key-1111");
    expect(db.accounts.get(id)!.pausedUntil).toBeNull();
    expect(db.accounts.get(id)!.lastError).toBeNull();
  });

  test("เปลี่ยนผู้ให้บริการของบัญชี → ล้างการผูกออกจากแม่หวยที่ใช้บัญชีนี้", async () => {
    const created = await createAiAccount(validClaude);
    const id = created.ok ? created.data.id : "";

    const res = await updateAiAccount({
      ...validClaude,
      id,
      provider: "OLLAMA",
      host: "https://ollama.com",
      apiKey: "",
    });
    expect(res.ok).toBe(true);
    expect(db.dealerResets).toHaveLength(2);
    expect(db.dealerResets[0]).toEqual({ where: { ocrAccountId: id }, data: { ocrAccountId: null } });
    expect(db.dealerResets[1]).toEqual({ where: { ocrStrongAccountId: id }, data: { ocrStrongAccountId: null } });
  });

  test("toggleAiAccount และ resetAiAccountStatus ทำงานและบันทึก audit log", async () => {
    const created = await createAiAccount(validClaude);
    const id = created.ok ? created.data.id : "";
    db.accounts.get(id)!.pausedUntil = new Date("2026-12-30T18:00:00Z");
    db.accounts.get(id)!.lastError = "402 payment required";
    db.auditRows = [];

    expect((await toggleAiAccount({ id, enabled: false })).ok).toBe(true);
    expect(db.accounts.get(id)!.enabled).toBe(false);

    expect((await resetAiAccountStatus({ id })).ok).toBe(true);
    expect(db.accounts.get(id)!.pausedUntil).toBeNull();
    expect(db.accounts.get(id)!.lastError).toBeNull();
    expect(db.auditRows).toHaveLength(2);
  });

  test("deleteAiAccount ลบและบันทึก audit log แบบปิดบัง key", async () => {
    const created = await createAiAccount(validClaude);
    const id = created.ok ? created.data.id : "";
    db.auditRows = [];

    const res = await deleteAiAccount({ id });
    expect(res.ok).toBe(true);
    expect(db.accounts.has(id)).toBe(false);
    expect(db.auditRows[0]).toMatchObject({ action: "DELETE", entity: "AiAccount", entityId: id });
    expect(JSON.stringify(db.auditRows[0]!.changes)).not.toContain("secret-key");
  });
});
