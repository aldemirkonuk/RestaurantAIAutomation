import { BadRequestException, ConflictException, InternalServerErrorException, NotFoundException } from "@nestjs/common";
import { COPY_PAGE_ROWS, copyIntoDraft } from "./menu-copy";
import { foldMenuName } from "./menus.service";

/**
 * Update part of the menu (r111 menu-g4): "the cocktail page changed". A new
 * read of only that page, made current, used to retire every line it does not
 * print. Here the house names the sections of the current menu the read
 * replaces, and a NEW draft is made: every current line outside those
 * sections, then every line of the read. Lines with no section are always
 * kept (a heading the read cannot name is never replaced). Sections match by
 * foldMenuName (Turkish İ/I/ı, case, accents, spaces), the menus' one fold.
 *
 * Nothing existing is written. The read draft stays kept as it is, so a
 * second call makes a second draft, never a doubled one. Prices are copied
 * unchanged; the draft becomes current only through its plan and fingerprint
 * (ADR 0193), and its read moment is the copy, so a price a person sets after
 * it is listed first (#2322).
 */

type Db = { from: (table: string) => any };

export const NO_SECTIONS = "Choose at least one section to replace. Nothing was made.";
export const NO_CURRENT = "There is no current menu, so there is nothing to replace. Make this read current instead. Nothing was made.";
export const IS_CURRENT = "This is the current menu. Choose the new read whose sections replace the current ones. Nothing was made.";
export const NOT_A_DRAFT = "Only a kept read that is not current can replace sections of the current menu. Nothing was made.";

/** The chosen section names, trimmed and folded; blanks dropped. */
export function chosenSections(sections: readonly unknown[] | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const s of sections ?? []) {
    if (typeof s !== "string") continue;
    const folded = foldMenuName(s);
    if (folded) out.add(folded);
  }
  return out;
}

/** Whether a current line stays: it has no section, or its section is not chosen. */
export function keepsLine(chosen: Set<string>, line: { category?: unknown }): boolean {
  const section = foldMenuName(line.category);
  return !section || !chosen.has(section);
}

export async function replaceSections(
  sb: Db,
  input: { restaurantId: string; draftMenuId: string; userId: string; sections: readonly unknown[] | null | undefined },
  log: { error: (m: string) => void } = { error: () => undefined },
): Promise<{ menuId: string; name: string; lines: number; copiedAt: string; replaced: string[] }> {
  const { restaurantId, draftMenuId, userId } = input;
  const chosen = chosenSections(input.sections);
  if (chosen.size === 0) throw new BadRequestException(NO_SECTIONS);
  const said = [...new Set((input.sections ?? []).filter((s): s is string => typeof s === "string" && !!foldMenuName(s)).map((s) => s.trim()))];

  const { data: draft, error: draftErr } = await sb
    .from("restaurant_menus")
    .select("id, status, read_state, extracted_at")
    .eq("id", draftMenuId)
    .eq("restaurant_id", restaurantId)
    .maybeSingle();
  if (draftErr) throw new InternalServerErrorException(`The read could not be looked up just now, so nothing was made (${draftErr.message}).`);
  if (!draft) throw new NotFoundException("Menu not found");
  if (draft.status === "active") throw new ConflictException(IS_CURRENT);
  if (draft.status !== "draft" || (draft.read_state && draft.read_state !== "done")) throw new ConflictException(NOT_A_DRAFT);

  const { data: current, error: curErr } = await sb
    .from("restaurant_menus")
    .select("id")
    .eq("restaurant_id", restaurantId)
    .eq("status", "active")
    .maybeSingle();
  if (curErr) throw new InternalServerErrorException(`The current menu could not be read just now, so nothing was made (${curErr.message}).`);
  if (!current) throw new ConflictException(NO_CURRENT);

  // The read's lines, every one (keyset-paged past 1000), discarded ones left out.
  const readLines: Array<Record<string, unknown>> = [];
  let after: string | null = null;
  for (;;) {
    let q = sb
      .from("menu_items")
      .select("*")
      .eq("menu_id", draftMenuId)
      .eq("restaurant_id", restaurantId)
      .neq("status", "discarded");
    if (after) q = q.gt("id", after);
    const { data, error } = await q.order("id", { ascending: true }).limit(COPY_PAGE_ROWS);
    if (error) throw new InternalServerErrorException(`The read's lines could not be read just now, so nothing was made (${error.message}).`);
    const page = (data ?? []) as Array<Record<string, unknown>>;
    readLines.push(...page);
    if (page.length < COPY_PAGE_ROWS) break;
    after = String(page[page.length - 1].id);
  }

  const made = await copyIntoDraft(
    sb,
    {
      restaurantId,
      menuId: String(current.id),
      userId,
      name: (name) => `${name ?? "The current menu"}, ${said.join(", ")} replaced`,
      notCurrent: "The current menu changed while this was made. Nothing was made; try again.",
      keep: (line) => keepsLine(chosen, line),
      extraLines: readLines,
      readAt: (draft.extracted_at as string | null) ?? null,
    },
    (line) => line,
    log,
  );
  return { ...made, replaced: said };
}
