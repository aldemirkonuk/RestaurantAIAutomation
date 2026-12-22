import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { escapeLikeWildcards } from "../distributor-discovery/distributor-query";
import {
  normalizeSignatureText,
  wineSignatureHashOrNull,
  wineSignatureInputFromPayload,
} from "./wine-signature";
import {
  GetWinesQueryDto,
  WineMetaQueryDto,
  WineSuggestionsQueryDto,
  SimilarWinesQueryDto,
  WINE_IDS_MAX,
} from "./dto/wines.dto";

const ML_PER_OZ = 29.5735;

/**
 * A case-insensitive "contains" match on any of `columns`, written as a
 * PostgREST `or` filter in which the search term is only ever a value.
 *
 * postgrest-js does not escape `or()` (2.103.0, dist/index.cjs:2952-2955), and
 * this used to paste the raw term between `name.ilike.%` and `%`. A comma, which
 * 417 of 9,598 wine names and producers in the local menu corpus contain, ended
 * the condition: the filter failed to parse and GET /wines answered 500 with the
 * database's message. A crafted term could add conditions of its own.
 *
 * Two layers, in this order:
 *  1. LIKE: `\`, `%` and `_` are escaped so they match themselves ("100%" no
 *     longer matches every row).
 *  2. PostgREST: a value holding a character its documentation reserves in a
 *     logic tree (`,` `.` `:` `(` `)`), or a `"` or `\`, is double-quoted with
 *     `"` and `\` backslash-escaped. A term with none of those goes out
 *     unquoted, byte-identical to what this endpoint has always sent.
 *
 * Not covered: PostgREST rewrites `*` to `%` inside a like pattern, so a
 * literal asterisk still matches as a wildcard. No wine in the corpus has one.
 */
export function ilikeValue(term: string): string {
  const pattern = `%${escapeLikeWildcards(term)}%`;
  return /[,.:()"\\]/.test(pattern)
    ? `"${pattern.replace(/[\\"]/g, (ch) => `\\${ch}`)}"`
    : pattern;
}

/**
 * The same filter for a list of columns. Kept for callers and tests that name
 * columns as data. The two reads in this file write their columns out
 * literally instead, `name.ilike.${v},producer.ilike.${v}`, so that
 * check_read_columns_exist.py can still see which columns they filter on.
 * A column list passed through a helper counts as an unreadable read, and that
 * count has a shrink-only ceiling (ADR 0074).
 */
export function ilikeAnyOf(columns: readonly string[], term: string): string {
  const value = ilikeValue(term);
  return columns.map((column) => `${column}.ilike.${value}`).join(",");
}

/**
 * A generic name with no producer ("House Red", "House White Wine") is kept as
 * ONE venue's own wine (ADR 0130): `provisional_for_restaurant_id` names the
 * house. Such a row is that house's, never the shared catalogue's, so a list
 * read shows it to its own house and to no other. Before 2026-11-12 every
 * list read returned every venue's own rows, so one house's "House Red" sat
 * on another house's /wines as an unattributed bottle.
 *
 * `restaurantId` is the session's house (the JWT's `restaurantId`). It is
 * spliced into a PostgREST `or` filter, so anything that is not a uuid is read
 * as "no house": the caller sees the shared catalogue only.
 */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function houseScopeFilter(restaurantId?: string | null): string {
  return restaurantId && UUID_RE.test(restaurantId)
    ? `provisional_for_restaurant_id.is.null,provisional_for_restaurant_id.eq.${restaurantId.toLowerCase()}`
    : "provisional_for_restaurant_id.is.null";
}

const LIBRARY_READ_FAILED =
  "The wine library could not be read. That is a failed read, not an empty result.";

/**
 * The columns `mapWine` reads, and no others. `select("*")` carried about sixty
 * columns a row, fifteen of them jsonb, an embedding and the search vector, for
 * a list that maps thirty (p2 s3). `tasting_notes` is deliberately absent: the
 * table has no such column (the list never carried it; `mapWine` yields
 * undefined for it either way), and naming a missing column would fail the read.
 * Add a column here when `mapWine` starts reading it.
 */
// `provisional_for_restaurant_id` (ADR 0130): whose own wine a generic name
// is, so mapWine can say houseOwn. No comments inside the array: the read
// guard resolves it only while every element is a plain literal.
export const WINE_LIST_COLUMNS = [
  "id",
  "name",
  "display_name",
  "producer",
  "vintage",
  "price_reference",
  "retail_price_avg",
  "primary_type",
  "region",
  "country",
  "appellation",
  "grape_variety",
  "producer_story",
  "bottle_size_ml",
  "abv_percent",
  "created_at",
  "updated_at",
  "beverage_kind",
  "classification_status",
  "library_tier",
  "review_status",
  "field_confidences",
  "data_enrichment",
  "enrichment_observed_at",
  "wine_structure",
  "primary_aromas",
  "serving_temp_celsius",
  "glass_type",
  "decanting_recommended",
  "aging_potential_years",
  "provisional_for_restaurant_id",
].join(",");

interface WineRow {
  id: string;
  wine_id?: string;
  name: string;
  producer: string;
  vintage: number | null;
  price_reference: number | null;
  retail_price_avg?: number | null;
  primary_type: string | null;
  grape_variety: string | null;
  country: string | null;
  region: string | null;
  appellation: string | null;
  producer_story?: string | null;
  tasting_notes?: string | null;
  bottle_size_ml?: number | null;
  /**
   * Alcohol by volume, as a percentage, TYPED BY A PERSON
   * (20260906120000_a_strength_is_stated_by_a_person.sql). Nullable and
   * normally null: no default and no inference from a category, because this
   * is the multiplicand in a duty figure on a row every house that stocks the
   * bottle reads. `null` means nobody has stated one; `0` is a person stating
   * a de-alcoholised product and is a different answer.
   */
  abv_percent?: number | string | null;
  created_at?: string | null;
  updated_at?: string | null;
  // The wine's title (ADR 0442): "Gravner Ribolla, Friuli-Venezia Giulia
  // 2016", built in SQL by wine_display_name() via trigger unless one was set
  // on purpose. Never a match key — name/normalized_name still are. Optional
  // for the same reason the provenance fields below are: present only when
  // the query actually selected it.
  display_name?: string | null;
  /**
   * ADR 0130: the venue this row belongs to when it is a generic name kept as
   * one house's own wine; null for a shared catalogue row. Optional because a
   * narrow select may not carry it.
   */
  provisional_for_restaurant_id?: string | null;
  // N4 (BEVERAGE_CATALOGUE_PLAN.md) / arch §9.3, §10.6 M3: provenance,
  // carried through so a consumer can tell a recalled fact from a reasoned
  // default. 76% of the library is `inferred` (a typical profile for the
  // grape/region, not a fact about THIS bottle) — dropping these at the
  // mapping boundary is how a flattened view quietly teaches "confident,
  // wrong, and self-consistent" downstream. Optional because narrower
  // selects (search, distinct-value lookups) legitimately omit them; only
  // the detail-level SELECT * populates them, and mapWine() below must not
  // silently drop what it received.
  library_tier?: number | null;
  review_status?: string | null;
  // 20260817060000_beverage_kind_classification.sql:44-48. The database's own
  // answer to "what IS this row" — wine / beer / spirit / sake / cider /
  // cocktail / non_alcoholic / unknown — computed by trigger from a real
  // primary_type, else the menu's own section header, else `unknown`.
  //
  // It was arriving on every `select("*")` and being dropped here, which is why
  // the browser could not COUNT the beers in a library that had already
  // classified them. Optional for the same reason the provenance block is:
  // undefined means "this query did not ask for the column", which is a
  // different sentence from "the classifier said unknown" — and this pair is
  // precisely the distinction classification_status exists to preserve.
  beverage_kind?: string | null;
  classification_status?: string | null;
  field_confidences?: Record<string, number> | null;
  data_enrichment?: { knowledge?: string | null; [k: string]: unknown } | null;
  enrichment_observed_at?: string | null;
  // ADR 0160 sec110 Owed #4/#11 ("the wine's own detail") — sketch 121's own
  // column citations (`master_wine_library`, 20260805000000_baseline_
  // from_production.sql:3482-3548). `wine_structure` mirrors `acidity`/
  // `tannins` inside itself alongside body/sweetness/finish/texture/alcohol_*
  // (verified live 2026-09-19, prod exzueerziesmczwlhomd: both copies agree
  // on every sampled row), so all four structure words are read off the one
  // jsonb column rather than mixing it with the separate top-level acidity/
  // tannins text columns. Optional for the same reason the provenance block
  // is: undefined means this query did not select these columns, and a
  // narrower projection (search, suggestions) legitimately does not.
  wine_structure?: {
    body?: string | null;
    acidity?: string | null;
    tannins?: string | null;
    sweetness?: string | null;
    [k: string]: unknown;
  } | null;
  primary_aromas?: string[] | null;
  serving_temp_celsius?: number | null;
  glass_type?: string | null;
  decanting_recommended?: boolean | null;
  aging_potential_years?: number | null;
}

interface WineSubmissionRow {
  id: string;
  restaurant_id?: string | null;
  submitted_by?: string | null;
  payload: any;
  normalized_fields?: any;
  signature_hash?: string | null;
  status: string;
  decision_reason?: string | null;
  matched_master_id?: string | null;
}

@Injectable()
export class WinesService {
  private readonly logger = new Logger(WinesService.name);

  constructor(private readonly dbService: DatabaseService) {}

  private mapWine(row: WineRow, viewerRestaurantId?: string | null) {
    const bottleSizeMl = row.bottle_size_ml ?? 750;
    const bottleSizeOz = Math.round((bottleSizeMl / ML_PER_OZ) * 10) / 10;
    return {
      id: row.id,
      name: row.name,
      // ADR 0130, 2026-11-12: a generic name with no producer is the house's
      // own wine, not a catalogue row with its producer missing. True only
      // for the house that owns it; undefined when the column was not read
      // or no house asked, so "not said" never reads as "not the house's".
      houseOwn:
        row.provisional_for_restaurant_id === undefined || !viewerRestaurantId
          ? undefined
          : row.provisional_for_restaurant_id !== null &&
            row.provisional_for_restaurant_id.toLowerCase() ===
              viewerRestaurantId.toLowerCase(),
      // Plan §1: present only when selected (same undefined-vs-null
      // discipline as the provenance block below). Callers should prefer
      // this over `name` for anything user-facing — it disambiguates
      // vintage variants that otherwise render identically (three Château
      // Pétrus rows all read "Château Pétrus" via `name` alone).
      displayName: row.display_name ?? undefined,
      producer: row.producer,
      vintage: row.vintage ?? undefined,
      price: row.price_reference ?? 0,
      // Same field the inventory read model surfaces as marketPrice, so a library
      // row and an inventory row agree on what "market" means. Null until the
      // price-enrichment pipeline populates it.
      retailPriceAvg: row.retail_price_avg ?? undefined,
      category: row.primary_type ?? undefined,
      region: row.region ?? undefined,
      country: row.country ?? undefined,
      appellation: row.appellation ?? undefined,
      grapeVariety: row.grape_variety ?? undefined,
      description: row.producer_story ?? undefined,
      tastingNotes: row.tasting_notes ?? undefined,
      bottleSizeMl,
      bottleSizeOz,
      // Carried through as a NUMBER or as null, never coerced to 0: `Number(null)`
      // is 0 and a zero here is a real, stateable strength (a de-alcoholised
      // wine). Postgres returns NUMERIC as a string over PostgREST, so the
      // conversion is explicit rather than implicit.
      abvPercent:
        row.abv_percent === null || row.abv_percent === undefined
          ? undefined
          : Number(row.abv_percent),
      createdAt: row.created_at ?? undefined,
      updatedAt: row.updated_at ?? undefined,
      // Carried, not dropped. `unknown` is a real classifier verdict and is
      // passed through as itself; `undefined` means the column was not
      // selected. A consumer that cannot tell those apart will render "no
      // beer" over a query that never asked.
      beverageKind: row.beverage_kind ?? undefined,
      classificationStatus: row.classification_status ?? undefined,
      // N4: present only when the query selected these columns (row.* is
      // undefined, not null, for a column that was never asked for) — so a
      // narrow list projection doesn't advertise provenance it doesn't have,
      // and a detail projection never loses it in the mapping step.
      ...(row.library_tier !== undefined ||
      row.review_status !== undefined ||
      row.field_confidences !== undefined ||
      row.data_enrichment !== undefined ||
      row.enrichment_observed_at !== undefined
        ? {
            provenance: {
              tier: row.library_tier ?? undefined,
              reviewStatus: row.review_status ?? undefined,
              // 'known' | 'inferred' | 'unknown' | undefined — see
              // BEVERAGE_CATALOGUE_ARCHITECTURE.md §9.3 for what each means
              // and why a consumer must not treat 'inferred' as fact.
              knowledge: row.data_enrichment?.knowledge ?? undefined,
              fieldConfidences: row.field_confidences ?? undefined,
              observedAt: row.enrichment_observed_at ?? undefined,
            },
          }
        : {}),
      // ADR 0160 sec110 Owed #4/#11 — "the wine's own detail". Present only
      // when the row carried at least one of these columns, same
      // undefined-vs-null discipline as `provenance` above: a narrower
      // projection must not advertise a structure it never read, and a
      // detail read must not lose what it actually has.
      ...(row.wine_structure !== undefined ||
      row.primary_aromas !== undefined ||
      row.serving_temp_celsius !== undefined ||
      row.glass_type !== undefined ||
      row.decanting_recommended !== undefined ||
      row.aging_potential_years !== undefined
        ? {
            structure: {
              body: row.wine_structure?.body ?? undefined,
              acidity: row.wine_structure?.acidity ?? undefined,
              tannins: row.wine_structure?.tannins ?? undefined,
              sweetness: row.wine_structure?.sweetness ?? undefined,
              primaryAromas: row.primary_aromas ?? undefined,
              // "Whole or not at all" (sketch 121, frame 2's own rule): these
              // four are recorded together in the library or not at all, so
              // they are carried here as the caller received them — the
              // all-or-nothing READ decision belongs to the page that
              // renders a sentence from them, not to this mapping.
              servingTempCelsius: row.serving_temp_celsius ?? undefined,
              glassType: row.glass_type ?? undefined,
              decantingRecommended: row.decanting_recommended ?? undefined,
              agingPotentialYears: row.aging_potential_years ?? undefined,
            },
          }
        : {}),
    };
  }

  /**
   * The denormalised columns the near-match fallback queries on.
   *
   * Derived from the same reading of the payload as the signature, so a wine
   * cannot match on one and miss on the other. Both now come from
   * ./wine-signature, which owns the one implementation that
   * master_wine_library's columns and the SQL mirror are keyed on.
   *
   * What used to live in this file was a fourth variant, and it was
   * incompatible in four separate ways: it stripped a narrower diacritic class,
   * joined with `.filter(Boolean)` so empty fields collapsed instead of holding
   * their position, included primary_type and appellation, and used lowercase
   * "nv". Wines created through this service therefore landed in a key space
   * that the menu importer and public.wine_signature_hash could never reach \u2014
   * which is the same class of bug as the primary_type split, in a third
   * location.
   *
   * The hand-rolled `payload?.x || payload?.classification?.x` ladder that
   * replaced it read only a subset of the spellings this table is actually
   * written in \u2014 nothing here reached the scan pipeline's `wine_name`, so a
   * scanned wine normalised to an empty name.
   */
  private buildNormalizedFields(payload: any) {
    const input = wineSignatureInputFromPayload(payload);
    return {
      normalized_name: normalizeSignatureText(input.name),
      normalized_producer: normalizeSignatureText(input.producer),
      normalized_primary_type: normalizeSignatureText(input.primaryType),
      normalized_grape_variety: normalizeSignatureText(input.grapeVariety),
      normalized_country: normalizeSignatureText(input.country),
      normalized_region: normalizeSignatureText(input.region),
      normalized_appellation: normalizeSignatureText(input.appellation),
    };
  }

  async submitWine(payload: any, restaurantId?: string, submittedBy?: string) {
    const client = this.dbService.getClient();
    const normalizedFields = this.buildNormalizedFields(payload);
    // Null means "not comparable" and must be stored as null rather than as a
    // hash of "|||||" \u2014 see wineSignatureHashOrNull.
    const signatureHash = wineSignatureHashOrNull(
      wineSignatureInputFromPayload(payload),
    );

    const { data, error } = await client
      .from("master_wine_library_submissions")
      .insert({
        restaurant_id: restaurantId || null,
        submitted_by: submittedBy || null,
        payload,
        normalized_fields: normalizedFields,
        signature_hash: signatureHash,
        status: "pending",
      })
      .select("*")
      .single();

    if (error) {
      this.logger.error(`Failed to submit wine: ${error.message}`);
      throw error;
    }

    return data as WineSubmissionRow;
  }

  async processPendingSubmissions(limit = 50) {
    const client = this.dbService.getClient();
    const { data, error } = await client
      .from("master_wine_library_submissions")
      .select("*")
      .eq("status", "pending")
      .order("created_at", { ascending: true })
      .limit(limit);

    if (error) {
      this.logger.error(`Failed to load submissions: ${error.message}`);
      throw error;
    }

    const submissions = (data || []) as WineSubmissionRow[];
    const results: { id: string; status: string; matchedId?: string }[] = [];

    for (const submission of submissions) {
      const payload = submission.payload || {};
      // Always recomputed from the payload, never read off
      // submission.signature_hash: rows written by the Python menu-scan
      // pipeline carry a hash from a different algorithm, and trusting a stored
      // value would copy that foreign key format into master_wine_library.
      const signatureHash = wineSignatureHashOrNull(
        wineSignatureInputFromPayload(payload),
      );

      if (signatureHash) {
        const { data: existing } = await client
          .from("master_wine_library")
          .select("id")
          .eq("signature_hash", signatureHash)
          .maybeSingle();

        if (existing?.id) {
          await client
            .from("master_wine_library_submissions")
            .update({
              status: "merged",
              matched_master_id: existing.id,
              decision_reason: "signature_hash_match",
              signature_hash: signatureHash,
            })
            .eq("id", submission.id);

          results.push({
            id: submission.id,
            status: "merged",
            matchedId: existing.id,
          });
          continue;
        }
      }

      const normalizedFields = this.buildNormalizedFields(payload);
      const nearMatch = await client
        .from("master_wine_library")
        .select("id")
        .eq("normalized_name", normalizedFields.normalized_name)
        .eq("normalized_producer", normalizedFields.normalized_producer)
        .limit(1);

      if (nearMatch.data && nearMatch.data.length > 0) {
        await client
          .from("master_wine_library_submissions")
          .update({
            status: "review",
            matched_master_id: nearMatch.data[0].id,
            decision_reason: "normalized_name_producer_match",
            signature_hash: signatureHash,
            normalized_fields: normalizedFields,
          })
          .eq("id", submission.id);

        results.push({
          id: submission.id,
          status: "review",
          matchedId: nearMatch.data[0].id,
        });
        continue;
      }

      const insertPayload: any = {
        wine_id: payload?.wine_id || payload?.WINE_ID || null,
        name: payload?.name,
        producer: payload?.producer,
        vintage: payload?.vintage ?? null,
        price_reference: payload?.price_reference ?? payload?.price ?? null,
        primary_type:
          payload?.primary_type ||
          payload?.classification?.primary_type ||
          null,
        grape_variety:
          payload?.grape_variety ||
          payload?.classification?.grape_variety ||
          null,
        country: payload?.country || payload?.classification?.country || null,
        region: payload?.region || payload?.classification?.region || null,
        appellation:
          payload?.appellation || payload?.classification?.appellation || null,
        sub_region:
          payload?.sub_region || payload?.classification?.sub_region || null,
        wine_structure: payload?.wine_structure || null,
        sensory_profile: payload?.sensory_profile || null,
        quality_classification:
          payload?.quality_signals || payload?.quality_classification || null,
        source: payload?.source || "submission",
        data_enrichment: payload?.data_enrichment || null,
        signature_hash: signatureHash,
        normalized_name: normalizedFields.normalized_name,
        normalized_producer: normalizedFields.normalized_producer,
        signature_source: "submission",
        bottle_size_ml: payload?.bottleSizeMl ?? payload?.bottle_size_ml ?? 750,
      };

      const { data: inserted, error: insertError } = await client
        .from("master_wine_library")
        .insert(insertPayload)
        .select("id")
        .single();

      if (insertError) {
        await client
          .from("master_wine_library_submissions")
          .update({
            status: "rejected",
            decision_reason: insertError.message,
            signature_hash: signatureHash,
            normalized_fields: normalizedFields,
          })
          .eq("id", submission.id);

        results.push({ id: submission.id, status: "rejected" });
        continue;
      }

      await client
        .from("master_wine_library_submissions")
        .update({
          status: "accepted",
          matched_master_id: inserted.id,
          decision_reason: "inserted_new_master",
          signature_hash: signatureHash,
          normalized_fields: normalizedFields,
        })
        .eq("id", submission.id);

      results.push({
        id: submission.id,
        status: "accepted",
        matchedId: inserted.id,
      });
    }

    return { processed: results.length, results };
  }

  async searchWines(query: GetWinesQueryDto, restaurantId?: string | null) {
    const client = this.dbService.getClient();
    let supa = client
      .from("master_wine_library")
      .select(WINE_LIST_COLUMNS);

    if (query.ids) {
      const ids = query.ids
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
      if (ids.length > WINE_IDS_MAX) {
        throw new BadRequestException(
          `Ask for at most ${WINE_IDS_MAX} wines at once; this asked for ${ids.length}.`,
        );
      }
      if (ids.length) {
        supa = supa.in("id", ids);
      }
    }

    if (query.search) {
      const v = ilikeValue(query.search);
      supa = supa.or(`name.ilike.${v},producer.ilike.${v}`);
    }

    if (query.type) {
      supa = supa.ilike("primary_type", `%${query.type}%`);
    }

    if (query.region) {
      supa = supa.ilike("region", `%${query.region}%`);
    }

    if (query.country) {
      supa = supa.ilike("country", `%${query.country}%`);
    }

    if (query.minPrice !== undefined) {
      supa = supa.gte("price_reference", query.minPrice);
    }

    if (query.maxPrice !== undefined) {
      supa = supa.lte("price_reference", query.maxPrice);
    }

    // A second `or` param: PostgREST ANDs every top-level filter, so this
    // narrows whatever the search above matched to rows this house may see.
    supa = supa.or(houseScopeFilter(restaurantId));

    if (query.sortBy) {
      const column =
        query.sortBy === "price"
          ? "price_reference"
          : query.sortBy === "type"
            ? "primary_type"
            : query.sortBy;
      supa = supa.order(column, { ascending: query.sortOrder !== "desc" });
    } else {
      supa = supa.order("name", { ascending: true });
    }
    // A tie-breaker on the primary key, always. Fixed 2026-09-19 (cellar
    // confirmer BLOCKER, useCellarNextData.ts): a caller that pages by
    // `offset`/`limit` (the cellar's own book read, below) needs the SAME
    // row set split the SAME way on every request. `name` alone is not
    // unique — several rows share a name across vintages and producers — so
    // without a deterministic second key, Postgres is free to return ties
    // in a different order page to page, which reads as a row skipped on
    // one page and duplicated on the next. `id` is never null and never
    // repeats, so ordering by it after the caller's own choice is free: it
    // only breaks ties the first column left open, never reorders anything
    // the first column already decided.
    supa = supa.order("id", { ascending: true });

    if (query.limit) {
      supa = supa.limit(query.limit);
    }

    if (query.offset !== undefined && query.limit) {
      supa = supa.range(query.offset, query.offset + query.limit - 1);
    }

    const { data, error } = await supa;
    if (error) {
      this.logger.error(`Failed to search wines: ${error.message}`, {
        code: error.code,
      });
      // 22P02 is invalid_text_representation. Every other input here is
      // validated or whitelisted by GetWinesQueryDto, so the only text that can
      // fail a cast is an entry in `ids` that is not a uuid. That is the
      // caller's mistake, not the library being unavailable.
      if (error.code === "22P02" && query.ids) {
        throw new BadRequestException(
          "ids must be a comma-separated list of wine ids.",
        );
      }
      throw new ServiceUnavailableException(LIBRARY_READ_FAILED);
    }

    // `select` takes the column list as a plain string, which the client
    // cannot parse into a row type; the rows are exactly `WineRow`.
    return ((data as unknown as WineRow[]) || []).map((row) =>
      this.mapWine(row, restaurantId),
    );
  }

  /**
   * One library row by id, as the session's house may see it. Another
   * house's own wine (ADR 0130, `provisional_for_restaurant_id`) reads as not
   * found, exactly like an id that does not exist, so a house cannot fetch,
   * or learn of, a row the list reads never show it. Before 2026-11-12 this
   * read had no scope: any member of any house could open another venue's
   * "House Red" by id.
   *
   * Not found is null (the controller says 404): no row, a row of another
   * house, or an id that is not a uuid (22P02, which no row can match).
   */
  async getWineById(wineId: string, restaurantId?: string | null) {
    const client = this.dbService.getClient();
    const { data, error } = await client
      .from("master_wine_library")
      .select("*")
      .eq("id", wineId)
      .or(houseScopeFilter(restaurantId))
      .single();

    if (error) {
      if (error.code === "PGRST116" || error.code === "22P02") {
        return null;
      }
      throw error;
    }

    return this.mapWine(data as WineRow, restaurantId);
  }

  async getWineCategories() {
    const client = this.dbService.getClient();
    const { data, error } = await client
      .from("master_wine_library")
      .select("primary_type")
      .not("primary_type", "is", null);

    if (error) throw error;
    const types = (data || []).map((row) => row.primary_type).filter(Boolean);
    return Array.from(new Set(types)).sort();
  }

  async getWineRegions(query: WineMetaQueryDto) {
    const client = this.dbService.getClient();
    let supa = client.from("master_wine_library").select("region, country");

    if (query.country) {
      supa = supa.ilike("country", `%${query.country}%`);
    }

    const { data, error } = await supa;
    if (error) throw error;
    const regions = (data || []).map((row) => row.region).filter(Boolean);
    return Array.from(new Set(regions)).sort();
  }

  /**
   * How many titles the library holds: a head read with an exact count, no rows
   * on the wire. The cellar overview shows one figure, "Titles in the book", and
   * used to fetch 500 rows (318 KB) to read `.length`. Same table and the same
   * house scope as `GET /wines` (ADR 0130): another house's own provisional
   * titles are not counted. A failed read is a 503, never a zero.
   */
  async countWines(restaurantId?: string | null): Promise<{ total: number }> {
    const client = this.dbService.getClient();
    const { count, error } = await client
      .from("master_wine_library")
      .select("id", { count: "exact", head: true })
      .or(houseScopeFilter(restaurantId));
    if (error || count === null || count === undefined) {
      this.logger.error(
        `Failed to count wines: ${error ? error.message : "no count returned"}`,
        error ? { code: error.code } : undefined,
      );
      throw new ServiceUnavailableException(LIBRARY_READ_FAILED);
    }
    return { total: count };
  }

  async getWineCountries() {
    const client = this.dbService.getClient();
    const { data, error } = await client
      .from("master_wine_library")
      .select("country")
      .not("country", "is", null);

    if (error) throw error;
    const countries = (data || []).map((row) => row.country).filter(Boolean);
    return Array.from(new Set(countries)).sort();
  }

  async getWineSuggestions(
    query: WineSuggestionsQueryDto,
    restaurantId?: string | null,
  ) {
    if (!query.text || query.text.length < 2) {
      return [];
    }
    const textValue = ilikeValue(query.text);

    const client = this.dbService.getClient();
    let suggestions = client.from("master_wine_library").select(
      "id, wine_id, name, display_name, producer, vintage, price_reference, retail_price_avg, primary_type, region, country, appellation, grape_variety, bottle_size_ml, abv_percent, created_at, updated_at, provisional_for_restaurant_id",
    );
    suggestions = suggestions.or(
      `name.ilike.${textValue},producer.ilike.${textValue}`,
    );
    suggestions = suggestions.or(houseScopeFilter(restaurantId));
    const { data, error } = await suggestions.limit(query.limit || 10);

    if (error) {
      this.logger.error(`Failed to read wine suggestions: ${error.message}`, {
        code: error.code,
      });
      throw new ServiceUnavailableException(LIBRARY_READ_FAILED);
    }
    return (data || []).map((row: WineRow) =>
      this.mapWine(row, restaurantId),
    );
  }

  async getSimilarWines(
    wineId: string,
    query: SimilarWinesQueryDto,
    restaurantId?: string | null,
  ) {
    // The seed wine is read in the same scope: another house's own wine is
    // not a starting point for this house's suggestions.
    const wine = await this.getWineById(wineId, restaurantId);
    if (!wine) return [];

    const client = this.dbService.getClient();
    let supa = client
      .from("master_wine_library")
      .select("*")
      .neq("id", wineId)
      .or(houseScopeFilter(restaurantId));

    if (wine.category) {
      supa = supa.ilike("primary_type", `%${wine.category}%`);
    }

    if (wine.region) {
      supa = supa.ilike("region", `%${wine.region}%`);
    }

    if (wine.price) {
      supa = supa
        .gte("price_reference", wine.price * 0.7)
        .lte("price_reference", wine.price * 1.3);
    }

    const { data, error } = await supa.limit(query.limit || 5);
    if (error) throw error;
    return (data || []).map((row: WineRow) =>
      this.mapWine(row, restaurantId),
    );
  }
}
