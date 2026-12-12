import { fetchMenuLink, LINK_ACCEPT, XLSX_TYPE, type LinkTransport } from "./menu-url-fetch";

/**
 * r114 menu-g2: a sheet published to the web (Google Sheets "Publish to web",
 * Excel online) comes through the fence as kind "sheet", with the charset its
 * answer states. The read itself (decoding, the sheet reader with no model
 * call, an unchanged re-check reopening, the not-published refusal, the money)
 * is in menus.service.spec.ts, "a sheet published to the web", on the shared
 * fake beside the other link reads.
 */

const dns = async () => [{ address: "93.184.216.34", family: 4 }];
const answering = (headers: Record<string, string>, body = Buffer.from("Name;Bottle\nA;1\n")): LinkTransport => async () => ({
  status: 200,
  headers,
  body: (async function* () {
    yield body;
  })(),
  abort: () => undefined,
});
const get = (headers: Record<string, string>) =>
  fetchMenuLink("https://docs.google.com/spreadsheets/d/e/x/pub?output=csv", { lookup: dns, transport: answering(headers) });

describe("a published sheet comes through the fence as a sheet (r114 menu-g2)", () => {
  it.each([["text/csv"], ["application/csv"], ["TEXT/CSV"], [XLSX_TYPE]])("%s is kind sheet", async (type) => {
    await expect(get({ "content-type": type })).resolves.toMatchObject({ kind: "sheet", contentType: type.toLowerCase() });
  });

  it.each([
    ["text/csv; charset=utf-8", "utf-8"],
    ['text/csv; charset="Windows-1254"', "windows-1254"],
    ["text/csv;charset=ISO-8859-9; header=present", "iso-8859-9"],
    ["text/csv", null],
  ])("%s states charset %p", async (header, charset) => {
    await expect(get({ "content-type": header })).resolves.toMatchObject({ kind: "sheet", charset });
  });

  it("the reader asks for CSV and XLSX by name, beside a page, a PDF and a photo", () => {
    expect(LINK_ACCEPT.split(",")).toEqual(
      expect.arrayContaining(["text/html", "application/pdf", "text/csv", "application/csv", XLSX_TYPE, "image/*;q=0.9"]),
    );
  });

  it("an old Excel file (.xls) is still refused in words that name a sheet", async () => {
    const e = await get({ "content-type": "application/vnd.ms-excel" }).then(() => null, (x) => x);
    expect(e.message).toMatch(/not a web page, a PDF, a photo or a sheet \(CSV or XLSX\), so it was not read\./);
  });
});
