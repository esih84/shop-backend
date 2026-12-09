import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { CreatePaymentDto } from "./create-payment.dto";

const ORDER_ID = "6f1e1c1e-0000-4000-8000-000000000001";

async function errorsFor(gateway: unknown): Promise<string[]> {
  const dto = plainToInstance(CreatePaymentDto, { orderId: ORDER_ID, gateway });
  return (await validate(dto)).map((e) => e.property);
}

describe("CreatePaymentDto.gateway", () => {
  it("accepts the online gateways and an omitted one", async () => {
    expect(await errorsFor("zarinpal")).toEqual([]);
    expect(await errorsFor("torobpay")).toEqual([]);
    expect(await errorsFor("snapppay")).toEqual([]);
    expect(await errorsFor(undefined)).toEqual([]);
  });

  it("rejects offline — only an admin records those", async () => {
    expect(await errorsFor("offline")).toEqual(["gateway"]);
    expect(await errorsFor("paypal")).toEqual(["gateway"]);
  });
});
