import { BadRequestException } from "@nestjs/common";
import { CsvParserService } from "./csv-parser.service";

const parser = () => new CsvParserService();
const parse = (csv: string) => parser().parse(csv);

describe("CsvParserService.parse: Turkish and EU spreadsheets", () => {
  it("reads an Excel-TR semicolon file with Turkish headers and decimal-comma prices", () => {
    const csv =
      "\uFEFFŞarap Adı;Üretici;Yıl;Bölge;Üzüm;Kadeh Fiyatı (TL);Şişe Fiyatı\r\n" +
      "Kalecik Karası;Kavaklıdere;2021;Ankara;Kalecik Karası;145,50;1.250,00\r\n" +
      "Öküzgözü;Turasan;2020;Elazığ;Öküzgözü;;890\r\n";
    const items = parser().parse(csv);
    expect(items).toEqual([
      {
        name: "Kalecik Karası",
        producer: "Kavaklıdere",
        vintage: "2021",
        region: "Ankara",
        grape_variety: "Kalecik Karası",
        by_glass_price: 145.5,
        bottle_price: 1250,
        raw_text:
          "Kalecik Karası;Kavaklıdere;2021;Ankara;Kalecik Karası;145,50;1.250,00",
      },
      expect.objectContaining({ name: "Öküzgözü", bottle_price: 890 }),
    ]);
  });

  it("reads a tab file with 'Bottle Price' and 'By Glass'", () => {
    const tab = parser().parse(
      "Name\tBottle Price\tBy Glass\nRioja\t120\t18.50\n",
    );
    expect(tab).toEqual([
      {
        name: "Rioja",
        bottle_price: 120,
        by_glass_price: 18.5,
        raw_text: "Rioja\t120\t18.50",
      },
    ]);
  });

  it("keeps RFC 4180 quoting: a delimiter, a doubled quote and a line break inside a cell", () => {
    const csv =
      "Name;Producer;Bottle\r\n" +
      '"Château ""Le Pin""; Pomerol";"Ets. Thienpont\r\nBordeaux";"2.400,00"\r\n' +
      "Sancerre;Vacheron;65\r\n";
    const items = parser().parse(csv);
    expect(items[0].name).toBe('Château "Le Pin"; Pomerol');
    expect(items[0].producer).toBe("Ets. Thienpont\r\nBordeaux");
    expect(items[0].bottle_price).toBe(2400);
    expect(items[1]).toMatchObject({
      name: "Sancerre",
      producer: "Vacheron",
      bottle_price: 65,
    });
    expect(items).toHaveLength(2);
  });

  it("gives a price with two readings NO amount, keeps the row, and says which cell", () => {
    const report = parser().read(
      "Name;Şişe Fiyatı;Kadeh\nBoğazkere;1.250;1,250\n",
    );
    expect(report.items).toEqual([
      { name: "Boğazkere", raw_text: "Boğazkere;1.250;1,250" },
    ]);
    expect(report.issues).toEqual([
      { row: 2, reason: "two_readings", field: "bottle_price", raw: "1.250" },
      { row: 2, reason: "two_readings", field: "by_glass_price", raw: "1,250" },
    ]);
  });

  it("reads `₺450` as 450 and keeps the symbol in the raw row", () => {
    const [item] = parser().parse("Name,Bottle\nRakı,₺450\n");
    expect(item.bottle_price).toBe(450);
    expect(item.raw_text).toBe("Rakı,₺450");
  });

  it("returns row-level issues, counting rows across a quoted line break", () => {
    // A bare Fiyat (price) column is read as the line's price, and that is said once (r111 menu-r111-1).
    expect(parser().read('Name;Fiyat\n"Two\nlines";10\n;45\n')).toEqual({
      items: [{ name: "Two\nlines", bottle_price: 10, raw_text: '"Two\nlines";10' }],
      issues: [
        { row: 1, reason: "price_column_read_as_bottle", raw: "Fiyat" },
        { row: 4, reason: "no_name" },
      ],
    });
    // r110 menu-r110-5: the columns no field takes are said too, before the refusal.
    expect(parser().read("Cost;Supplier\n12;Metro\n")).toEqual({
      items: [],
      issues: [
        { row: 1, reason: "column_not_read", raw: "Cost" },
        { row: 1, reason: "column_not_read", raw: "Supplier" },
        { row: 1, reason: "no_name_column" },
      ],
    });
  });
});

describe("CsvParserService.read: notes", () => {
  it("reads a lone bare Price / Fiyat column as each line's price, and says so once", () => {
    const { items, issues } = parser().read("Ad;Fiyat (TL)\nNarince;450\nKalecik;380\n");
    expect(items).toEqual([
      { name: "Narince", bottle_price: 450, raw_text: "Narince;450" },
      { name: "Kalecik", bottle_price: 380, raw_text: "Kalecik;380" },
    ]);
    expect(issues).toEqual([
      { row: 1, reason: "price_column_read_as_bottle", raw: "Fiyat (TL)" },
    ]);
  });
});

describe("CsvParserService.parseExcel", () => {
  const xlsx = async (rows: unknown[][]): Promise<string> => {
    const ExcelJS = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Menu");
    rows.forEach((r) => ws.addRow(r));
    return Buffer.from(await wb.xlsx.writeBuffer()).toString("base64");
  };

  it("refuses an old .xls workbook in words, not with an empty read", async () => {
    const ole2 = Buffer.concat([
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
      Buffer.alloc(504),
    ]).toString("base64");
    const read = parser().parseExcel(ole2);
    await expect(read).rejects.toBeInstanceOf(BadRequestException);
    await expect(read).rejects.toThrow(/older Excel file \(\.xls\)/);
  });

  it("reads rich text as its plain text, a formula as its cached result, and an error cell as empty with a note", async () => {
    const { items, issues } = await parser().readExcel(
      await xlsx([
        [{ richText: [{ text: "Şarap " }, { text: "Adı", font: { bold: true } }] }, "Şişe Fiyatı", "Kadeh Fiyatı"],
        [
          { richText: [{ text: "Kalecik ", font: { bold: true } }, { text: "Karası" }] },
          { formula: "60+60", result: 120 },
          { formula: "VLOOKUP(A2,X:Y,2,0)", result: { error: "#N/A" } },
        ],
        ["Emir", { error: "#REF!" }, 90],
      ]),
    );
    expect(items).toEqual([
      { name: "Kalecik Karası", bottle_price: 120, raw_text: "Kalecik Karası,120," },
      { name: "Emir", by_glass_price: 90, raw_text: "Emir,,90" },
    ]);
    expect(JSON.stringify(items)).not.toContain("[object Object]");
    expect(issues).toEqual([
      { row: 2, reason: "cell_error", field: "by_glass_price", raw: "#N/A" },
      { row: 3, reason: "cell_error", field: "bottle_price", raw: "#REF!" },
    ]);
  });

  it("leaves a date cell past the calendar blank with a note, and still reads the file", async () => {
    const ExcelJS = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Menu");
    ws.addRow(["name", "vintage"]);
    ws.addRow(["A", 1e12]);
    ws.getCell("B2").numFmt = "dd/mm/yyyy";
    const file = Buffer.from(await wb.xlsx.writeBuffer()).toString("base64");

    const { items, issues } = await parser().readExcel(file);
    expect(items).toEqual([{ name: "A", raw_text: "A," }]);
    expect(issues).toEqual([
      { row: 2, reason: "cell_error", field: "vintage", raw: "Invalid Date" },
    ]);
  });

  it("maps Turkish headers, takes a stored number as is, reads a text price, and sets the raw row", async () => {
    const items = await parser().parseExcel(
      await xlsx([
        ["Şarap", "Üretici", "Şişe Fiyatı", "Kadeh Fiyatı"],
        ["Narince", "Kayra", 1.125, "145,50"],
        ["Emir", "Kocabağ", "1.250", 90],
      ]),
    );
    expect(items).toEqual([
      {
        name: "Narince",
        producer: "Kayra",
        bottle_price: 1.125,
        by_glass_price: 145.5,
        raw_text: "Narince,Kayra,1.125,145,50",
      },
      {
        name: "Emir",
        producer: "Kocabağ",
        by_glass_price: 90,
        raw_text: "Emir,Kocabağ,1.250,90",
      },
    ]);
  });
});

describe("CsvParserService: a quote that never closes loses one line, not the rest of the file", () => {
  it("keeps every line after a lone opening quote", () => {
    const items = parse(
      'Name,Bottle\nRioja,120\n"Dom Perignon,900\nSancerre,40\nBarolo,85\nChablis,60\n',
    );
    expect(items.map((i) => i.name)).toEqual([
      "Rioja",
      "Dom Perignon,900",
      "Sancerre",
      "Barolo",
      "Chablis",
    ]);
    expect(items.slice(2).map((i) => i.bottle_price)).toEqual([40, 85, 60]);
  });

  it("still joins a quoted cell that does close across lines", () => {
    const items = parse('Name,Bottle\n"Two\nLines",50\nBarolo,85\n');
    expect(items.map((i) => i.name)).toEqual(["Two\nLines", "Barolo"]);
  });
});

describe("CsvParserService.read: a row wider than the header", () => {
  it("leaves both prices blank and says so when an unquoted decimal comma adds a cell", () => {
    const { items, issues } = parser().read("Name,Glass,Bottle\nKalecik,12,50,60\n");
    expect(items).toEqual([{ name: "Kalecik", raw_text: "Kalecik,12,50,60" }]);
    expect(issues).toEqual([
      { row: 2, reason: "more_cells_than_header", raw: "Kalecik,12,50,60" },
    ]);
  });

  it("does not read 62 as the bottle price from 62,50 under a Bottle header", () => {
    const { items, issues } = parser().read("Name,Bottle\nKalecik,62,50");
    expect(items[0].bottle_price).toBeUndefined();
    expect(issues.map((i) => i.reason)).toEqual(["more_cells_than_header"]);
  });

  it("still reads a row that fits, and a trailing empty cell is not a wider row", () => {
    const { items, issues } = parser().read("Name,Bottle\nA,50,\nB,\"62,50\"\n");
    expect(items.map((i) => i.bottle_price)).toEqual([50, 62.5]);
    expect(issues).toEqual([]);
  });
});

describe("CsvParserService.read: price headers with a size or a bracket", () => {
  it("reads Bottle 75cl and Glass 125ml as the bottle and glass prices", () => {
    const { items, issues } = parser().read(
      "Name;Bottle 75cl;Glass 125ml\nRioja;120;18\n",
    );
    expect(items[0]).toMatchObject({ bottle_price: 120, by_glass_price: 18 });
    expect(issues).toEqual([]);
  });

  it("takes the kind from a bracket on a bare Fiyat header", () => {
    const { items, issues } = parser().read(
      "Ad;Fiyat (\u015ei\u015fe);Fiyat (Kadeh)\nNarince;450;90\n",
    );
    expect(items[0]).toMatchObject({ bottle_price: 450, by_glass_price: 90 });
    expect(issues).toEqual([]);
  });

  it("says a price header it cannot place was not read", () => {
    const { items, issues } = parser().read("Name,Bottle Size,Glass Type\nRioja,75,red\n");
    expect(items[0].bottle_price).toBeUndefined();
    expect(issues).toEqual([
      { row: 1, reason: "price_column_not_read", raw: "Bottle Size" },
      { row: 1, reason: "price_column_not_read", raw: "Glass Type" },
    ]);
  });
});

describe("CsvParserService.read: negative prices and unclosed quotes are said", () => {
  it("notes a negative price in text, and never reads its absolute value", () => {
    const { items, issues } = parser().read("Name,Bottle\nA,-45\n");
    expect(items[0].bottle_price).toBeUndefined();
    expect(issues).toEqual([
      { row: 2, reason: "negative", field: "bottle_price", raw: "-45" },
    ]);
  });

  it("notes a stored negative number in a workbook instead of dropping it", async () => {
    const ExcelJS = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Menu");
    ws.addRow(["Name", "Bottle"]);
    ws.addRow(["A", -45]);
    const b64 = Buffer.from(await wb.xlsx.writeBuffer()).toString("base64");
    const { items, issues } = await parser().readExcel(b64);
    expect(items[0].bottle_price).toBeUndefined();
    expect(issues).toEqual([
      { row: 2, reason: "negative", field: "bottle_price", raw: "-45" },
    ]);
  });

  it("keeps five lines and notes the row where a quote never closed", () => {
    const { items, issues } = parser().read(
      'Name,Bottle\nRioja,120\n"Dom Perignon,900\nSancerre,40\nBarolo,85\nChablis,60\n',
    );
    expect(items).toHaveLength(5);
    expect(issues).toEqual([{ row: 3, reason: "unclosed_quote" }]);
  });
});

describe("CsvParserService.read: a kitchen sheet's Section and Dish (r110 menu-r110-5)", () => {
  it("'Name,Section,Price' keeps the Section as the line's category", () => {
    const { items } = parser().read("Name,Section,Price\r\nMercimek,Soups,90\r\n");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ name: "Mercimek", category: "Soups" });
  });
});

// r111 menu-r111-1 (r110 WALK F2): #1418 read a bare Price, #2596 read Section and Dish, and the two could not
// merge, so 'Name,Section,Price' kept its section and set no price. The bare-Price read is ported onto readHeader.
describe("CsvParserService.read: a bare Price column is the line's price (r111 menu-r111-1)", () => {
  it("'Name,Section,Price' keeps the section AND the price, said once, not as unread", () => {
    const { items, issues } = parser().read("Name,Section,Price\r\nMercimek,Soups,90\r\nAdana,Mains,380\r\n");
    expect(items.map((i) => [i.name, i.category, i.bottle_price])).toEqual([
      ["Mercimek", "Soups", 90],
      ["Adana", "Mains", 380],
    ]);
    expect(issues).toEqual([{ row: 1, reason: "price_column_read_as_bottle", raw: "Price" }]);
  });

  it("a Dish sheet's bare Price is the dish's price", () => {
    const { items } = parser().read("Section,Dish,Price\r\nMezes,Haydari,120\r\n");
    expect(items[0]).toMatchObject({ name: "Haydari", bottle_price: 120 });
    expect((items[0] as any).kitchen_line).toBe(true);
  });

  it("a Turkish comma-decimal sheet reads its bare Fiyat to the cent", () => {
    const { items, issues } = parser().read("Yemek;Bölüm;Fiyat\r\nMercimek çorbası;Çorbalar;180,50\r\nKuzu tandır;Ana Yemekler;1.250,00\r\n");
    expect(items.map((i) => i.bottle_price)).toEqual([180.5, 1250]);
    expect(issues).toEqual([{ row: 1, reason: "price_column_read_as_bottle", raw: "Fiyat" }]);
  });

  it("a glass column beside the bare Price stays the glass price", () => {
    const { items, issues } = parser().read("Name,Glass,Price\r\nRioja,12,48\r\n");
    expect(items[0]).toMatchObject({ by_glass_price: 12, bottle_price: 48 });
    expect(issues).toEqual([{ row: 1, reason: "price_column_read_as_bottle", raw: "Price" }]);
  });

  it("beside a named bottle column the bare Price is not read, never mixed in", () => {
    const { items, issues } = parser().read("Name,Bottle,Price\r\nRioja,48,50\r\n");
    expect(items[0].bottle_price).toBe(48);
    expect(issues).toEqual([{ row: 1, reason: "price_column_not_read", raw: "Price" }]);
  });

  it("only the first bare price column is read; a second, and any other unread column, are said as not read", () => {
    const { items, issues } = parser().read("Name,Price,Fiyat,Shelf\r\nRioja,48,1500,B2\r\n");
    expect(items[0].bottle_price).toBe(48);
    expect(issues).toEqual([
      { row: 1, reason: "price_column_read_as_bottle", raw: "Price" },
      { row: 1, reason: "price_column_not_read", raw: "Fiyat" },
      { row: 1, reason: "column_not_read", raw: "Shelf" },
    ]);
  });

  it("a price header that names something else (Market price, Bottle Size) is not a bare price", () => {
    const { items, issues } = parser().read("Name,Market price,Bottle Size\r\nRioja,40,75\r\n");
    expect(items[0].bottle_price).toBeUndefined();
    expect(issues.map((i) => i.reason)).not.toContain("price_column_read_as_bottle");
  });

  it("a price header qualified in brackets (Fiyat (Alış), Price (cost)) is not the sale price, never read as the bottle", () => {
    const tr = parser().read("Name;Fiyat (Alış);Fiyat (Satış)\r\nRakı;300;450\r\n");
    expect(tr.items[0].bottle_price).toBeUndefined();
    expect(tr.issues.map((i) => i.reason)).not.toContain("price_column_read_as_bottle");
    expect(tr.issues.filter((i) => i.reason === "price_column_not_read").map((i) => i.raw)).toEqual(["Fiyat (Alış)", "Fiyat (Satış)"]);
    const en = parser().read("Name,Price (cost),Price (menu)\r\nRioja,30,48\r\n");
    expect(en.items[0].bottle_price).toBeUndefined();
    expect(en.issues.map((i) => i.reason)).not.toContain("price_column_read_as_bottle");
  });

  it("a currency in brackets still leaves the price bare: Fiyat (TL) is the line's price", () => {
    const { items, issues } = parser().read("Ad;Fiyat (TL)\r\nNarince;450\r\n");
    expect(items[0].bottle_price).toBe(450);
    expect(issues).toEqual([{ row: 1, reason: "price_column_read_as_bottle", raw: "Fiyat (TL)" }]);
  });

  it("an .xlsx sheet's bare Price is read the same way", async () => {
    const ExcelJS = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Menu");
    ws.addRow(["Name", "Section", "Price"]);
    ws.addRow(["Mercimek", "Soups", 90]);
    const { items, issues } = await parser().readExcel(Buffer.from(await wb.xlsx.writeBuffer()).toString("base64"));
    expect(items[0]).toMatchObject({ name: "Mercimek", category: "Soups", bottle_price: 90 });
    expect(issues).toEqual([{ row: 1, reason: "price_column_read_as_bottle", raw: "Price" }]);
  });

  it("the exported sheet, written with decimal commas, still reads back with no note (DD-r105-17)", () => {
    const header = "name;producer;vintage;region;grape_variety;category;by_glass_price;bottle_price";
    const { items, issues } = parser().read(`${header}\r\nOpus One;Opus;2019;Napa;Cabernet;Reds;15,50;64,25\r\n`);
    expect(issues).toEqual([]);
    expect(items[0]).toMatchObject({ by_glass_price: 15.5, bottle_price: 64.25 });
  });

  it("'Section,Dish,Price' reads: Dish is the name, Section the category", () => {
    const { items, issues } = parser().read("Section,Dish,Price\r\nMezes,Haydari,120\r\nMains,Adana,380\r\n");
    expect(items.map((i) => i.name)).toEqual(["Haydari", "Adana"]);
    // A section the reader knows as kitchen (KITCHEN_HINTS: meze, mains; #2277) is kept as the category, else "food".
    expect(["food", "Mezes"]).toContain(items[0].category);
    expect(["food", "Mains"]).toContain(items[1].category);
    expect(issues.map((i) => i.reason)).not.toContain("no_name_column");
  });

  it("'Dish,Price' reads, and a Turkish 'Bölüm;Yemek' sheet too", () => {
    expect(parser().read("Dish,Price\r\nHaydari,120\r\n").items.map((i) => i.name)).toEqual(["Haydari"]);
    const tr = parser().read("Bölüm;Yemek;Kadeh Fiyatı\r\nMezeler;Haydari;120\r\n");
    expect(tr.items[0]).toMatchObject({ name: "Haydari", category: "food", by_glass_price: 120 });
  });

  it("a named column no field takes is said, never dropped in silence; a blank header is no column", () => {
    // "Cellar bin": a header no field takes ("Notes" and "Allergens" are read as printed marks, r108 menu-g10).
    const { items, issues } = parser().read("Name,Cellar bin,,Bottle\r\nOpus One,B7,,64\r\n");
    expect(items[0]).toMatchObject({ name: "Opus One", bottle_price: 64 });
    expect(issues).toEqual([{ row: 1, reason: "column_not_read", raw: "Cellar bin" }]);
  });

  it("the sheet the menu exports reads back with no note (DD-r105-17 round trip unchanged)", () => {
    const header = "name,producer,vintage,region,grape_variety,category,by_glass_price,bottle_price";
    const { items, issues } = parser().read(`${header}\r\nOpus One,Opus,2019,Napa,Cabernet,Reds,15,64\r\n`);
    expect(issues).toEqual([]);
    expect(items[0]).toMatchObject({ name: "Opus One", category: "Reds", by_glass_price: 15, bottle_price: 64 });
  });

  // r110 review R2: HINT_WORDS reads none of Çorbalar, Mezeler, Ana Yemekler, Tatlılar or Main, so a Yemek sheet
  // was sent to the library as bottles and, once current, seeded into the house's inventory and price.
  it("a Yemek / Dish sheet's lines are kitchen lines, whatever their section is called", () => {
    const { items } = parser().read("Yemek,Bölüm,Fiyat\r\nMercimek çorbası,Çorbalar,180\r\nBaklava,Tatlılar,150\r\nAdana,Main,380\r\n");
    expect(items.map((i) => [i.name, i.category, (i as any).kitchen_line])).toEqual([
      ["Mercimek çorbası", "food", true],
      ["Baklava", "food", true],
      ["Adana", "food", true],
    ]);
  });

  it("a section that already reads as kitchen is kept; a row with no section is food", () => {
    const { items } = parser().read("Dish,Section,Bottle\r\nTiramisu,Desserts,9\r\nBread,,3\r\n");
    expect(items.map((i) => [i.category, (i as any).kitchen_line])).toEqual([
      ["Desserts", true],
      ["food", true],
    ]);
  });

  it("a Name sheet is not marked: its lines stay as the sheet says", () => {
    const { items } = parser().read("Name,Section,Bottle\r\nOpus One,Reds,64\r\n");
    expect(items[0].category).toBe("Reds");
    expect(items[0]).not.toHaveProperty("kitchen_line");
  });

  it("an .xlsx Yemek sheet reads the same way", async () => {
    const ExcelJS = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Menu");
    ws.addRow(["Yemek", "Bölüm", "Şişe Fiyatı"]);
    ws.addRow(["Mercimek çorbası", "Çorbalar", 180]);
    const base64 = Buffer.from(await wb.xlsx.writeBuffer()).toString("base64");
    const items = await parser().parseExcel(base64);
    expect(items[0]).toMatchObject({ name: "Mercimek çorbası", category: "food", kitchen_line: true, bottle_price: 180 });
  });
});
