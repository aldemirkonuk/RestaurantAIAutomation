import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { randomBytes } from "crypto";
import { DatabaseService } from "../database/database.service";
import { TokenCryptoService } from "../common/crypto/token-crypto.service";

/**
 * The door a house key opens. The till sends the canonical check shape
 * (pos-adapters.ts generic_webhook), the one adapter every till can be pointed
 * at today; a key never opens another provider's door.
 */
export const HOUSE_KEY_PROVIDER = "generic_webhook";
/** How long a house key (or its absence) is believed before it is read again. */
export const HOUSE_KEY_CACHE_MS = 60_000;
/** Houses held at once (and read failures remembered): a route open to the internet must not grow without bound. */
export const HOUSE_KEY_CACHE_MAX = 500;

/**
 * What the per-house rung found. `secret: null` means a key exists but cannot
 * be read (a changed encryption key, a failed read): the door stays SHUT, it
 * never falls through to an env rung the house has stepped away from.
 * `provider: "*"` is a failed read, which shuts every door of that house.
 */
export interface HouseWebhookKey {
  provider: string;
  secret: string | null;
}

export interface MintedHouseKey {
  provider: string;
  /** The webhook path under the gateway's /api/v1 base. */
  path: string;
  /** Shown once. Never stored in the clear and never returned again. */
  secret: string;
  rotated: boolean;
  signing: string;
}

/**
 * r114 onboarding-r114-g1: a house mints its own till signing key from /house.
 * One row per house in pos_webhook_keys, the secret kept as TokenCryptoService
 * ciphertext. Rotating overwrites the row; the old secret is gone.
 */
@Injectable()
export class PosWebhookKeysService {
  private readonly logger = new Logger(PosWebhookKeysService.name);
  private readonly cache = new Map<
    string,
    { at: number; key: HouseWebhookKey | null }
  >();

  private readonly loggedFailures = new Set<string>();

  constructor(
    private readonly db: DatabaseService,
    private readonly crypto: TokenCryptoService,
  ) {}

  /** Keep a house's answer, dropping what has expired and then the oldest, so the map stays at the cap. */
  private remember(restaurantId: string, key: HouseWebhookKey | null, now: number): void {
    if (this.cache.size >= HOUSE_KEY_CACHE_MAX && !this.cache.has(restaurantId)) {
      for (const [id, hit] of this.cache) if (now - hit.at >= HOUSE_KEY_CACHE_MS) this.cache.delete(id);
      while (this.cache.size >= HOUSE_KEY_CACHE_MAX) this.cache.delete(this.cache.keys().next().value as string);
    }
    this.cache.set(restaurantId, { at: now, key });
  }

  /** The per-house rung, cached for a minute (negatives too; a mint clears it). */
  async houseKey(
    restaurantId: string,
    now: number = Date.now(),
  ): Promise<HouseWebhookKey | null> {
    const hit = this.cache.get(restaurantId);
    if (hit && now - hit.at < HOUSE_KEY_CACHE_MS) return hit.key;
    const { data, error } = await this.db
      .getClient()
      .from("pos_webhook_keys")
      .select("provider, secret_enc")
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) {
      // Not cached: the next request reads again. Shut, because a house that
      // holds a key must never be let in by a key it stepped away from.
      // Once per house (bounded), as the route's other refusals are: a failing read repeats per request.
      if (!this.loggedFailures.has(restaurantId)) {
        if (this.loggedFailures.size >= HOUSE_KEY_CACHE_MAX) this.loggedFailures.clear();
        this.loggedFailures.add(restaurantId);
        this.logger.error(
          `pos_webhook_keys read failed for r=${restaurantId}: ${error.message}`,
        );
      }
      return { provider: "*", secret: null };
    }
    const key: HouseWebhookKey | null = data
      ? {
          provider: String(data.provider),
          secret: this.crypto.tryDecrypt(data.secret_enc),
        }
      : null;
    this.remember(restaurantId, key, now);
    return key;
  }

  /** Whether the house holds a key, and since when. Never the secret. */
  async describe(
    restaurantId: string,
  ): Promise<{ exists: boolean; provider: string | null; createdAt: string | null; rotatedAt: string | null }> {
    const { data, error } = await this.db
      .getClient()
      .from("pos_webhook_keys")
      .select("provider, created_at, rotated_at")
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (error) {
      throw new ServiceUnavailableException("The house's till key could not be read.");
    }
    return {
      exists: !!data,
      provider: data?.provider ?? null,
      createdAt: data?.created_at ?? null,
      rotatedAt: data?.rotated_at ?? null,
    };
  }

  /** Mint the house's key, or replace it. The secret is returned this once. */
  async mint(restaurantId: string, userId: string | null): Promise<MintedHouseKey> {
    if (!this.crypto.isConfigured) {
      throw new ServiceUnavailableException(
        "This server cannot keep a till key safely yet, so none was made.",
      );
    }
    const client = this.db.getClient();
    const existing = await client
      .from("pos_webhook_keys")
      .select("restaurant_id")
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (existing.error) {
      throw new ServiceUnavailableException(
        "The house's till key could not be read, so no new one was made.",
      );
    }
    const rotated = !!existing.data;
    const secret = randomBytes(32).toString("hex");
    const { error } = await client.from("pos_webhook_keys").upsert(
      {
        restaurant_id: restaurantId,
        provider: HOUSE_KEY_PROVIDER,
        secret_enc: this.crypto.encrypt(secret),
        created_by: userId,
        rotated_at: rotated ? new Date().toISOString() : null,
      },
      { onConflict: "restaurant_id" },
    );
    if (error) {
      throw new ServiceUnavailableException(
        "The till key was not saved. Nothing changed; try again.",
      );
    }
    this.cache.delete(restaurantId);
    return {
      provider: HOUSE_KEY_PROVIDER,
      path: `/pos-hub/webhook/${HOUSE_KEY_PROVIDER}/${restaurantId}`,
      secret,
      rotated,
      signing: `X-Pos-Hub-Signature: hex HMAC-SHA256 with this key of "${HOUSE_KEY_PROVIDER}:${restaurantId}." followed by the request body`,
    };
  }
}
