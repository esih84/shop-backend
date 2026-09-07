import { customAlphabet } from 'nanoid';

/**
 * Token of a shareable payment link.
 *
 * The alphabet is lowercase letters and digits with the ambiguous ones (0/o, 1/l/i) removed: the
 * link is texted to customers and read aloud over the phone, and it has to survive both.
 *
 * `nanoid` draws from the platform CSPRNG, so the token is unpredictable, not merely random-
 * looking. Fourteen characters out of a 31-symbol alphabet is ~69 bits: the link is the only
 * thing standing between a stranger and someone's order summary, and guessing one at the 20
 * requests/minute the public route allows would take longer than the universe has existed.
 *
 * Uniqueness is not left to arithmetic: `orders.payment_link_token` carries a UNIQUE index, and
 * `OrdersService.allocatePaymentLinkToken` re-draws on the (astronomically unlikely) clash.
 */
const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';

export const PAYMENT_LINK_TOKEN_LENGTH = 14;

export const newPaymentLinkToken = customAlphabet(
  alphabet,
  PAYMENT_LINK_TOKEN_LENGTH,
);
