import { PDFDocument } from "pdf-lib";
import { ConfigService } from "@nestjs/config";
import { composePages } from "./compose-pages";
import { DocumentExtractorService } from "./document-extractor.service";
import { fileKind, quarterTurn, UnreadableFileError } from "./photo-file";

/** A 16 x 8 white JPEG. */
const JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABsSFBcUERsXFhceHBsgKEIrKCUlKFE6PTBCYFVlZF9VXVtqeJmBanGQc1tdhbWGkJ6jq62rZ4C8ybqmx5moq6T/2wBDARweHigjKE4rK06kbl1upKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKSkpKT/wAARCAAIABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDpqKKKAP/Z",
  "base64",
);

/** The same picture with the turn a phone writes beside it. */
function turned(orientation: number, littleEndian = true): Buffer {
  const tiff = Buffer.alloc(26);
  const u16 = (v: number, o: number) => (littleEndian ? tiff.writeUInt16LE(v, o) : tiff.writeUInt16BE(v, o));
  const u32 = (v: number, o: number) => (littleEndian ? tiff.writeUInt32LE(v, o) : tiff.writeUInt32BE(v, o));
  tiff.write(littleEndian ? "II" : "MM", 0, "latin1");
  u16(42, 2);
  u32(8, 4);
  u16(1, 8);
  u16(0x0112, 10);
  u16(3, 12);
  u32(1, 14);
  u16(orientation, 18);
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([JPEG.subarray(0, 2), head, body, JPEG.subarray(2)]);
}

function extractor() {
  const call = jest.fn().mockResolvedValue({
    stop_reason: "end_turn",
    content: [{ type: "text", text: JSON.stringify({ docType: "invoice", currency: "USD", total: 10, lines: [] }) }],
  });
  const svc = new DocumentExtractorService(
    { get: (k: string) => (k === "ANTHROPIC_API_KEY" ? "k" : undefined) } as unknown as ConfigService,
    { call } as never,
    { record: jest.fn() } as never,
  );
  return { svc, call };
}
const sent = (call: jest.Mock) => call.mock.calls[0][0].body.messages[0].content[0];

describe("a sideways phone photo", () => {
  it.each([
    [1, 0],
    [3, 180],
    [6, 90],
    [8, 270],
  ])("orientation %i is a turn of %i", (o, turn) => {
    expect(quarterTurn(turned(o))).toBe(turn);
    expect(quarterTurn(turned(o, false))).toBe(turn);
  });

  it("no tag, a cut tag and a non-JPEG are no turn", () => {
    expect(quarterTurn(JPEG)).toBe(0);
    expect(quarterTurn(turned(6).subarray(0, 24))).toBe(0);
    expect(quarterTurn(Buffer.from("%PDF-1.7"))).toBe(0);
  });

  it("reaches the reader standing up, and an upright one goes as it was", async () => {
    const side = extractor();
    await side.svc.extract(turned(6).toString("base64"), "image/jpeg", null);
    const block = sent(side.call);
    expect(block.type).toBe("document");
    const pdf = await PDFDocument.load(Buffer.from(block.source.data, "base64"));
    expect(pdf.getPage(0).getRotation().angle).toBe(90);

    const up = extractor();
    await up.svc.extract(JPEG.toString("base64"), "image/jpeg", null);
    expect(sent(up.call).source).toEqual({ type: "base64", media_type: "image/jpeg", data: JPEG.toString("base64") });
  });

  it("stands up as one page of many too", async () => {
    const pdf = await PDFDocument.load(await composePages([JPEG, turned(8)]));
    expect(pdf.getPages().map((p) => p.getRotation().angle)).toEqual([0, 270]);
  });
});

describe("the bytes say what the file is", () => {
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic", "latin1"), Buffer.alloc(16)]);

  it("a HEIC photo called a JPEG is refused before any call, with what to do", async () => {
    const { svc, call } = extractor();
    const read = svc.extract(heic.toString("base64"), "image/jpeg", null);
    await expect(read).rejects.toBeInstanceOf(UnreadableFileError);
    await expect(read).rejects.toThrow(/Most Compatible/);
    expect(call).not.toHaveBeenCalled();
  });

  it("a PNG declared as a JPEG is sent as a PNG", async () => {
    const { svc, call } = extractor();
    await svc.extract(Buffer.from("89504e470d0a1a0a00000000", "hex").toString("base64"), "image/jpeg", null);
    expect(sent(call).source.media_type).toBe("image/png");
  });

  it("names a Word or Excel file", () => {
    expect(fileKind(Buffer.from("PK\x03\x04rest of a docx", "latin1"))).toBe("office");
  });
});
