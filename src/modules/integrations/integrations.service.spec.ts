import { BadRequestException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { IntegrationsService } from "./integrations.service";
import { IntegrationsCrypto, maskSecret } from "./integrations-crypto";
import { Integration } from "./entities/integration.entity";

const ENV: Record<string, unknown> = {
  "app.integrationsEncKey": "test-key",
  "app.smsApiKey": "ENVKEY0000000000000000000000000000001234",
  "app.smsSender": "1000",
  "app.smsTemplate": "",
  "zarinpal.merchantId": "00000000-0000-0000-0000-000000000000",
  "zarinpal.mode": "sandbox",
};

const PANEL_KEY = "PANELKEY000000000000000000000000000000abcd";

function file(name: string, content = "") {
  return {
    originalname: name,
    size: Buffer.byteLength(content),
    buffer: Buffer.from(content),
  } as Express.Multer.File;
}

/** The service over in-memory stand-ins for the table, Redis and the storefront hook. */
function setup(env: Record<string, unknown> = ENV) {
  const rows = new Map<string, Integration>();
  const cache = new Map<string, unknown>();
  const repo = {
    find: async () => [...rows.values()],
    upsert: async (row: Integration) => {
      rows.set(row.key, { ...row });
    },
  };
  const cacheManager = {
    get: async (key: string) => cache.get(key),
    set: async (key: string, value: unknown) => void cache.set(key, value),
    del: async (key: string) => void cache.delete(key),
  };
  const config = { get: (path: string) => env[path] } as ConfigService;
  const service = new IntegrationsService(
    repo as never,
    cacheManager as never,
    { revalidate: async () => true } as never,
    { record: () => undefined } as never,
    config,
  );
  return { service, rows, cache };
}

describe("IntegrationsCrypto", () => {
  it("round-trips and rejects a tampered or foreign value", () => {
    const crypto = new IntegrationsCrypto("k");
    const stored = crypto.encrypt("secret-value");
    expect(stored).not.toContain("secret-value");
    expect(crypto.decrypt(stored)).toBe("secret-value");
    expect(new IntegrationsCrypto("other").decrypt(stored)).toBeNull();
    expect(crypto.decrypt(stored.slice(0, -4) + "AAAA")).toBeNull();
    expect(maskSecret("abcdef1234")).toBe("••••1234");
  });
});

describe("IntegrationsService", () => {
  it("falls back to .env while a field is empty in the panel", async () => {
    const { service } = setup();
    const { values, sources } = await service.resolve("kavenegar");
    expect(values.apiKey).toBe(ENV["app.smsApiKey"]);
    expect(sources.apiKey).toBe("env");
    expect(values.sender).toBe("1000");
    expect(sources.otpTemplate).toBe("none");
  });

  it("uses the panel value once saved, encrypted at rest", async () => {
    const { service, rows } = setup();
    await service.update("kavenegar", { config: { apiKey: PANEL_KEY } });

    expect(JSON.stringify(rows.get("kavenegar"))).not.toContain(PANEL_KEY);
    const { values, sources } = await service.resolve("kavenegar");
    expect(values.apiKey).toBe(PANEL_KEY);
    expect(sources.apiKey).toBe("panel");
  });

  it("keeps a saved secret on an empty input and returns to .env when cleared", async () => {
    const { service } = setup();
    await service.update("kavenegar", { config: { apiKey: PANEL_KEY } });
    await service.update("kavenegar", { config: { apiKey: "", sender: "2000" } });
    expect((await service.resolve("kavenegar")).values.apiKey).toBe(PANEL_KEY);

    await service.update("kavenegar", { clear: ["apiKey"] });
    const { values, sources } = await service.resolve("kavenegar");
    expect(values.apiKey).toBe(ENV["app.smsApiKey"]);
    expect(sources.apiKey).toBe("env");
    expect(values.sender).toBe("2000");
  });

  it("never sends a secret to the panel, only a masked hint", async () => {
    const { service } = setup();
    await service.update("kavenegar", { config: { apiKey: PANEL_KEY } });
    const { state } = await service.getForAdmin("kavenegar");
    expect(state.config.apiKey).toBe("");
    expect(state.fields.apiKey).toEqual({ source: "panel", hint: "••••abcd" });
    expect(state.fields.sender).toEqual({ source: "env", hint: "1000" });
  });

  it("rebuilds a cache written before an integration was registered", async () => {
    const { service, cache } = setup();
    const { snapppay: _dropped, ...stale } = await service.getAll();
    cache.set("integrations:v2", stale);

    const { state } = await service.getForAdmin("snapppay");
    expect(state.enabled).toBe(false);
    expect((await service.getAll()).snapppay).toBeDefined();
  });

  it("refuses to store a secret without an encryption key", async () => {
    const { service } = setup({ ...ENV, "app.integrationsEncKey": "" });
    await expect(
      service.update("kavenegar", { config: { apiKey: PANEL_KEY } }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("validates select options and reports the .env mode", async () => {
    const { service } = setup();
    await expect(
      service.update("zarinpal", { config: { mode: "live" } }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect((await service.resolve("zarinpal")).sources.mode).toBe("env");
    await service.update("zarinpal", { config: { mode: "production" } });
    const { values, sources } = await service.resolve("zarinpal");
    expect(values.mode).toBe("production");
    expect(sources.mode).toBe("panel");
  });

  it("serves the default Enamad file and stores uploaded ones", async () => {
    const { service } = setup();
    expect(await service.getVerificationFiles()).toEqual([
      { name: "12197052.txt", content: "" },
    ]);

    await service.uploadFile("zarinpal", "verificationFile", file("zp-123.txt", "ok"));
    expect(await service.getVerificationFiles()).toContainEqual({
      name: "zp-123.txt",
      content: "ok",
    });

    await service.update("zarinpal", { clear: ["verificationFile"] });
    expect(await service.getVerificationFiles()).toHaveLength(1);
  });

  it("rejects unsafe, reserved, oversized and clashing file names", async () => {
    const { service } = setup();
    const upload = (name: string, content = "") =>
      service.uploadFile("zarinpal", "verificationFile", file(name, content));

    await expect(upload("../etc.txt")).rejects.toBeInstanceOf(BadRequestException);
    await expect(upload("page.php")).rejects.toBeInstanceOf(BadRequestException);
    await expect(upload("robots.txt")).rejects.toBeInstanceOf(BadRequestException);
    await expect(upload("big.txt", "x".repeat(70 * 1024))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    // Already taken by the Enamad file.
    await expect(upload("12197052.txt")).rejects.toBeInstanceOf(BadRequestException);
  });

  it("keeps SMS and payment out of the public payload", async () => {
    const { service } = setup();
    const pub = await service.getPublic();
    expect(pub.kavenegar).toBeUndefined();
    expect(pub.zarinpal).toBeUndefined();
    expect(pub.enamad).toEqual({
      sealId: "763208",
      sealCode: "svacqJiRKhSvA4OU3rLHrTFmw0Hd0xel",
    });
    expect(pub.torobpay).toBeUndefined();
  });

  it("refuses to switch Torob Pay on without its credentials", async () => {
    const { service } = setup();
    await expect(service.update("torobpay", { enabled: true })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it("lists Torob Pay publicly, without any field, once it is on", async () => {
    const { service } = setup();
    await service.update("torobpay", {
      enabled: true,
      config: { clientId: "cid", clientSecret: "sec", username: "u", password: "p" },
    });
    expect((await service.getPublic()).torobpay).toEqual({});
  });

  it("counts credentials from .env as present", async () => {
    const { service } = setup({
      ...ENV,
      "torobpay.clientId": "cid",
      "torobpay.clientSecret": "sec",
      "torobpay.username": "u",
      "torobpay.password": "p",
    });
    await service.update("torobpay", { enabled: true });
    expect((await service.getPublic()).torobpay).toEqual({});
  });

  describe("SMS provider and Melipayamak input", () => {
    it("accepts only the enum's providers (or empty = .env)", async () => {
      const { service } = setup();
      await service.update("sms", { config: { provider: "melipayamak" } });
      expect((await service.resolve("sms")).values.provider).toBe("melipayamak");
      for (const provider of ["twilio", "Melipayamak", " kavenegar", 1, true]) {
        await expect(
          service.update("sms", { config: { provider } as never }),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      await service.update("sms", { config: { provider: "" } });
      expect((await service.resolve("sms")).sources.provider).toBe("none");
    });

    it("rejects fields that the provider does not have", async () => {
      const { service } = setup();
      await expect(
        service.update("melipayamak", { config: { apiKey: "x" } as never }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("stores a valid pattern list", async () => {
      const { service } = setup();
      await service.update("melipayamak", {
        config: { patterns: "purchase_paid=123\n\nshipped = 456\r\nwallet_withdrawal_paid=7" },
      });
      expect((await service.resolve("melipayamak")).values.patterns).toContain("shipped = 456");
    });

    it.each([
      ["an unknown template name", "purchase_paid=1\nhacked=2"],
      ["a non-numeric code", "shipped=12a"],
      ["a zero code", "shipped=0"],
      ["a too-long code", "shipped=1234567890123"],
      ["markup", "shipped=1<script>"],
      ["a duplicate template", "shipped=1\nshipped=2"],
      ["a line without a code", "shipped="],
    ])("rejects a pattern list with %s", async (_why, patterns) => {
      const { service } = setup();
      await expect(
        service.update("melipayamak", { config: { patterns } }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it.each([
      ["username", "ab"],
      ["username", "user name"],
      ["password", "pass word"],
      ["password", "رمز۱۲۳۴"],
      ["sender", "50004abc"],
      ["otpBodyId", "-5"],
    ])("rejects an invalid %s (%s)", async (field, value) => {
      const { service } = setup();
      await expect(
        service.update("melipayamak", { config: { [field]: value } }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
