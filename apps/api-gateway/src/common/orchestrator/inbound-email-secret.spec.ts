/**
 * Inbound-email webhook secret check (AC-10 / P-08 / AI-13).
 *
 * Was `provided !== configured` with a 200 `{status:"unauthorized"}` reply.
 * The compare is now constant-time and a refusal is a real 401, so a prober
 * cannot tell "no secret configured" from "wrong secret" and a provider's
 * retry/alert machinery sees the failure.
 */
import { UnauthorizedException } from "@nestjs/common";
import { InboundEmailController } from "./inbound-email.controller";

const SECRET = "s3cr3t-value-for-test";

function make(secret: string | undefined) {
  const published: unknown[] = [];
  const controller = new InboundEmailController(
    { get: () => secret } as any,
    { publishEvent: async (...a: unknown[]) => void published.push(a) } as any,
    { resolveRestaurantId: async () => null } as any,
  );
  return { controller, published };
}

const body = { From: "vendor@example.com", Subject: "Re", TextBody: "hi" };

describe("InboundEmailController secret gate", () => {
  it("accepts the header secret", async () => {
    const { controller, published } = make(SECRET);
    const r = await controller.inbound(body, SECRET, undefined);
    expect(r.status).not.toBe("unauthorized");
    expect(published).toHaveLength(1);
  });

  it("rejects a wrong secret with 401 and publishes nothing", async () => {
    const { controller, published } = make(SECRET);
    await expect(controller.inbound(body, "nope", undefined)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(published).toHaveLength(0);
  });

  it("rejects a secret that is only a prefix of the real one", async () => {
    const { controller } = make(SECRET);
    await expect(
      controller.inbound(body, SECRET.slice(0, -1), undefined),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("rejects a missing secret with 401", async () => {
    const { controller } = make(SECRET);
    await expect(controller.inbound(body, undefined, undefined)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it("answers 401, not a distinguishable 200 body, when no secret is configured", async () => {
    const { controller, published } = make(undefined);
    await expect(controller.inbound(body, SECRET, undefined)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(published).toHaveLength(0);
  });

  it("still accepts the legacy ?secret= form (providers that cannot send a header)", async () => {
    const { controller, published } = make(SECRET);
    await controller.inbound(body, undefined, SECRET);
    expect(published).toHaveLength(1);
  });
});
