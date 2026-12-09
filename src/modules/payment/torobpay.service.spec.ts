import { ConfigService } from "@nestjs/config";
import { TorobPayService } from "./torobpay.service";
import { InstallmentGatewayError } from "./installment-gateway.client";

const CREDS = {
  clientId: "cid",
  clientSecret: "csecret",
  username: "user",
  password: "pass",
  baseUrl: "",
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

  const service = new TorobPayService(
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
  returnUrl: "https://api.example.com/api/v1/payments/torobpay/callback",
  mobile: "09120000000",
  customerFullName: "علی رضایی",
  province: "تهران",
  city: "تهران",
  address: "خیابان آزادی، پلاک ۱",
  postalCode: "1234567890",
  cart: {
    id: "order-1",
    totalAmount: 150_000,
    items: [{ id: "p1", name: "غذای سگ", count: 2, amount: 75_000, category: "غذا" }],
  },
};

describe("TorobPayService", () => {
  it("is unavailable while switched off or missing a credential", async () => {
    expect(await setup({ enabled: false }).service.isAvailable()).toBe(false);
    expect(await setup({ values: { password: "" } }).service.isAvailable()).toBe(false);
    expect(await setup().service.isAvailable()).toBe(true);
  });

  it("gets a JWT with Basic client credentials and a JSON username/password", async () => {
    const t = setup();
    t.reply(200, { successful: true, response: { eligible: true } });
    await t.service.eligible(100_000);

    const [token] = t.tokenCalls();
    expect(token.url).toBe("https://cpg.torobpay.com/api/online/v1/oauth/token");
    const headers = token.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(
      `Basic ${Buffer.from("cid:csecret").toString("base64")}`,
    );
    expect(JSON.parse(token.init.body as string)).toEqual({
      username: "user",
      password: "pass",
    });
  });

  it("caches the JWT and refetches it once on a 401", async () => {
    const t = setup();
    t.reply(200, { successful: true, response: {} });
    t.reply(401, {});
    t.reply(200, { successful: true, response: {} });
    await t.service.settle("pt");
    await t.service.settle("pt");
    expect(t.tokenCalls()).toHaveLength(2);
    expect(t.apiCalls()).toHaveLength(3);
  });

  it("asks eligibility in Rial and never throws", async () => {
    const t = setup();
    t.reply(200, {
      successful: true,
      response: { eligible: true, title_message: "اقساطی", description: "۴ قسط" },
    });
    expect(await t.service.eligible(1_500_000)).toEqual({
      eligible: true,
      title: "اقساطی",
      description: "۴ قسط",
    });
    expect(t.apiCalls()[0].url).toBe(
      "https://cpg.torobpay.com/api/online/offer/v1/eligible?amount=15000000",
    );

    t.reply(500, {});
    expect((await t.service.eligible(1_500_000)).eligible).toBe(false);
  });

  it("does not call Torob Pay for an amount outside 20k – 100M Toman", async () => {
    const t = setup();
    expect((await t.service.eligible(19_999)).eligible).toBe(false);
    expect((await t.service.eligible(100_000_001)).eligible).toBe(false);
    expect(t.calls).toHaveLength(0);
  });

  it("sends the token request in Rial with exactly one cart", async () => {
    const t = setup();
    t.reply(200, {
      successful: true,
      response: {
        paymentToken: "pt-1",
        paymentPageUrl: "https://cpg.torobpay.com/payment/brief-details?payment_token=pt-1",
      },
    });
    const res = await t.service.createPayment(REQUEST);
    expect(res.paymentToken).toBe("pt-1");

    const body = JSON.parse(t.apiCalls()[0].init.body as string);
    expect(body).toMatchObject({
      amount: 1_500_000,
      discountAmount: 100_000,
      paymentMethodTypeDto: "ONLINE_CREDIT",
      transactionId: "tx-1",
      returnURL: REQUEST.returnUrl,
      registration_phone_number: "09120000000",
      customer_full_name: "علی رضایی",
      postalCode: "1234567890",
    });
    expect(body.cartList).toHaveLength(1);
    expect(body.cartList[0]).toMatchObject({
      cartId: "order-1",
      totalAmount: 1_500_000,
      cartItems: [
        { id: "p1", name: "غذای سگ", count: 2, amount: 750_000, category: "غذا", commissionType: 0 },
      ],
    });
  });

  it("refuses a payment page outside torobpay.com", async () => {
    const t = setup();
    t.reply(200, {
      successful: true,
      response: { paymentToken: "pt-1", paymentPageUrl: "https://evil.example.com/pay" },
    });
    await expect(t.service.createPayment(REQUEST)).rejects.toThrow(InstallmentGatewayError);
  });

  it("reads both error shapes", async () => {
    const t = setup();
    t.reply(400, {
      successful: false,
      error: { code: 1053, message: "invalid order state", user_message: "پیام کاربر" },
    });
    const first = await t.service.verify("pt").catch((e) => e);
    expect(first).toBeInstanceOf(InstallmentGatewayError);
    expect(first.code).toBe("1053");
    expect(first.userMessage).toBe("پیام کاربر");

    t.reply(400, { successful: false, errorData: { errorCode: 1065, message: "too late" } });
    const second = await t.service.revert("pt").catch((e) => e);
    expect(second.code).toBe("1065");
  });

  it("reports status amounts in Toman", async () => {
    const t = setup();
    t.reply(200, { successful: true, response: { status: "SETTLE", amount: 1_200_000 } });
    expect(await t.service.status("p t")).toEqual({ status: "SETTLE", amount: 120_000 });
    expect(t.apiCalls()[0].url).toContain("paymentToken=p%20t");
  });
});
