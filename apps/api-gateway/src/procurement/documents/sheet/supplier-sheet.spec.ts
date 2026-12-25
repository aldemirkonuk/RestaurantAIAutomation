import { zipOf } from "../efatura/test-zip.fixture";
import { readSupplierSheet } from "./supplier-sheet";

const csv = async (text: string | Buffer, name = "liste.csv") =>
  readSupplierSheet(Buffer.isBuffer(text) ? text : Buffer.from(text, "utf8"), name, null);
const doc = async (text: string | Buffer, name?: string) => {
  const r = await csv(text, name);
  if (r.kind !== "read") throw new Error(`not read: ${JSON.stringify(r)}`);
  return r.doc;
};
const xlsx = async (fill: (wb: any) => void) => {
  const ExcelJS = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  fill(wb);
  return readSupplierSheet(Buffer.from(await wb.xlsx.writeBuffer()), "liste.xlsx", null);
};

const TR = [
  "Ürün Kodu;Ürün Adı;Miktar;Birim;Birim Fiyat (TL);Tutar",
  "KV-01;Kavaklıdere Öküzgözü 75cl;12;şişe;1.234,50;14.814,00",
  "DL-02;Doluca Kav 75cl;2;koli;900,00;1.800,00",
  ";Ara Toplam;;;;16.614,00",
  ";KDV %20;;;;3.322,80",
  ";Genel Toplam;;;;19.936,80",
].join("\r\n");

describe("a Turkish CSV", () => {
  it("is read with its semicolons, BOM and 1.234,56 figures, and adds up", async () => {
    const d = await doc(`\uFEFF${TR}`);
    expect(d.docType).toBe("portal_export");
    expect(d.extractionModel).toBeNull();
    expect(d.lines).toHaveLength(2);
    expect(d.lines[0]).toMatchObject({
      vendorSku: "KV-01",
      description: "Kavaklıdere Öküzgözü 75cl",
      qty: 12,
      uom: "bottle",
      unitPrice: 1234.5,
      lineTotal: 14814,
      printed: { unitPrice: "1.234,50" },
    });
    expect(d.lines[1].uom).toBe("case");
    expect(d).toMatchObject({ currency: "TRY", subtotal: 16614, tax: 3322.8, total: 19936.8, tiesOut: true, warnings: [] });
  });

  it("is read when Excel saved it as windows-1254", async () => {
    // ş = 0xFE, ı = 0xFD, İ = 0xDD in windows-1254.
    const text = Buffer.concat([
      Buffer.from("Ürün Adı;Fiyat\r\nŞiraz;100,00\r\n".replace(/ı/g, "\u00fd").replace(/Ş/g, "\u00de"), "latin1"),
    ]);
    const d = await doc(text);
    expect(d.lines[0].description).toBe("Şiraz");
    expect(d.lines[0].unitPrice).toBe(100);
  });

  it("without a quantity column is a price list, with no quantity said to be missing", async () => {
    const d = await doc("Malzeme;Hacim;Liste Fiyatı\nRakı;70 cl;1.250\nVotka;0,7 L;980\n");
    expect(d.docType).toBe("price_list");
    // Only a list that writes decimals with a comma is separated by ";".
    expect(d.lines.map((l) => [l.unitPrice, l.formatMl, l.unreadQty])).toEqual([
      [1250, 700, true],
      [980, 700, true],
    ]);
    expect(d.warnings).toEqual([]);
  });
});

describe("an English CSV", () => {
  it("is read with commas and quoted figures", async () => {
    const d = await doc('Item No,Description,Qty,Unit,Unit Price,Amount\nA1,"Barolo, Riserva",12,btl,"$1,022.00","$12,264.00"\n');
    expect(d.lines[0]).toMatchObject({ vendorSku: "A1", description: "Barolo, Riserva", qty: 12, unitPrice: 1022, lineTotal: 12264 });
    // "$" is seven currencies: seen, never filed.
    expect(d.currency).toBe("");
    expect(d.currencySeen).toMatchObject({ code: null, asPrinted: "$" });
  });

  it("finds the column names below a title, and says what it did not read", async () => {
    const d = await doc("Acme Wines,,\nPrice list December,,\nProduct,Barcode,Price\nRED WINE,,\nBarolo,869,40.00\n");
    expect(d.lines.map((l) => l.description)).toEqual(["Barolo"]);
    expect(d.warnings).toEqual([
      "Columns not used: Barcode.",
      "Not read, above the table: Acme Wines; Price list December.",
      "Rows with no figures were taken as headings: RED WINE.",
    ]);
  });
});

describe("a figure the sheet does not settle", () => {
  it("is left empty and said, never chosen", async () => {
    const d = await doc("Product,Qty,Price\nBarolo,2,1.250\n");
    expect(d.lines[0].unitPrice).toBeNull();
    expect(d.warnings.join(" ")).toContain('the unit price is "1.250" in the sheet, which is not one number');
  });

  it("a blank or unreadable quantity is not a count of none", async () => {
    const d = await doc("Ürün;Miktar;Fiyat\nRakı;;100,00\nVotka;on;100,00\nCin;0;100,00\n");
    expect(d.lines.map((l) => [l.qty, l.unreadQty])).toEqual([[0, true], [0, true], [0, undefined]]);
    expect(d.fieldChecks?.map((c) => c.lineNo)).toEqual([1, 2]);
  });

  it("two currencies refuse the sheet in words", async () => {
    const r = await csv("Ürün;Fiyat;Para Birimi\nRakı;100,00;TL\nBarolo;20,00;EUR\n");
    expect(r).toMatchObject({ kind: "refused", reason: expect.stringContaining("more than one currency (TRY, EUR)") });
  });
});

describe("a sheet that is not ours to read", () => {
  it.each([
    ["two price columns", "Ürün;Fiyat;Net Fiyat\nRakı;100;90\n"],
    ["a discount column it cannot place", "Ürün;Fiyat;İskonto\nRakı;100;10\n"],
    ["prices with tax inside", "Ürün;Fiyat;KDV Dahil Fiyat\nRakı;100;120\n"],
    ["names it does not know", "A;B;C\n1;2;3\n"],
  ])("goes to the model as text: %s", async (_why, text) => {
    const r = await csv(text);
    expect(r.kind).toBe("unknown_columns");
    expect(r.kind === "unknown_columns" && r.text).toContain(" | ");
  });

  it("leaves every other file to its own reader", async () => {
    for (const [bytes, name] of [
      [Buffer.from("%PDF-1.7"), "fatura.pdf"],
      [Buffer.from("%PDF-1.7"), "fatura.csv"],
      [zipOf([{ name: "a.xml", data: "<Invoice/>" }]), "fatura.zip"],
      [Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]), "eski.xls"],
      [Buffer.from("ISA*00*"), "a.edi"],
    ] as Array<[Buffer, string]>)
      expect(await readSupplierSheet(bytes, name, null)).toEqual({ kind: "not_a_sheet" });
  });

  it("an empty one, or a zip that is no workbook, says so", async () => {
    expect(await csv("\n\n")).toMatchObject({ kind: "refused", reason: expect.stringContaining("empty") });
    expect(await readSupplierSheet(zipOf([{ name: "a.txt", data: "x" }]), "a.xlsx", null)).toMatchObject({ kind: "refused" });
  });
});

describe("an Excel workbook", () => {
  it("is read from its stored numbers, its formulas and the money its format shows", async () => {
    const r = await xlsx((wb) => {
      const s = wb.addWorksheet("Liste");
      s.addRow(["Ürün Adı", "Miktar", "Birim Fiyat", "Tutar", "KDV %"]);
      const row = s.addRow(["Şarap", 3, 1250.5, { formula: "B2*C2", result: 3751.5 }, 0.2]);
      row.getCell(3).numFmt = '#,##0.00 "₺"';
      row.getCell(5).numFmt = "0%";
      wb.addWorksheet("Notlar").addRow(["merhaba"]);
    });
    if (r.kind !== "read") throw new Error(JSON.stringify(r));
    expect(r.doc.lines[0]).toMatchObject({ qty: 3, unitPrice: 1250.5, lineTotal: 3751.5, vatRatePercent: 20 });
    expect(r.doc.currency).toBe("TRY");
    expect(r.doc.warnings).toEqual(['Only one sheet of this file was read ("Liste"). Send the others on their own: Notlar.']);
  });
});
