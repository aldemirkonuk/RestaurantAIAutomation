import { HttpException, HttpStatus } from "@nestjs/common";

/**
 * The money a sheet's cost is kept in (ADR 0405, r112 onboarding-r112-3).
 *
 * A sheet names no money: a bare "12,50" is in the house's money, so the
 * gateway stamps `restaurants.currency` on the good it creates and the sheet
 * never sends a currency. A house that has stated no money keeps no cost
 * (null): the first count would have nothing to compare it with.
 *
 * A read that FAILS is not "no money": it throws a 503 so the sheet refuses
 * (nothing is written) instead of dropping every cost without a word.
 */
export async function readHouseMoneyCode(
  client: { from: (table: string) => any },
  restaurantId: string,
): Promise<string | null> {
  const { data, error } = await client
    .from("restaurants")
    .select("currency")
    .eq("id", restaurantId)
    .maybeSingle();
  if (error) {
    throw new HttpException(
      "The house's money could not be read; nothing was added.",
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
  const code =
    typeof data?.currency === "string" ? data.currency.trim().toUpperCase() : "";
  return /^[A-Z]{3}$/.test(code) ? code : null;
}
