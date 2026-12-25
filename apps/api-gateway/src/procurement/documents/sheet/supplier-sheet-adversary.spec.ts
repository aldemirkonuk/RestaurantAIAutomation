import { zipOf } from "../efatura/test-zip.fixture";
import { readSupplierSheet } from "./supplier-sheet";

const read = (text: string | Buffer, name = "liste.csv") =>
  readSupplierSheet(Buffer.isBuffer(text) ? text : Buffer.from(text, "utf8"), name, null);
const doc = async (text: string | Buffer, name?: string) => {
  const r = await read(text, name);
  if (r.kind !== "read") throw new Error(`not read: ${JSON.stringify(r)}`);
  return r.doc;
};
const workbook = async (fill: (sheet: any) => void) => {
  const ExcelJS = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  fill(wb.addWorksheet("Liste"));
  return Buffer.from(await wb.xlsx.writeBuffer());
};
const HEAD = "Ürün;Miktar;Birim Fiyat (TL);Tutar\n";
const SARAP = "Şarap;2;100,00;200,00\n";

/** A workbook of one sheet, written by hand so its XML can say anything. */
const rawWorkbook = (sheetXml: string, extra: Array<{ name: string; data: string }> = []) => {
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return zipOf([
    { name: "_rels/.rels", data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: "xl/workbook.xml", data: `<workbook ${ns}><sheets><sheet name="Liste" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { name: "xl/_rels/workbook.xml.rels", data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>` },
    { name: "xl/worksheets/sheet1.xml", data: `<worksheet ${ns}>${sheetXml}</worksheet>` },
    ...extra,
  ]);
};
const s = (ref: string, v: string) => `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
const n = (ref: string, v: number) => `<c r="${ref}"><v>${v}</v></c>`;
const ROWS = `<row r="1">${s("A1", "Ürün")}${s("B1", "Miktar")}${s("C1", "Fiyat")}</row><row r="2">${s("A2", "Rakı")}${n("B2", 2)}${n("C2", 100)}</row>`;

describe("a file made to hurt the reader", () => {
  it("reads the hand-written workbook the next tests bend", async () => {
    expect((await doc(rawWorkbook(`<sheetData>${ROWS}</sheetData>`), "a.xlsx")).lines).toMatchObject([{ qty: 2, unitPrice: 100 }]);
  });

  it("a zip whose index lies about its size is not unpacked past the limit", async () => {
    const bomb = rawWorkbook(`<sheetData>${ROWS}</sheetData>`, [{ name: "xl/big.xml", data: "0".repeat(60 * 1024 * 1024) }]);
    const at = bomb.lastIndexOf("xl/big.xml", undefined, "latin1") - 46;
    expect(bomb.readUInt32LE(at)).toBe(0x02014b50);
    bomb.writeUInt32LE(10, at + 24);
    expect(await read(bomb, "a.xlsx")).toMatchObject({ kind: "refused", reason: expect.stringContaining("too large") });
  });

  it("a merge or a rule over the whole sheet does not lay out seventeen billion cells", async () => {
    const all = "A1:XFD1048576";
    const d = await doc(
      rawWorkbook(`<sheetData>${ROWS}</sheetData><mergeCells count="1"><mergeCell ref="E1:XFD1048576"/></mergeCells><dataValidations count="1"><dataValidation type="list" sqref="${all}"><formula1>"a,b"</formula1></dataValidation></dataValidations>`),
      "a.xlsx",
    );
    expect(d.lines).toHaveLength(1);
  }, 10_000);

  it("a row number past Excel's last one is refused, not walked to", async () => {
    const r = await read(rawWorkbook(`<sheetData>${ROWS}<row r="4000000000">${s("A4000000000", "x")}</row></sheetData>`), "a.xlsx");
    expect(r).toMatchObject({ kind: "refused" });
  }, 10_000);

  it("ten million empty lines are refused before they are rows", async () => {
    expect(await read(`${HEAD}${SARAP}${"\n".repeat(9_000_000)}`)).toMatchObject({ kind: "refused", reason: expect.stringContaining("more than 5000 rows") });
  }, 10_000);

  it("a text that starts like a formula is kept as text", async () => {
    const d = await doc(`${HEAD}"=HYPERLINK(""http://x"")";2;100,00;200,00\n`);
    expect(d.lines[0].description).toBe('=HYPERLINK("http://x")');
  });
});

describe("a workbook under another name", () => {
  it.each(["liste.xls", "liste.csv", "liste"])("is read as the workbook it is: %s", async (name) => {
    expect((await doc(await workbook((x) => { x.addRow(["Ürün", "Fiyat"]); x.addRow(["Rakı", 10]); }), name)).lines).toHaveLength(1);
  });
});

describe("the totals under the table", () => {
  it("are found when the label stands beside the amount", async () => {
    const d = await doc(`${HEAD}${SARAP};;Ara Toplam;200,00\n;;KDV %20;40,00\n;;Genel Toplam;240,00\n`);
    expect(d).toMatchObject({ subtotal: 200, tax: 40, total: 240, tiesOut: true });
    expect(d.lines).toHaveLength(1);
  });

  it("a count of bottles is never the paper's total", async () => {
    const d = await doc(`${HEAD}${SARAP}Toplam;2;;\n`);
    expect(d.total).toBeNull();
  });

  it("a total with two readings is left empty and said, not replaced by the figure before it", async () => {
    const d = await doc("Product,Qty,Price,Amount\nBarolo,2,1000,2000\nTotal,2,,2.000\n");
    expect(d.total).toBeNull();
    expect(d.warnings.join(" ")).toContain('"Total" is "2.000"');
  });

  it("two rates and their sum are one tax, not two", async () => {
    const d = await doc(`${HEAD}${SARAP}KDV %10;;;5,00\nKDV %20;;;30,00\nToplam KDV;;;35,00\nGenel Toplam;;;235,00\n`);
    expect(d).toMatchObject({ tax: 35, total: 235, tiesOut: true });
  });

  it("a rate in front of the word, a base by rate and a discount are no goods", async () => {
    const d = await doc(`${HEAD}${SARAP}İskonto;;;-20,00\nKDV Matrahı %20;;;180,00\n%20 KDV;;;36,00\nÖTV Toplamı;;;0,00\nGenel Toplam (TL);;;216,00\n`);
    expect(d.lines.map((l) => l.description)).toEqual(["Şarap"]);
    expect(d).toMatchObject({ discountTotal: 20, tax: 36, total: 216, tiesOut: true });
    expect(d.warnings.join(" ")).toContain("Totals rows not used: ÖTV Toplamı.");
  });

  it("a whisky named Vat 69 is still goods", async () => {
    expect((await doc(`${HEAD}Vat 69;1;900,00;900,00\n`)).lines[0].description).toBe("Vat 69");
  });

  it("the column names printed again on the next page are not goods", async () => {
    expect((await doc(`${HEAD}${SARAP}${HEAD}${SARAP}`)).lines).toHaveLength(2);
  });
});

describe("money", () => {
  it('"$" beside USD is one money', async () => {
    expect((await doc('Product,Qty,Price (USD)\nBarolo,2,"$12.00"\n')).currency).toBe("USD");
  });

  it('"Türk Lirası" beside TL is one money', async () => {
    expect((await doc("Ürün;Fiyat (TL);Para Birimi\nRakı;100,00;Türk Lirası\n")).currency).toBe("TRY");
  });

  it("a total in another money refuses the sheet", async () => {
    expect(await read(`${HEAD}${SARAP}Genel Toplam (EUR);;;5,00\n`)).toMatchObject({ kind: "refused", reason: expect.stringContaining("TRY, EUR") });
  });

  it("one marked price among unmarked ones is said", async () => {
    const d = await doc("Ürün;Fiyat\nRakı;100,00\nBarolo;€20,00\n");
    expect(d.warnings.join(" ")).toContain("Only 1 of 2 prices show a currency (EUR)");
  });

  it("a semicolon file that writes 12.50 and 3,50 settles nothing about 1.250", async () => {
    const d = await doc("Ürün;Fiyat\nA;12.50\nB;3,50\nC;1.250\n");
    expect(d.lines.map((l) => l.unitPrice)).toEqual([12.5, 3.5, null]);
  });
});

describe("columns that mean more than one thing", () => {
  it.each([
    ["one price name over two columns", "Ürün;Fiyat;\n;Koli;Şişe\nRakı;1200,00;100,00\n"],
    ["prices with the tax inside, written KDV'li", "Ürün;Miktar;KDV'li Fiyat\nRakı;2;120,00\n"],
    ["prices including tax", "Product,Qty,Price,Price including VAT\nBarolo,2,100,120\n"],
    ["a price under a name it does not know", "Ürün;Miktar;Koli Fiyatı\nRakı;2;1200,00\n"],
  ])("goes to the model: %s", async (_why, text) => {
    expect((await read(text)).kind).toBe("unknown_columns");
  });

  it('"Koli Adedi" is not taken as how many are in a case', async () => {
    const d = await doc("Ürün;Miktar;Birim;Koli Adedi;Fiyat\nRakı;24;koli;2;100,00\n");
    expect(d.lines[0].qtyBottles).toBe(24);
    expect(d.warnings.join(" ")).toContain("Columns not used: Koli Adedi");
  });
});

describe("a cell that is not one figure is said", () => {
  const why = async (text: string) => (await doc(text)).fieldChecks ?? [];
  it("a case size", async () => {
    expect(await why("Ürün;Miktar;Birim;Koli İçi;Fiyat\nRakı;2;koli;12'li;100,00\n")).toMatchObject([{ lineNo: 1, field: "packSize" }]);
  });
  it("a discount on a discount", async () => {
    expect(await why("Ürün;Miktar;Fiyat;İskonto %\nRakı;2;100,00;10+5\n")).toMatchObject([{ lineNo: 1, field: "discountPercent" }]);
  });
  it("a day that may be two days", async () => {
    const d = await doc("Ürün;Fiyat;Fatura Tarihi\nRakı;100,00;05/08/2026\n");
    expect(d.docDate).toBeNull();
    expect(d.fieldChecks).toMatchObject([{ lineNo: null, field: "docDate" }]);
    expect(d.warnings[0]).toMatch(/^The date is "05\/08\/2026"/);
  });
  it("a line whose own figures disagree", async () => {
    expect(await why(`${HEAD}Rakı;12;100,00;7.200,00\n`)).not.toEqual([]);
  });
  it('a code kept as ="00123" is the code', async () => {
    expect((await doc('Kod,Product,Price\n="00123",Barolo,40.00\n')).lines[0].vendorSku).toBe("00123");
  });
  it("a formula nobody calculated is not a blank cell, and its row is not a heading", async () => {
    const d = await doc(await workbook((x) => { x.addRow(["Ürün", "Miktar", "Fiyat"]); x.addRow(["Rakı", 1, 10]); x.addRow(["Cin", { formula: "1+1" }, { formula: "5*2" }]); }), "a.xlsx");
    expect(d.lines[1]).toMatchObject({ description: "Cin", unitPrice: null, unreadQty: true });
    expect(d.fieldChecks?.map((c) => c.field)).toEqual(["qty", "unitPrice"]);
  });
  it("a hidden row", async () => {
    const d = await doc(await workbook((x) => { x.addRow(["Ürün", "Fiyat"]); x.addRow(["Rakı", 10]); x.addRow(["Cin", 20]).hidden = true; }), "a.xlsx");
    expect(d.warnings).toContain("1 row is hidden in the workbook and was read too.");
  });
});
