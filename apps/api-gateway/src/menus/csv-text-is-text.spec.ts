import { BadRequestException } from "@nestjs/common";
import { MenusService } from "./menus.service";
import { CsvParserService } from "./parsers/csv-parser.service";

/**
 * `ImportMenuDto.data` is checked only as an object, so `data.csvContent`
 * arrives as sent. A sheet's text that is not text is refused before anything
 * reads it: an array used to be joined into a file by `String()`, and an
 * object's own `length` sized the record loop and the source buffer.
 */
describe("POST /menus/import (csv): the sheet's text must be text", () => {
  const forged = [
    { length: 5_000_000_000 },
    ["Name,bottle_price\nSoave,40"],
    42,
  ];

  it.each(forged)("refuses %p before the parser or the database sees it", async (csvContent) => {
    const read = jest.fn(() => ({ items: [], issues: [] }));
    const from = jest.fn(() => {
      throw new Error("nothing is written");
    });
    const svc = new MenusService({ supabase: { from } } as any, { read } as any, undefined as any, undefined as any);
    const p = svc.importMenu({ method: "csv", data: { csvContent }, restaurantId: "rest-1" } as any, "u-1");
    await expect(p).rejects.toBeInstanceOf(BadRequestException);
    expect(read).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it.each(forged)("the parser reads nothing from %p on its own", (csvContent) => {
    expect(new CsvParserService().read(csvContent as unknown as string)).toEqual({ items: [], issues: [] });
  });

  it("still reads a sheet sent as text", () => {
    const { items } = new CsvParserService().read("Name,bottle_price\nSoave,40\n");
    expect(items.map((i) => [i.name, i.bottle_price])).toEqual([["Soave", 40]]);
  });
});
