import * as bcrypt from 'bcrypt';

/**
 * Password hashing for accounts that sign in with a password (admins).
 *
 * Customers still authenticate with an SMS one-time code and have no password at
 * all, so this is only reached from the dashboard login path and from the admin
 * user-management endpoints.
 */
const SALT_ROUNDS = 10;

/** Minimum length accepted anywhere a password is set. Kept next to the hashing
 *  so the DTOs and the seed/migration agree on one number. */
export const MIN_PASSWORD_LENGTH = 8;

export const hashPassword = (plain: string): Promise<string> =>
  bcrypt.hash(plain, SALT_ROUNDS);

export const comparePassword = (
  plain: string,
  hash: string,
): Promise<boolean> => bcrypt.compare(plain, hash);
