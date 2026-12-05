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
        // The glass header names TL; the unmarked bottle cell is in the line's money (r40 N1).
        currency: "TL",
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

  it("does not make a discount row's minus price a line: the row keeps no price and says why", () => {
    const report = parser().read("Name;Bottle\nİndirim;-10\nBoğazkere;45,-\n");
    expect(report.items).toEqual([
      { name: "İndirim", raw_text: "İndirim;-10" },
      { name: "Boğazkere", bottle_price: 45, raw_text: "Boğazkere;45,-" },
    ]);
    expect(report.issues).toEqual([
      { row: 2, reason: "negative", field: "bottle_price", raw: "-10" },
    ]);
  });

  it("reads `₺450` as 450 and keeps the symbol in the raw row", () => {
    const [item] = parser().parse("Name,Bottle\nRakı,₺450\n");
    expect(item.bottle_price).toBe(450);
    expect(item.raw_text).toBe("Rakı,₺450");
  });

  it("returns row-level issues, counting rows across a quoted line break", () => {
    // A bare Fiyat (price) column is read as the bottle price, and that is said (r28 G8).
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
  // r28 G8: a menu sheet with one price column read every line unpriced.
  it("reads a bare Price / Fiyat column as each line's one price (the bottle price), and says so once", () => {
    const { items, issues } = parser().read("Ad;Fiyat (TL)\nNarince;450\nMercimek Çorbası;85,50\n");
    expect(items).toEqual([
      { name: "Narince", bottle_price: 450, currency: "TL", raw_text: "Narince;450" },
      { name: "Mercimek Çorbası", bottle_price: 85.5, currency: "TL", raw_text: "Mercimek Çorbası;85,50" },
    ]);
    expect(issues).toEqual([
      { row: 1, reason: "price_column_read_as_bottle", raw: "Fiyat (TL)" },
    ]);
    expect(parser().read("Name,Price\nEfes,90\n").items).toEqual([{ name: "Efes", bottle_price: 90, raw_text: "Efes,90" }]);
  });

  it("keeps a glass column as the glass price beside a bare price column", () => {
    const { items } = parser().read("Name;Glass;Price\nChianti;12;48\n");
    expect(items).toEqual([{ name: "Chianti", by_glass_price: 12, bottle_price: 48, raw_text: "Chianti;12;48" }]);
  });

  it("never reads a bare price over a named bottle column, and says the bare one was not read", () => {
    const { items, issues } = parser().read("Name;Price;Bottle\nChianti;12;48\nSoave;9;\n");
    expect(items).toEqual([
      { name: "Chianti", bottle_price: 48, raw_text: "Chianti;12;48" },
      { name: "Soave", raw_text: "Soave;9;" },
    ]);
    expect(issues).toEqual([{ row: 1, reason: "price_column_not_read", raw: "Price" }]);
  });

  it("reads only the first of two bare price columns", () => {
    const { items, issues } = parser().read("Name;Price;Fiyat\nRakı;;450\nEfes;90;80\n");
    expect(items).toEqual([
      { name: "Rakı", raw_text: "Rakı;;450" },
      { name: "Efes", bottle_price: 90, raw_text: "Efes;90;80" },
    ]);
    expect(issues).toEqual([
      { row: 1, reason: "price_column_read_as_bottle", raw: "Price" },
      { row: 1, reason: "price_column_not_read", raw: "Fiyat" },
    ]);
  });

  it("a bare price with two readings is left blank and said, like any price", () => {
    const { items, issues } = parser().read("Name;Price\nRakı;1.250\n");
    expect(items).toEqual([{ name: "Rakı", raw_text: "Rakı;1.250" }]);
    expect(issues).toEqual([
      { row: 1, reason: "price_column_read_as_bottle", raw: "Price" },
      { row: 2, reason: "two_readings", field: "bottle_price", raw: "1.250" },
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

  it("reads a workbook's bare Fiyat column as the bottle price, a stored number as it is (r28 G8)", async () => {
    const { items, issues } = await parser().readExcel(await xlsx([["Ürün", "Fiyat"], ["Künefe", 140], ["Ayran", "35,50"]]));
    expect(items.map((i) => [i.name, i.bottle_price])).toEqual([
      ["Künefe", 140],
      ["Ayran", 35.5],
    ]);
    expect(issues).toEqual([{ row: 1, reason: "price_column_read_as_bottle", raw: "Fiyat" }]);
  });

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

  it("says a stored number below zero was left out, as it says a typed minus", async () => {
    const report = await parser().readExcel(
      await xlsx([
        ["Name", "Bottle"],
        ["İndirim", -10],
        ["Narince", 120],
      ]),
    );
    expect(report.items.map((i) => i.bottle_price)).toEqual([undefined, 120]);
    expect(report.issues).toEqual([
      { row: 2, reason: "negative", field: "bottle_price", raw: "-10" },
    ]);
  });

  it("says a stored number too big or too fine for a price was left out, as it says a typed one", async () => {
    const report = await parser().readExcel(
      await xlsx([
        ["Name", "Bottle"],
        ["Huge", 100000000],
        ["Fine", 45.5555],
        ["Narince", 120],
      ]),
    );
    expect(report.items.map((i) => i.bottle_price)).toEqual([undefined, undefined, 120]);
    expect(report.issues).toEqual([
      { row: 2, reason: "too_large", field: "bottle_price", raw: "100000000" },
      { row: 3, reason: "too_precise", field: "bottle_price", raw: "45.5555" },
    ]);
  });

  it("maps Turkish headers, takes a stored number as is, reads a text price, and sets the raw row", async () => {
    const items = await parser().parseExcel(
      await xlsx([
        ["Şarap", "Üretici", "Şişe Fiyatı", "Kadeh Fiyatı"],
        ["Narince", "Kayra", 1250, "145,50"],
        ["Emir", "Kocabağ", "1.250", 90],
      ]),
    );
    expect(items).toEqual([
      {
        name: "Narince",
        producer: "Kayra",
        bottle_price: 1250,
        by_glass_price: 145.5,
        raw_text: "Narince,Kayra,1250,145,50",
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

describe("CsvParserService: the money a file prices a line in (r40, r36 N1)", () => {
  it("names a cell's own money on the line, and reads the number as before", () => {
    const [chianti, soave] = parser().parse("Name,Bottle,Glass\nChianti,€48,€12\nSoave,40,\n");
    expect(chianti).toEqual({ name: "Chianti", bottle_price: 48, by_glass_price: 12, currency: "€", raw_text: "Chianti,€48,€12" });
    // A line that names no money carries no currency: it is the house's, as before.
    expect(soave).toEqual({ name: "Soave", bottle_price: 40, raw_text: "Soave,40," });
  });

  it("names a header's money for every unmarked cell under it; a cell's own mark comes first", () => {
    const items = parser().parse("Ad;Şişe Fiyatı (EUR)\nBarolo;64\nRakı;₺450\n");
    expect(items.map((i) => [i.name, i.bottle_price, i.currency])).toEqual([
      ["Barolo", 64, "EUR"],
      ["Rakı", 450, "₺"],
    ]);
  });

  it("keeps a price in another money in also_priced, never in the line's own prices", () => {
    // Two bottle columns: before, the second was passed over without a word.
    const [line] = parser().parse("Ad;Şişe (TL);Bottle (EUR)\nBrunello;3.250,00;95\n");
    expect(line).toEqual({
      name: "Brunello",
      bottle_price: 3250,
      currency: "TL",
      also_priced: [{ currency: "EUR", bottle_price: 95 }],
      raw_text: "Brunello;3.250,00;95",
    });
    // A glass in euros beside a bottle in lira: each keeps its own money.
    const [mixed] = parser().parse("Ad;Kadeh (EUR);Şişe (TL)\nSoave;9;1.200,00\n");
    expect(mixed).toEqual(
      expect.objectContaining({ by_glass_price: 9, currency: "EUR", also_priced: [{ currency: "TL", bottle_price: 1200 }] }),
    );
    expect(mixed.bottle_price).toBeUndefined();
    // A third bottle column in a money already kept aside: the first of that money stands.
    const [three] = parser().parse("Ad;Şişe (TL);Bottle (EUR);Bottle (€)\nBrunello;3.250,00;95;99\n");
    expect(three.also_priced).toEqual([{ currency: "EUR", bottle_price: 95 }]);
    // Two name columns: the first is the line's name, as before.
    expect(parser().parse("Name,Item,Bottle\nBarolo,Wine 7,64\n")[0].name).toBe("Barolo");
    // Two columns in the same money: the second is passed over, as before.
    const [same] = parser().parse("Ad;Şişe (TL);Şişe (₺)\nSoave;1.200,00;1.300,00\n");
    expect(same).toEqual({ name: "Soave", bottle_price: 1200, currency: "TL", raw_text: "Soave;1.200,00;1.300,00" });
  });

  it("never splits a family mark from a code it may name", () => {
    const [line] = parser().parse("Name,Bottle ($),Glass (USD)\nMerlot,40,9\n");
    expect(line).toEqual({ name: "Merlot", bottle_price: 40, by_glass_price: 9, currency: "$", raw_text: "Merlot,40,9" });
  });

  it("says a second-money cell it cannot read, like any price", () => {
    const { items, issues } = parser().read("Ad;Şişe (TL);Bottle (EUR)\nBrunello;3.250,00;12 / 15\n");
    expect(items[0].also_priced).toBeUndefined();
    expect(issues).toEqual([{ row: 2, reason: "two_readings", field: "bottle_price", raw: "12 / 15" }]);
  });

  it("reads an Excel cell's money from its number format, before the header's", async () => {
    const ExcelJS = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Menu");
    ws.addRow(["Ürün", "Fiyat (TL)", "Kadeh"]);
    ws.addRow(["Chianti", 48, 12]);
    ws.addRow(["Narince", 1250, null]);
    ws.getCell("B2").numFmt = "[$€-x-euro2] #,##0.00";
    ws.getCell("C2").numFmt = "[$€-x-euro2] #,##0.00";
    const { items } = await parser().readExcel(Buffer.from(await wb.xlsx.writeBuffer()).toString("base64"));
    expect(items.map((i) => [i.name, i.bottle_price, i.by_glass_price, i.currency])).toEqual([
      ["Chianti", 48, 12, "€"],
      ["Narince", 1250, undefined, "TL"],
    ]);
  });

  describe("a workbook of several sheets", () => {
    const book = async (
      sheets: Array<{ name: string; rows: unknown[][]; state?: "visible" | "hidden" }>,
    ): Promise<string> => {
      const ExcelJS = await import("exceljs");
      const wb = new ExcelJS.Workbook();
      for (const sh of sheets) {
        const ws = wb.addWorksheet(sh.name);
        sh.rows.forEach((r) => ws.addRow(r));
        if (sh.state) ws.state = sh.state;
      }
      return Buffer.from(await wb.xlsx.writeBuffer()).toString("base64");
    };

    it("reads every visible sheet, in order, and names the sheet of a note", async () => {
      const { items, issues } = await parser().readExcel(
        await book([
          { name: "Wines", rows: [["Name", "Bottle price"], ["Chianti", 48]] },
          { name: "Cocktails", rows: [["Name", "Bottle price"], ["Negroni", "1.250"], ["Spritz", 12]] },
        ]),
      );
      expect(items.map((i) => [i.name, i.bottle_price])).toEqual([
        ["Chianti", 48],
        ["Negroni", undefined],
        ["Spritz", 12],
      ]);
      expect(issues).toEqual([
        { row: 2, reason: "two_readings", field: "bottle_price", raw: "1.250", sheet: "Cocktails" },
      ]);
    });

    it("says a sheet with no name column, by its sheet, and still reads the others", async () => {
      const { items, issues } = await parser().readExcel(
        await book([
          { name: "Read me", rows: [["Notes", "More"], ["call us", "soon"]] },
          { name: "Wines", rows: [["Name", "Bottle price"], ["Chianti", 48]] },
        ]),
      );
      expect(items.map((i) => i.name)).toEqual(["Chianti"]);
      // The refusal is what this pins. The columns no field takes may be said first (#2596 says them before the
      // refusal), so only the no_name_column note is compared, not the whole list.
      expect(issues.filter((i) => i.reason === "no_name_column")).toEqual([{ row: 1, reason: "no_name_column", sheet: "Read me" }]);
      expect(issues.every((i) => i.sheet === "Read me")).toBe(true);
    });

    it("leaves a hidden sheet out, and names no sheet when only one is read", async () => {
      const { items, issues } = await parser().readExcel(
        await book([
          { name: "Wines", rows: [["Name", "Price"], ["Chianti", 48]] },
          { name: "Old", rows: [["Name", "Price"], ["Gone", 1]], state: "hidden" },
        ]),
      );
      expect(items.map((i) => i.name)).toEqual(["Chianti"]);
      expect(issues).toEqual([{ row: 1, reason: "price_column_read_as_bottle", raw: "Price" }]);
    });

    it("reads a workbook whose only sheet is hidden", async () => {
      const { items } = await parser().readExcel(
        await book([{ name: "Wines", rows: [["Name", "Bottle price"], ["Chianti", 48]], state: "hidden" }]),
      );
      expect(items.map((i) => i.name)).toEqual(["Chianti"]);
    });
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
    expect(items.map((i) => [i.name, i.category])).toEqual([
      // A section that reads as kitchen (KITCHEN_HINTS: meze, mains) is kept as the category; else "food".
      ["Haydari", "Mezes"],
      ["Adana", "Mains"],
    ]);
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
