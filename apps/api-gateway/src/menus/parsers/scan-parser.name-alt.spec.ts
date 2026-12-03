import { NAME_ALT_MAX, keepNameAlt } from "../menus.service";
import { WINE_EXTRACTION_PROMPT } from "./scan-parser.service";
import { EDITABLE_MENU_ITEM_FIELDS } from "../dto/review-menu-item.dto";
import { MEMBER_LINE_KEYS } from "../menu-line-view";

describe("a two-language menu keeps both printed names (r111 menu-g3)", () => {
  it("keeps the second printed name as printed, trimmed", () => {
    expect(keepNameAlt("Mercimek çorbası", "  Lentil   soup ")).toBe("Lentil soup");
  });

  it("drops a second name that is the same name once folded (case, Turkish I, accents, spaces)", () => {
    expect(keepNameAlt("Mercimek çorbası", "Mercimek çorbası")).toBeNull();
    expect(keepNameAlt("İSKENDER", "iskender")).toBeNull();
    expect(keepNameAlt("Rosé", "rose")).toBeNull();
  });

  it("never splits a name on ' / ': 'Pinot Gris / Grigio' stays one name with no second name", () => {
    expect(keepNameAlt("Pinot Gris / Grigio", undefined)).toBeNull();
    expect(keepNameAlt("Pinot Gris / Grigio", null)).toBeNull();
  });

  it("refuses a second name of 201 characters and keeps one of 200", () => {
    expect(NAME_ALT_MAX).toBe(200);
    expect(keepNameAlt("Soup", "x".repeat(201))).toBeNull();
    expect(keepNameAlt("Soup", "x".repeat(200))).toHaveLength(200);
  });

  it("keeps nothing that is not text", () => {
    expect(keepNameAlt("Soup", 42)).toBeNull();
    expect(keepNameAlt("Soup", ["Lentil soup"])).toBeNull();
    expect(keepNameAlt("Soup", "   ")).toBeNull();
  });

  it("the reader is asked for name_alt as printed and told never to translate", () => {
    expect(WINE_EXTRACTION_PROMPT).toContain("{ kind, name, name_alt, producer,");
    expect(WINE_EXTRACTION_PROMPT).toContain("name_alt is the same line's name in the second printed language, exactly as printed; never translate");
    expect(WINE_EXTRACTION_PROMPT).toContain("omit name_alt when the line prints its name in one language only");
  });

  it("the second name is correctable and sent with the line", () => {
    expect(EDITABLE_MENU_ITEM_FIELDS).toContain("printed_name_alt");
    expect(MEMBER_LINE_KEYS).toContain("printed_name_alt");
  });
});
