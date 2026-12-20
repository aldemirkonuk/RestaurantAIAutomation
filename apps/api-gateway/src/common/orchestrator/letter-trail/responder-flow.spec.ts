import { InboundResponderService } from "../inbound-responder.service";

/** The whole path with a stand-in model: email in, checked draft row out. */
const flow = async (o: {
  email: string;
  model: Record<string, unknown>;
  rewrite?: string | Error;
  instruction?: string;
  autonomy?: boolean;
  orderPrice?: number;
}) => {
  const inserts: Record<string, any> = {};
  const updates: Record<string, any> = {};
  const rows: Record<string, any> = {
    procurement_orders: {
      id: "o1",
      quantity: 12,
      status: "NEGOTIATING",
      currency: "USD",
      negotiated_price: o.orderPrice ?? 18,
      final_price: 0,
      providers: { name: "Test Wines", contact_first_name: "Ali" },
      restaurant_inventory: { wine_name: "Test Syrah", master_wine_id: "w1" },
    },
    restaurant_feature_flags: {
      enable_ai_negotiation: true,
      enable_ai_autonomous_send: o.autonomy === true,
    },
  };
  const from = (table: string) => {
    let data: any = rows[table] ?? null;
    let selected = "";
    const q: any = new Proxy(
      {},
      {
        get: (_t, k) => {
          if (k === "then")
            return (ok: any) => {
              const thread =
                table === "procurement_conversations" &&
                selected.startsWith("direction");
              return ok({
                data: thread
                  ? [
                      {
                        direction: "inbound",
                        content: o.email,
                        status: "RECEIVED",
                      },
                    ]
                  : (data ?? []),
                error: null,
              });
            };
          return (arg: any) => {
            if (k === "insert") {
              inserts[table] = arg;
              data = { id: "d1" };
            }
            if (k === "update") updates[table] = arg;
            if (k === "select" && typeof arg === "string")
              selected = arg.trim();
            return q;
          };
        },
      },
    );
    return q;
  };
  const call = jest.fn(async ({ nf }: any) => {
    if (nf.taskType === "inbound_email_rewrite") {
      if (o.rewrite instanceof Error) throw o.rewrite;
      return {
        content: [{ text: JSON.stringify({ reply_body: o.rewrite ?? "" }) }],
      };
    }
    return {
      content: [
        {
          text: JSON.stringify({
            intent: "counter_offer",
            email_class: "negotiation_reply",
            reply_body: "Hi Ali, the first letter.",
            commercial_terms: { currency: "USD", tax_status: "excluded" },
            ...o.model,
          }),
        },
      ],
    };
  });
  const s = new InboundResponderService(
    {
      get: (k: string) => (k === "ANTHROPIC_API_KEY" ? "test" : undefined),
    } as any,
    { supabase: { from } } as any,
    { call } as any,
    {
      emitRestaurantNotification: jest.fn(),
      emitConversationUpdated: jest.fn(),
    } as any,
    { record: jest.fn() } as any,
  );
  jest
    .spyOn(s, "persistManagerNotification")
    .mockResolvedValue(undefined as any);
  const errors = jest
    .spyOn((s as any).logger, "error")
    .mockImplementation(() => undefined);
  const result = await s.analyzeAndDraftReply({
    inboundConversationId: "c1",
    orderId: "o1",
    restaurantId: "r1",
    providerId: "p1",
    instruction: o.instruction,
  } as any);
  expect(errors.mock.calls).toEqual([]);
  return {
    result,
    draft: inserts.procurement_conversations,
    updates,
    call,
    log: inserts.decision_log,
  };
};

const offer = (quote: string, price: number) => ({
  reading: [{ quote, act: "offers", about: "price" }],
  vendor_offers: [
    { price_per_bottle: price, quantity: 12, unit: "bottle", quote },
  ],
});

describe("email in, draft out", () => {
  it("keeps the letter when the AI and the rules agree, with one request", async () => {
    const f = await flow({
      email: "Hi, 17.50 a bottle.",
      model: { ...offer("17.50 a bottle", 17.5), recommended_action: "accept" },
    });
    expect(f.call).toHaveBeenCalledTimes(1);
    expect(f.draft.content).toBe("Hi Ali, the first letter.");
    expect(f.draft.constraint_flags.trail).toMatchObject({
      agreed: true,
      rewritten: false,
      plan: { rule: "at_target", move: "accept" },
    });
    expect(f.log.inputs.instruction_version).toBeTruthy();
    expect(f.log.output.plan.rule).toBe("at_target");
  });

  it("rewrites the letter to the plan when they differ, and holds it", async () => {
    const f = await flow({
      email: "Hi, 21.50 a bottle.",
      model: { ...offer("21.50 a bottle", 21.5), recommended_action: "accept" },
      rewrite: "Hi Ali, could you do 18.00?",
      autonomy: true,
    });
    expect(f.call).toHaveBeenCalledTimes(2);
    expect(f.call.mock.calls[1][0].body.messages[0].content).toContain(
      "Ask for 18.00 USD per bottle",
    );
    expect(f.draft).toMatchObject({
      content: "Hi Ali, could you do 18.00?",
      outbound_email_type: "COUNTER_OFFER",
      status: "PENDING_APPROVAL",
    });
    expect(f.draft.constraint_flags.reasons).toContain("plan_mismatch");
  });

  it("holds the first letter when the rewrite fails", async () => {
    const f = await flow({
      email: "Hi, 17.50 if you take 10 cases.",
      model: {
        ...offer("17.50 if you take 10 cases", 17.5),
        recommended_action: "accept",
      },
      rewrite: new Error("down"),
      autonomy: true,
    });
    expect(f.draft.content).toBe("Hi Ali, the first letter.");
    expect(f.draft.status).toBe("PENDING_APPROVAL");
    // Full autonomy does not agree a price that hangs on a condition.
    expect(f.updates.procurement_orders.status).toBeUndefined();
  });

  it("still sends by itself, and agrees the price, when everything is clear", async () => {
    const f = await flow({
      email: "Hi, 17.50 a bottle.",
      model: { ...offer("17.50 a bottle", 17.5), recommended_action: "accept" },
      autonomy: true,
    });
    expect(f.draft.status).toBe("AUTO_SEND_SCHEDULED");
    expect(f.updates.procurement_orders.status).toBe("APPROVED");
  });

  it("holds a letter that comes with no reading", async () => {
    const f = await flow({
      email: "Hi, 17.50 a bottle.",
      model: {
        ...offer("17.50 a bottle", 17.5),
        reading: undefined,
        recommended_action: "accept",
      },
      autonomy: true,
    });
    expect(f.draft.status).toBe("PENDING_APPROVAL");
    expect(f.draft.constraint_flags.reasons).toContain("no_reading");
  });

  it("follows the manager's note over the price", async () => {
    const f = await flow({
      email: "Hi, 17.50 a bottle.",
      model: {
        ...offer("17.50 a bottle", 17.5),
        recommended_action: "counter",
      },
      instruction: "push back a bit",
    });
    expect(f.draft.constraint_flags.trail).toMatchObject({
      agreed: true,
      plan: { rule: "manager_note", move: "counter" },
      note: { means: ["Ask for a better price."] },
    });
    expect(f.call.mock.calls[0][0].body.messages[0].content[0].text).toContain(
      "What this manager means by it: Ask for a better price.",
    );
  });

  it("reads an order price of 0 as no target, and waits for the manager", async () => {
    const f = await flow({
      email: "Hi, 17.50 a bottle.",
      model: { ...offer("17.50 a bottle", 17.5), recommended_action: "accept" },
      orderPrice: 0,
      autonomy: true,
    });
    expect(f.draft.constraint_flags.target_price).toBeNull();
    expect(JSON.stringify(f.draft.constraint_flags.trail.plan)).not.toContain(
      "0.00",
    );
    expect(f.draft.constraint_flags.reasons).toContain("no_target");
    expect(f.draft.status).toBe("PENDING_APPROVAL");
  });

  describe("whose price is the target", () => {
    const target = (order: object, vendorNamed: number | null) =>
      (InboundResponderService.prototype as any).ourTarget.call(
        Object.create(InboundResponderService.prototype),
        order,
        vendorNamed == null
          ? []
          : [
              {
                direction: "inbound",
                conversation_context: {
                  analysis: {
                    vendor_offers: [{ price_per_bottle: vendorNamed }],
                  },
                },
              },
            ],
      );
    const open = { status: "NEGOTIATING" };
    it.each([
      [
        "a price the vendor named is not ours",
        { ...open, negotiated_price: 21.5, final_price: 0 },
        21.5,
        null,
      ],
      [
        "our own price stands against it",
        { ...open, negotiated_price: 21.5, final_price: 18 },
        21.5,
        18,
      ],
      [
        "a lower vendor price is kept",
        { ...open, negotiated_price: 17, final_price: 18 },
        17,
        17,
      ],
      [
        "a price a person typed is ours",
        { ...open, negotiated_price: 18 },
        21.5,
        18,
      ],
      [
        "once approved it is agreed",
        { status: "APPROVED", negotiated_price: 21.5, final_price: 18 },
        21.5,
        21.5,
      ],
    ])("%s", (_name, order, vendorNamed, expected) => {
      expect(target(order, vendorNamed)).toBe(expected);
    });
  });
});
