/**
 * How long an unpaid order stays alive.
 *
 * An order reserves stock the moment it is created, so it cannot sit unpaid forever: the expiry
 * job cancels it after this window and returns the reserved stock (see `OrdersExpiryService`).
 * A shared payment link is bound to the same window — a link that outlived its order would send
 * the customer to a gateway for stock the shop has already given back.
 */
export const paymentTtlHours = (): number => {
  const configured = Number(process.env.ORDER_PAYMENT_TTL_HOURS);
  return configured > 0 ? configured : 24;
};

/** The moment an order created at `createdAt` stops being payable. */
export const paymentDeadline = (createdAt: Date): Date =>
  new Date(createdAt.getTime() + paymentTtlHours() * 60 * 60 * 1000);
