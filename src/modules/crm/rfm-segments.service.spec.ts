import { BadRequestException } from "@nestjs/common";
import { Repository } from "typeorm";
import { RfmSegmentsService } from "./rfm-segments.service";
import { RfmSegment } from "./entities/rfm-segment.entity";

/**
 * Only the rules that live in TypeScript are unit-tested here. The matching itself is a
 * single SQL statement against rfm_segments and is deliberately not mirrored in TS — a
 * second implementation to keep in sync is exactly what this redesign removed.
 */
function makeSegment(over: Partial<RfmSegment> = {}): RfmSegment {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    key: "loyal",
    label: "وفادار",
    color: "blue",
    priority: 40,
    minR: null,
    maxR: null,
    minF: null,
    maxF: null,
    minM: null,
    maxM: null,
    minSpent: null,
    minOrders: null,
    maxDaysSincePurchase: null,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...over,
  } as RfmSegment;
}

function makeService(rows: RfmSegment[] = []) {
  const saved: RfmSegment[] = [];
  const deleted: string[] = [];

  const repo = {
    find: jest.fn(async (options?: { order?: unknown; take?: number }) => {
      const sorted = [...rows].sort(
        (a, b) => a.priority - b.priority || a.key.localeCompare(b.key),
      );
      // The only descending use is nextPriority()'s "highest priority so far".
      const order = options?.order as { priority?: string } | undefined;
      const list = order?.priority === "DESC" ? [...sorted].reverse() : sorted;
      return options?.take ? list.slice(0, options.take) : list;
    }),
    findOne: jest.fn(async ({ where }: { where: Partial<RfmSegment> }) =>
      rows.find((r) =>
        Object.entries(where).every(
          ([k, v]) => r[k as keyof RfmSegment] === v,
        ),
      ),
    ),
    create: jest.fn((data: Partial<RfmSegment>) => makeSegment(data)),
    merge: jest.fn((target: RfmSegment, patch: Partial<RfmSegment>) =>
      Object.assign(target, patch),
    ),
    save: jest.fn(async (entity: RfmSegment | RfmSegment[]) => {
      saved.push(...(Array.isArray(entity) ? entity : [entity]));
      return entity;
    }),
    delete: jest.fn(async (id: string) => {
      deleted.push(id);
      return { affected: 1 };
    }),
  } as unknown as Repository<RfmSegment>;

  return {
    service: new RfmSegmentsService(repo),
    saved,
    deleted,
  };
}

describe("RfmSegmentsService", () => {
  describe("bound validation", () => {
    it.each([
      ["R", { minR: 4, maxR: 2 }],
      ["F", { minF: 5, maxF: 1 }],
      ["M", { minM: 3, maxM: 2 }],
    ])("rejects a reversed %s range", async (_dim, bounds) => {
      const { service } = makeService();
      await expect(
        service.create({ key: "x", label: "X", ...bounds }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("accepts an equal min and max as an exact-score rule", async () => {
      const { service } = makeService();
      await expect(
        service.create({ key: "r5", label: "تازه", minR: 5, maxR: 5 }),
      ).resolves.toMatchObject({ minR: 5, maxR: 5 });
    });

    it("accepts a rule with no bounds at all as a catch-all", async () => {
      const { service } = makeService();
      await expect(
        service.create({ key: "rest", label: "بقیه" }),
      ).resolves.toMatchObject({ key: "rest" });
    });
  });

  describe("key handling", () => {
    it("rejects a duplicate key", async () => {
      const { service } = makeService([makeSegment({ key: "loyal" })]);
      await expect(
        service.create({ key: "loyal", label: "دیگری" }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("assigns the next free priority when none is given", async () => {
      const { service } = makeService([makeSegment({ priority: 60 })]);
      await expect(
        service.create({ key: "extra", label: "اضافه" }),
      ).resolves.toMatchObject({ priority: 70 });
    });
  });

  describe("system segments", () => {
    const systemRow = makeSegment({
      id: "22222222-2222-4222-8222-222222222222",
      key: "prospect",
      systemRole: "no_purchase",
    });

    it("cannot be deleted", async () => {
      const { service, deleted } = makeService([systemRow]);
      await expect(service.remove(systemRow.id)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(deleted).toHaveLength(0);
    });

    it("cannot be re-keyed, because customers already store the old key", async () => {
      const { service } = makeService([systemRow]);
      await expect(
        service.update(systemRow.id, { key: "renamed" }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("can still be relabelled and recoloured", async () => {
      const { service } = makeService([systemRow]);
      await expect(
        service.update(systemRow.id, { label: "تازه‌وارد", color: "cyan" }),
      ).resolves.toMatchObject({ label: "تازه‌وارد", color: "cyan" });
    });
  });

  describe("reorder", () => {
    const a = makeSegment({ id: "aaaaaaaa-0000-4000-8000-000000000001", key: "a", priority: 10 });
    const b = makeSegment({ id: "bbbbbbbb-0000-4000-8000-000000000002", key: "b", priority: 20 });
    const c = makeSegment({ id: "cccccccc-0000-4000-8000-000000000003", key: "c", priority: 30 });

    it("rewrites priorities in gaps so a segment can later be slipped between two", async () => {
      const { service } = makeService([a, b, c]);
      await service.reorder({ ids: [c.id, a.id, b.id] });
      expect([c.priority, a.priority, b.priority]).toEqual([10, 20, 30]);
    });

    it("keeps segments the caller left out, placing them after the ordered ones", async () => {
      const { service } = makeService([a, b, c]);
      await service.reorder({ ids: [c.id] });
      expect(c.priority).toBe(10);
      expect(Math.min(a.priority, b.priority)).toBeGreaterThan(c.priority);
    });
  });
});
