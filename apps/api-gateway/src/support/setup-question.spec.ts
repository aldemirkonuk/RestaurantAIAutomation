import "reflect-metadata";
import { HttpException, NotFoundException, ValidationPipe } from "@nestjs/common";
import { SupportController } from "./support.controller";
import { SupportService, SETUP_QUESTION_LIMIT } from "./support.service";
import { SetupQuestionDto } from "./setup-question.dto";

/**
 * "Stuck? Ask a person" (r111 onboarding-g4, PR 1): a setup question is mailed
 * to a human. The person and the house come from the session only; three an
 * hour per person; with no inbox configured the probe says { available: false }
 * (a 200, so the page logs no error) and the web hides the line; an ask is
 * then a 404.
 */

function make(opts: { inbox?: string; sent?: boolean; flags?: Record<string, unknown> | null } = {}) {
  const sendEmail = jest.fn().mockResolvedValue({ success: opts.sent ?? true, error: "smtp down" });
  const q: any = {
    select: () => q,
    eq: jest.fn(() => q),
    limit: () => q,
    maybeSingle: async () => ({
      data: opts.flags === undefined ? { menu_uploaded: true, vendor_added: false, id: "x" } : opts.flags,
      error: null,
    }),
  };
  const db: any = { supabase: { from: jest.fn(() => q) } };
  const config: any = { get: (k: string) => (k === "SUPPORT_INBOX" ? opts.inbox : undefined) };
  const service = new SupportService(config, { sendEmail } as any, db);
  const controller = new SupportController(service);
  return { service, controller, sendEmail, q };
}

const USER = {
  userId: "u-1",
  email: "owner@house.test",
  emailVerified: true,
  role: "owner",
  restaurantId: "house-1",
};

const ask = (text = "The menu photo will not read") => ({ step: "house-menu", text }) as SetupQuestionDto;

describe("POST /support/setup-question", () => {
  it("with no inbox configured, the probe says unavailable, an ask is a 404, and nothing is mailed", async () => {
    const { controller, sendEmail } = make({ inbox: undefined });
    expect(controller.available()).toEqual({ available: false });
    await expect(controller.ask(USER as any, ask())).rejects.toBeInstanceOf(NotFoundException);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("an inbox that is not an address is no inbox", async () => {
    const { controller, sendEmail } = make({ inbox: "not an address" });
    expect(controller.available()).toEqual({ available: false });
    await expect(controller.ask(USER as any, ask())).rejects.toBeInstanceOf(NotFoundException);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("a configured inbox is available", () => {
    const { controller } = make({ inbox: "help@mudavym.test" });
    expect(controller.available()).toEqual({ available: true });
  });

  it("mails the inbox with the step, the session's house, the email and the setup ticks, replying to the person", async () => {
    const { controller, sendEmail } = make({ inbox: "help@mudavym.test" });
    await expect(controller.ask(USER as any, ask())).resolves.toEqual({ sentTo: "owner@house.test" });
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.to).toEqual(["help@mudavym.test"]);
    expect(mail.replyTo).toBe("owner@house.test");
    expect(mail.subject).toBe("Setup question (house-menu)");
    expect(mail.text).toContain("House: house-1");
    expect(mail.text).toContain("Email: owner@house.test (verified)");
    expect(mail.text).toContain("Setup: menu_uploaded=yes, vendor_added=no");
    expect(mail.text).toContain("The menu photo will not read");
  });

  it("the house comes from the session, never from the body", async () => {
    const { controller, sendEmail, q } = make({ inbox: "help@mudavym.test" });
    await controller.ask(USER as any, { ...ask(), restaurantId: "someone-elses-house" } as any);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.text).toContain("House: house-1");
    expect(mail.text).not.toContain("someone-elses-house");
    expect(q.eq).toHaveBeenCalledWith("restaurant_id", "house-1");
  });

  it("the validation pipe refuses a body that names a house, or a step not on the list", async () => {
    const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
    const meta = { type: "body" as const, metatype: SetupQuestionDto };
    await expect(pipe.transform({ ...ask(), restaurantId: "h" }, meta)).rejects.toBeTruthy();
    await expect(pipe.transform({ step: "admin", text: "x" }, meta)).rejects.toBeTruthy();
    await expect(pipe.transform({ step: "house", text: "x".repeat(2001) }, meta)).rejects.toBeTruthy();
    await expect(pipe.transform({ step: "house", text: "help" }, meta)).resolves.toBeTruthy();
  });

  it("three an hour per person: the fourth is a 429, and the hour after it is open again", async () => {
    const { service, sendEmail } = make({ inbox: "help@mudavym.test" });
    let t = 1_000_000;
    service.now = () => t;
    for (let i = 0; i < SETUP_QUESTION_LIMIT.count; i++) await service.ask(USER, ask());
    const fourth = service.ask(USER, ask());
    await expect(fourth).rejects.toBeInstanceOf(HttpException);
    await fourth.catch((e: HttpException) => expect(e.getStatus()).toBe(429));
    // Another person is not held by this one's window.
    await expect(service.ask({ ...USER, userId: "u-2" }, ask())).resolves.toBeTruthy();
    t += SETUP_QUESTION_LIMIT.windowMs;
    await expect(service.ask(USER, ask())).resolves.toBeTruthy();
    expect(sendEmail).toHaveBeenCalledTimes(5);
  });

  it("a mail that did not leave does not use up the hour: three failures, then a fourth ask still sends", async () => {
    const { service, sendEmail } = make({ inbox: "help@mudavym.test", sent: false });
    service.now = () => 1_000_000;
    for (let i = 0; i < SETUP_QUESTION_LIMIT.count; i++) {
      await expect(service.ask(USER, ask())).rejects.toMatchObject({ status: 503 });
    }
    await expect(service.ask(USER, ask())).rejects.toMatchObject({ status: 503 });
    expect(sendEmail).toHaveBeenCalledTimes(SETUP_QUESTION_LIMIT.count + 1);
  });

  it("a send that throws gives the hour back too", async () => {
    const { service, sendEmail } = make({ inbox: "help@mudavym.test" });
    service.now = () => 1_000_000;
    sendEmail.mockRejectedValue(new Error("socket"));
    for (let i = 0; i < 4; i++) await expect(service.ask(USER, ask())).rejects.toThrow("socket");
    expect(sendEmail).toHaveBeenCalledTimes(4);
  });

  it("an unverified person can ask; the mail says the address is not verified", async () => {
    const { service, sendEmail } = make({ inbox: "help@mudavym.test" });
    await service.ask({ ...USER, emailVerified: false, restaurantId: null }, { step: "verify-email", text: "no code" } as SetupQuestionDto);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.text).toContain("(not verified)");
    expect(mail.text).toContain("House: none yet");
    expect(mail.text).toContain("Setup: no house yet");
  });

  it("a mail that did not leave is a 503 in words, never a quiet success", async () => {
    const { service } = make({ inbox: "help@mudavym.test", sent: false });
    await expect(service.ask(USER, ask())).rejects.toMatchObject({ status: 503 });
  });

  it("the HTML part escapes what the person typed", async () => {
    const { service, sendEmail } = make({ inbox: "help@mudavym.test" });
    await service.ask(USER, ask("<img src=x onerror=alert(1)>"));
    expect(sendEmail.mock.calls[0][0].html).not.toContain("<img");
    expect(sendEmail.mock.calls[0][0].html).toContain("&lt;img");
  });
});
