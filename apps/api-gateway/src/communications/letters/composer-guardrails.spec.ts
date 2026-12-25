import { composerGuardrails } from "./composer-guardrails";

describe("an unfilled merge field never leaves the house", () => {
  it.each([
    ["the subject", { subject: "Order {{order.number}}", body: "Hello" }],
    ["the body", { subject: "Order", body: "Hello {{vendor.name}}" }],
  ])("in %s it blocks the letter", (_where, words) => {
    expect(composerGuardrails({ ...words, priorOutboundOnOrder: null })).toEqual([
      expect.objectContaining({ rule: "unresolved_merge_field", blocking: true }),
    ]);
  });
});
