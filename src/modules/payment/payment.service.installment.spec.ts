import { BadRequestException } from "@nestjs/common";
import { OrderStatus } from "../orders/entities/order.entity";
import { Payment, PaymentGateway, PaymentStatus } from "./entities/payment.entity";
import { PaymentService } from "./payment.service";
import { TorobPayService } from "./torobpay.service";
import { SnappPayService } from "./snapppay.service";
import {
  InstallmentGatewayError,
  InstallmentRemoteStatus,
} from "./installment-gateway.client";

// OrdersService is replaced by a stand-in below; loading the real one drags in ESM-only `nanoid`.
jest.mock("../orders/orders.service", () => ({
  OrdersService: class {},
  EmptyCartException: class extends Error {},
}));

const invalidState = () => new InstallmentGatewayError("invalid order state", "1053", 400);

/** PaymentService over in-memory payments/orders and a scripted instalment client. */
function setup(
  orderStatus: OrderStatus = OrderStatus.AWAITING_PAYMENT,
  gateway: PaymentGateway.TOROBPAY | PaymentGateway.SNAPPPAY = PaymentGateway.TOROBPAY,
) {
  const payment = {
    id: "pay-1",
    orderId: "order-1",
    userId: "user-1",
    amount: 150_000,
    gateway,
    authority: "pt-1",
    status: PaymentStatus.PENDING,
  } as Payment;
  const order = { id: "order-1", status: orderStatus };

  const paymentRepo = {
    findOne: jest.fn(async () => ({ ...payment })),
    update: jest.fn(async (_id: string, patch: Partial<Payment>) => {
      Object.assign(payment, patch);
    }),
    save: jest.fn(async (p: Payment) => Object.assign(payment, p)),
  };
  const manager = {
    findOne: jest.fn(async () => ({ ...order })),
    update: jest.fn(async (_entity: unknown, _id: string, patch: Partial<Payment>) => {
      Object.assign(payment, patch);
    }),
  };
  const dataSource = {
    getRepository: () => ({ findOne: async () => ({ ...order }) }),
    transaction: jest.fn(async (fn: (m: typeof manager) => unknown) => fn(manager)),
  };
  const ordersService = {
    confirmPaidOrder: jest.fn(async () => {
      order.status = OrderStatus.PAID;
    }),
    publishPaid: jest.fn(async () => undefined),
    registerPaidOrderCancelHook: jest.fn(),
  };
  const real = gateway === PaymentGateway.TOROBPAY ? TorobPayService : SnappPayService;
  const client = {
    gateway,
    label: "درگاه",
    settleRequired: gateway === PaymentGateway.SNAPPPAY,
    isStateRefusal: real.prototype.isStateRefusal,
    verify: jest.fn(async () => ({ transactionId: "pay-1" })),
    settle: jest.fn(async () => undefined),
    revert: jest.fn(async () => undefined),
    cancel: jest.fn(async () => undefined),
    status: jest.fn(
      async (): Promise<{ status: InstallmentRemoteStatus | null; amount: number | null }> => ({
        status: InstallmentRemoteStatus.PENDING,
        amount: null,
      }),
    ),
  };

  const service = new PaymentService(
    paymentRepo as never,
    {} as never,
    (gateway === PaymentGateway.TOROBPAY ? client : {}) as never,
    (gateway === PaymentGateway.SNAPPPAY ? client : {}) as never,
    { get: () => "https://shop.example.com" } as never,
    { recordPurchase: async () => undefined } as never,
    { sendOrderStatus: async () => undefined } as never,
    ordersService as never,
    dataSource as never,
    {} as never,
    {} as never,
  );
  return { service, payment, order, torobPay: client, client, ordersService };
}

describe("PaymentService — Torob Pay finalize", () => {
  it("verifies, confirms the order and settles", async () => {
    const t = setup();
    expect(await t.service.finalizeInstallment(t.payment)).toBe("paid");
    expect(t.torobPay.verify).toHaveBeenCalledWith("pt-1");
    expect(t.ordersService.confirmPaidOrder).toHaveBeenCalledTimes(1);
    expect(t.payment.status).toBe(PaymentStatus.PAID);
    expect(t.payment.refId).toBe("pt-1");
    expect(t.torobPay.settle).toHaveBeenCalledWith("pt-1");
  });

  it("still counts as paid when settle fails (Torob Pay settles by itself)", async () => {
    const t = setup();
    t.torobPay.settle.mockRejectedValueOnce(new InstallmentGatewayError("down"));
    expect(await t.service.finalizeInstallment(t.payment)).toBe("paid");
  });

  it("reverts without verifying when the order no longer awaits payment", async () => {
    const t = setup(OrderStatus.CANCELLED);
    expect(await t.service.finalizeInstallment(t.payment)).toBe("refunded");
    expect(t.torobPay.verify).not.toHaveBeenCalled();
    expect(t.torobPay.revert).toHaveBeenCalledWith("pt-1");
    expect(t.payment.status).toBe(PaymentStatus.FAILED);
  });

  it("falls back to cancel when revert is refused", async () => {
    const t = setup(OrderStatus.PAID);
    t.torobPay.revert.mockRejectedValueOnce(
      new InstallmentGatewayError("too late", "1065", 400),
    );
    expect(await t.service.finalizeInstallment(t.payment)).toBe("refunded");
    expect(t.torobPay.cancel).toHaveBeenCalledWith("pt-1");
  });

  it("cancels at Torob Pay when our own confirmation fails", async () => {
    const t = setup();
    t.ordersService.confirmPaidOrder.mockRejectedValueOnce(new Error("out of stock"));
    expect(await t.service.finalizeInstallment(t.payment)).toBe("refunded");
    expect(t.torobPay.cancel).toHaveBeenCalledWith("pt-1");
    expect(t.torobPay.settle).not.toHaveBeenCalled();
    expect(t.payment.status).toBe(PaymentStatus.FAILED);
  });

  it("leaves a not-yet-paid attempt pending", async () => {
    const t = setup();
    t.torobPay.verify.mockRejectedValueOnce(invalidState());
    expect(await t.service.finalizeInstallment(t.payment)).toBe("pending");
    expect(t.ordersService.confirmPaidOrder).not.toHaveBeenCalled();
    expect(t.payment.status).toBe(PaymentStatus.PENDING);
  });

  it("finishes an attempt an earlier run already verified", async () => {
    const t = setup();
    t.torobPay.verify.mockRejectedValueOnce(invalidState());
    t.torobPay.status.mockResolvedValueOnce({ status: InstallmentRemoteStatus.VERIFY, amount: 150_000 });
    expect(await t.service.finalizeInstallment(t.payment)).toBe("paid");
  });

  it("marks a reverted attempt failed", async () => {
    const t = setup();
    t.torobPay.verify.mockRejectedValueOnce(invalidState());
    t.torobPay.status.mockResolvedValueOnce({ status: InstallmentRemoteStatus.REVERT, amount: null });
    expect(await t.service.finalizeInstallment(t.payment)).toBe("failed");
    expect(t.payment.status).toBe(PaymentStatus.FAILED);
  });

  it("retries later on a network error instead of failing", async () => {
    const t = setup();
    t.torobPay.verify.mockRejectedValueOnce(new InstallmentGatewayError("timeout"));
    expect(await t.service.finalizeInstallment(t.payment)).toBe("pending");
  });

  it("runs concurrent calls for one payment only once", async () => {
    const t = setup();
    const [a, b] = await Promise.all([
      t.service.finalizeInstallment(t.payment),
      t.service.finalizeInstallment(t.payment),
    ]);
    expect([a, b]).toEqual(["paid", "paid"]);
    expect(t.torobPay.verify).toHaveBeenCalledTimes(1);
  });
});

describe("PaymentService — Torob Pay callback", () => {
  it("fails a non-OK return without calling Torob Pay", async () => {
    const t = setup();
    const url = await t.service.installmentCallback(PaymentGateway.TOROBPAY, "6f1e1c1e-0000-4000-8000-000000000001", "FAILED");
    expect(url).toContain("status=failed");
    expect(t.torobPay.verify).not.toHaveBeenCalled();
    expect(t.payment.status).toBe(PaymentStatus.FAILED);
  });

  it("rejects a transactionId that is not one of our ids", async () => {
    const t = setup();
    const url = await t.service.installmentCallback(PaymentGateway.TOROBPAY, "'; drop table", "OK");
    expect(url).toBe("https://shop.example.com/payment/callback?status=failed");
  });
});

describe("PaymentService — cancelling a paid Torob Pay order", () => {
  it("cancels at Torob Pay", async () => {
    const t = setup();
    t.payment.status = PaymentStatus.PAID;
    await t.service.cancelInstallmentForOrder("order-1");
    expect(t.torobPay.cancel).toHaveBeenCalledWith("pt-1");
  });

  it("accepts an order Torob Pay already cancelled", async () => {
    const t = setup();
    t.payment.status = PaymentStatus.PAID;
    t.torobPay.cancel.mockRejectedValueOnce(invalidState());
    t.torobPay.status.mockResolvedValueOnce({ status: InstallmentRemoteStatus.REVERT, amount: null });
    await expect(t.service.cancelInstallmentForOrder("order-1")).resolves.toBeUndefined();
  });

  it("refuses the status change when Torob Pay does not confirm", async () => {
    const t = setup();
    t.payment.status = PaymentStatus.PAID;
    t.torobPay.cancel.mockRejectedValueOnce(new InstallmentGatewayError("timeout"));
    await expect(t.service.cancelInstallmentForOrder("order-1")).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe("PaymentService — SnappPay", () => {
  const snapp = (status?: OrderStatus) => setup(status, PaymentGateway.SNAPPPAY);

  it("records the settle once SnappPay confirms it", async () => {
    const t = snapp();
    expect(await t.service.finalizeInstallment(t.payment)).toBe("paid");
    expect(t.client.settle).toHaveBeenCalledWith("pt-1");
    expect(t.payment.gatewaySettledAt).toBeInstanceOf(Date);
  });

  it("stays paid but owes settle when the call fails", async () => {
    const t = snapp();
    t.client.settle.mockRejectedValueOnce(new InstallmentGatewayError("down"));
    expect(await t.service.finalizeInstallment(t.payment)).toBe("paid");
    expect(t.payment.status).toBe(PaymentStatus.PAID);
    expect(t.payment.gatewaySettledAt).toBeUndefined();
  });

  it("counts a refused settle as done when SnappPay already settled", async () => {
    const t = snapp();
    t.payment.status = PaymentStatus.PAID;
    t.client.settle.mockRejectedValueOnce(new InstallmentGatewayError("state", "409", 400));
    t.client.status.mockResolvedValueOnce({ status: InstallmentRemoteStatus.SETTLE, amount: null });
    expect(await t.service.settleInstallment(t.payment)).toBe(true);
    expect(t.payment.gatewaySettledAt).toBeInstanceOf(Date);
  });

  it("asks status after any coded verify refusal", async () => {
    const t = snapp();
    t.client.verify.mockRejectedValueOnce(new InstallmentGatewayError("no", "4001", 400));
    t.client.status.mockResolvedValueOnce({ status: InstallmentRemoteStatus.VERIFY, amount: null });
    expect(await t.service.finalizeInstallment(t.payment)).toBe("paid");
  });

  it("only finds its own payments on the return URL", async () => {
    const t = snapp();
    const url = await t.service.installmentCallback(
      PaymentGateway.SNAPPPAY,
      "6f1e1c1e-0000-4000-8000-000000000001",
      "OK",
    );
    expect(url).toContain("status=success");
    expect(t.client.verify).toHaveBeenCalledWith("pt-1");
  });
});
