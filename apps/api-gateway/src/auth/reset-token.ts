import { createHash, randomUUID } from "crypto";

/**
 * Password-reset tokens are stored hashed (AC-06).
 *
 * The mailed link carries the token; the database keeps only
 * sha256(token), in `password_resets.token_hash`. A read of that table (a
 * backup, a replica, a service-role leak) therefore yields nothing that can
 * be put in a link, which is the whole point: until now `token` sat in clear
 * and WAS the credential.
 *
 * The token stays a v4 UUID (122 random bits from the CSPRNG) so the link
 * shape, `ResetPasswordDto`'s `@IsUUID` and the web client do not change. The
 * input to the hash is lower-cased so the form a mail client or a person
 * retypes cannot miss the row.
 */
export function newResetToken(): { token: string; tokenHash: string } {
  const token = randomUUID();
  return { token, tokenHash: hashResetToken(token) };
}

export function hashResetToken(token: string): string {
  return createHash("sha256").update(String(token).toLowerCase()).digest("hex");
}
