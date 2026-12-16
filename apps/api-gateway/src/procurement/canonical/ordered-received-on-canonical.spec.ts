import { Test, TestingModule } from "@nestjs/testing";
import { DatabaseService } from "../../database/database.service";
import { CanonicalDocumentService } from "./canonical-document.service";
import { LineMappingService } from "./line-mapping.service";
import { VendorResolutionService } from "../vendor-identity/vendor-resolution.service";

/**
 * The receipts desk compared nothing (2026-11-02): `spine` was never handed to
 * the mapper, so every line read ordered: null / received: "not_counted" and the
 * verdict said "Not compared" on documents matched to an order and counted.
 * All ids are SYNTHETIC. The fake client ignores filters and answers per table.
 */

const DOC_ROW = {
  id: "doc-1",
  restaurant_id: "rest-1",
  provider_id: "prov-1",
  doc_type: "invoice",
  doc_number: "SYN-TR-0002",
  doc_date: "2026-09-04",
  references_doc_number: null,
  currency: "TRY",
  subtotal: 1704,
  freight: null,
  fuel_surcharge: null,
  split_case_fee: null,
  delivery_fee: null,
  deposit_total: null,
  tax: null,
  other_charges: null,
  discount_total: null,
  total: 1704,
  extraction_confidence: 0.8,
  extraction_model: "synthetic-model",
  direction: "issued_by_vendor",
  jurisdiction: "TR",
  source_channel: "upload",
  notes: null,
  extracted: { vendorTaxId: "VKN 1234567890", vendorName: "SENTETİK A.Ş." },
};

const LINE = {
  id: "line-1",
  line_no: 1,
  vendor_sku: "SYN-OKZ-750",
  description: "SYNTHETIC Öküzgözü 2021",
  vintage: 2021,
  format_ml: 750,
  qty: "12",
  uom: "bottle",
  pack_size: 1,
  qty_bottles: "12",
  free_goods_qty: "0",
  unit_price: "142.0000",
  line_total: "1704.00",
  allowance: null,
  deposit: null,
  order_line_id: null,
  match_method: null,
  match_confidence: null,
  price_base_qty: null,
  price_base_uom: null,
  inventory_id: null,
};


const LINKED = { ...LINE, order_line_id: "oi-1" };
const ITEM = {
  id: "oi-1",
  order_id: "o-1",
  inventory_id: null,
  master_wine_id: null,
  total_bottles: 120,
};

describe("ordered and door-counted columns on the canonical document", () => {
  let canonical: CanonicalDocumentService;
  let answers: Record<string, { data: unknown; error: { message: string } | null }>;

  const makeChain = (table: string) => {
    const chain: Record<string, unknown> = {};
    const answerFor = () => answers[table] ?? { data: null, error: null };
    for (const verb of ["select", "eq", "is", "in", "order", "limit", "single", "maybeSingle"]) {
      chain[verb] = jest.fn(() => {
        if (verb === "single" || verb === "maybeSingle") {
          const a = answerFor();
          const data = Array.isArray(a.data) ? (a.data[0] ?? null) : a.data;
          return Promise.resolve({ data: a.error ? null : (data ?? null), error: a.error });
        }
        return chain;
      });
    }
    (chain as { then: unknown }).then = (resolve: (v: unknown) => unknown): unknown => {
      const a = answerFor();
      return Promise.resolve({ data: a.error ? null : (a.data ?? null), error: a.error }).then(resolve);
    };
    return chain;
  };
  const client = { from: jest.fn((t: string) => makeChain(t)) };

  const build = async () => {
    const res = await canonical.buildFromDocumentId("rest-1", "doc-1");
    if (!res.ok) throw new Error(`build failed: ${res.error}`);
    return res.value;
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    answers = {
      procurement_documents: { data: DOC_ROW, error: null },
      procurement_document_lines: { data: [LINKED], error: null },
      procurement_order_items: { data: [ITEM], error: null },
      procurement_receipt_events: {
        data: [{ order_id: "o-1", counted_qty_bottles: 96, rejected_qty_bottles: 12 }],
        error: null,
      },
      restaurants: { data: { id: "rest-1", name: "SYNTHETIC Meyhane" }, error: null },
      providers: {
        data: {
          id: "prov-1",
          name: "SYNTHETIC Dağıtım",
          company_name: "SENTETİK ŞARAP DAĞITIM A.Ş.",
          tax_id: "1234567890",
          tax_id_normalized: "TR:1234567890",
          provisional_until_first_order: false,
        },
        error: null,
      },
      users: { data: [], error: null },
      document_revisions: { data: [], error: null },
      document_corrections: { data: [], error: null },
      document_line_mappings: { data: [], error: null },
      document_vendor_resolutions: { data: [], error: null },
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CanonicalDocumentService,
        LineMappingService,
        VendorResolutionService,
        { provide: DatabaseService, useValue: { getClient: () => client } },
      ],
    }).compile();
    canonical = module.get(CanonicalDocumentService);
  });

  it("a line matched to an order line carries what was ordered and what the door accepted", async () => {
    const [line] = (await build()).layer3.lines;
    expect(line.ordered).toBe(120);
    expect(line.received).toBe(84); // 96 counted - 12 refused
  });

  it("a line with no order link stays uncompared: ordered null, received not_counted", async () => {
    answers.procurement_document_lines = { data: [LINE], error: null };
    const [line] = (await build()).layer3.lines;
    expect(line.ordered).toBeNull();
    expect(line.received).toBe("not_counted");
  });

  it("an order with no door event is ordered but not counted — never a zero", async () => {
    answers.procurement_receipt_events = { data: [], error: null };
    const [line] = (await build()).layer3.lines;
    expect(line.ordered).toBe(120);
    expect(line.received).toBe("not_counted");
  });

  it("a multi-line order does not split the order-level door count across lines", async () => {
    answers.procurement_order_items = {
      data: [ITEM, { ...ITEM, id: "oi-2" }],
      error: null,
    };
    const [line] = (await build()).layer3.lines;
    expect(line.ordered).toBe(120);
    expect(line.received).toBe("not_counted");
  });

  it("a failed door-count read fails the build rather than reading as uncompared", async () => {
    answers.procurement_receipt_events = { data: null, error: { message: "boom" } };
    const res = await canonical.buildFromDocumentId("rest-1", "doc-1");
    expect(res.ok).toBe(false);
  });
});
