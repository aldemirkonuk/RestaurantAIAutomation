/**
 * P-11: POST /communications/webhooks/gmail/force-fetch sat behind the class
 * JwtAuthGuard only, so a waiter in any house could re-publish the platform
 * inbox's recent mail into `email.inbound.received` and reset the Gmail watch.
 * It is a platform-operator recovery action, and `minutesBack` came from the
 * body untyped (a string or negative number reached the Gmail `after:` query).
 */
import "reflect-metadata";
import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { CommunicationsController } from "./communications.controller";
import { ForceGmailFetchDto } from "./dto/force-gmail-fetch.dto";
import { PlatformOperatorGuard } from "../common/orchestrator/platform-operator.service";

describe("force-fetch is an operator action", () => {
  it("carries PlatformOperatorGuard on the handler", () => {
    const handler = (CommunicationsController.prototype as any).forceGmailFetch;
    const guards: unknown[] = Reflect.getMetadata(GUARDS_METADATA, handler) || [];
    expect(guards).toContain(PlatformOperatorGuard);
  });
});

describe("ForceGmailFetchDto.minutesBack", () => {
  const errorsFor = async (raw: unknown) =>
    validate(plainToInstance(ForceGmailFetchDto, raw as object));

  it.each([{}, { minutesBack: 1 }, { minutesBack: 60 }, { minutesBack: 1440 }])(
    "accepts %j",
    async (raw) => {
      expect(await errorsFor(raw)).toHaveLength(0);
    },
  );

  it.each([
    { minutesBack: 0 },
    { minutesBack: -5 },
    { minutesBack: 1441 },
    { minutesBack: 1.5 },
    { minutesBack: "60; drop" },
    { minutesBack: null },
  ])("rejects %j", async (raw) => {
    expect((await errorsFor(raw)).length).toBeGreaterThan(0);
  });
});
