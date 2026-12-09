import { ConfigService } from "@nestjs/config";
import { SnappPayService, toSnappPayMobile } from "./snapppay.service";
import { InstallmentGatewayError } from "./installment-gateway.client";

const BASE = "https://sandbox.snapppay.example";

const CREDS = {
  clientId: "cid",
  clientSecret: "csecret",
  username: "user",
  password: "pass",
  baseUrl: BASE,
};

type Call = { url: string; init: RequestInit };

/** The service over a scripted `fetch`, an in-memory cache and a fixed panel state. */
function setup(opts: { enabled?: boolean; values?: Partial<typeof CREDS> } = {}) {
  const calls: Call[] = [];
  const replies: Array<{ status: number; body: unknown }> = [];
  const cache = new Map<string, unknown>();
  const fetchMock = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const reply = url.endsWith("/oauth/token")
      ? { status: 200, body: { access_token: `jwt-${calls.length}` } }
      : (replies.shift() ?? { status: 500, body: {} });
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      json: async () => reply.body,
    } as Response;
  });
  global.fetch = fetchMock as unknown as typeof fetch;

  const service = new SnappPayService(
    { get: () => undefined } as unknown as ConfigService,
    {
      resolve: async () => ({
        enabled: opts.enabled ?? true,
        values: { ...CREDS, ...opts.values },
        sources: {},
      }),
    } as never,
    {
      get: async (k: string) => cache.get(k),
      set: async (k: string, v: unknown) => void cache.set(k, v),
      del: async (k: string) => void cache.delete(k),
    } as never,
  );
  const reply = (status: number, body: unknown) => replies.push({ status, body });
  const apiCalls = () => calls.filter((c) => !c.url.endsWith("/oauth/token"));
  const tokenCalls = () => calls.filter((c) => c.url.endsWith("/oauth/token"));
  return { service, reply, calls, apiCalls, tokenCalls };
}

const REQUEST = {
  amount: 150_000,
  discountAmount: 10_000,
  transactionId: "tx-1",
  returnUrl: "https://api.example.com/api/v1/payments/snapppay/callback",
  mobile: "09120000000",
  cart: {
    id: "order-1",
    totalAmount: 150_000,
    items: [{ id: "p1", name: "غذای سگ", count: 2, amount: 75_000, category: "غذا" }],
  },
};

describe("SnappPayService", () => {
  it("is off by default: unavailable while switched off, missing a credential or an address", async () => {
    expect(await setup({ enabled: false }).service.isAvailable()).toBe(false);
    expect(await setup({ values: { password: "" } }).service.isAvailable()).toBe(false);
    // No official default address: the panel (or .env) must give one.
    expect(await setup({ values: { baseUrl: "" } }).service.isAvailable()).toBe(false);
    expect(await setup().service.isAvailable()).toBe(true);
  });

  it("gets a JWT with a form password grant and the online-merchant scope", async () => {
    const t = setup();
    t.reply(200, { successful: true, response: { eligible: true } });
    await t.service.eligible(100_000);

    const [token] = t.tokenCalls();
    expect(token.url).toBe(`${BASE}/api/online/v1/oauth/token`);
    const headers = token.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(
      `Basic ${Buffer.from("cid:csecret").toString("base64")}`,
    );
    expect(headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(new URLSearchParams(token.init.body as string))).toEqual({
      grant_type: "password",
      scope: "online-merchant",
      username: "user",
      password: "pass",
    });
  });

  it("asks eligibility in Rial, leaves the range to SnappPay and never throws", async () => {
    const t = setup();
    t.reply(200, {
      successful: true,
      response: { eligible: true, title_message: "اقساطی", description: "۴ قسط" },
    });
    expect(await t.service.eligible(5_000)).toEqual({
      eligible: true,
      title: "اقساطی",
      description: "۴ قسط",
    });
    expect(t.apiCalls()[0].url).toBe(`${BASE}/api/online/offer/v1/eligible?amount=50000`);

    t.reply(500, {});
    expect((await t.service.eligible(5_000)).eligible).toBe(false);
    expect((await t.service.eligible(0)).eligible).toBe(false);
  });

  it("sends an INSTALLMENT token request in Rial with a +98 mobile and one cart", async () => {
    const t = setup();
    t.reply(200, {
      successful: true,
      response: {
        paymentToken: "pt-1",
        paymentPageUrl: "https://pay.snapppay.ir/checkout?paymentToken=pt-1",
      },
    });
    const res = await t.service.createPayment(REQUEST);
    expect(res).toEqual({
      paymentToken: "pt-1",
      paymentPageUrl: "https://pay.snapppay.ir/checkout?paymentToken=pt-1",
    });

    const body = JSON.parse(t.apiCalls()[0].init.body as string);
    expect(body).toMatchObject({
      amount: 1_500_000,
      discountAmount: 100_000,
      externalSourceAmount: 0,
      mobile: "+989120000000",
      paymentMethodTypeDto: "INSTALLMENT",
      transactionId: "tx-1",
      returnURL: REQUEST.returnUrl,
    });
    expect(body.cartList).toHaveLength(1);
    expect(body.cartList[0]).toMatchObject({
      cartId: 1,
      totalAmount: 1_500_000,
      cartItems: [{ id: "p1", name: "غذای سگ", count: 2, amount: 750_000, category: "غذا" }],
    });
  });

  it("accepts the configured host and refuses any other payment page", async () => {
    const t = setup();
    t.reply(200, {
      successful: true,
      response: { paymentToken: "pt-1", paymentPageUrl: `${BASE}/pay?t=1` },
    });
    await expect(t.service.createPayment(REQUEST)).resolves.toMatchObject({ paymentToken: "pt-1" });

    t.reply(200, {
      successful: true,
      response: { paymentToken: "pt-2", paymentPageUrl: "https://evil.example.com/pay" },
    });
    await expect(t.service.createPayment(REQUEST)).rejects.toThrow(InstallmentGatewayError);
  });

  it("passes errorData's Persian message on to the customer", async () => {
    const t = setup();
    t.reply(400, {
      successful: false,
      errorData: { errorCode: 1013, message: "مبلغ خارج از محدوده است" },
    });
    const err = await t.service.createPayment(REQUEST).catch((e) => e);
    expect(err).toBeInstanceOf(InstallmentGatewayError);
    expect(err.code).toBe("1013");
    expect(err.userMessage).toBe("مبلغ خارج از محدوده است");
    expect(t.service.isStateRefusal(err)).toBe(true);
    expect(t.service.isStateRefusal(new InstallmentGatewayError("timeout"))).toBe(false);
  });

  it("formats mobiles as +98", () => {
    expect(toSnappPayMobile("09121234567")).toBe("+989121234567");
    expect(toSnappPayMobile("+989121234567")).toBe("+989121234567");
    expect(toSnappPayMobile("989121234567")).toBe("+989121234567");
    expect(toSnappPayMobile("9121234567")).toBe("+989121234567");
  });
});
