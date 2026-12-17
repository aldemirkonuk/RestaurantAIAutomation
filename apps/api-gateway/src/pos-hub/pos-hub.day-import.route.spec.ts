/**
 * r112 invoices-r112-g1: the day import's door is for an owner or a manager,
 * and its refusals reach the house in words. Every fixture is SYNTHETIC.
 */
import { HttpException } from "@nestjs/common";
import { OrganizationsService } from "../organizations/organizations.service";
import { PosDayImportService } from "./day-import";
import { PosHubController } from "./pos-hub.controller";
import { PosHubService } from "./pos-hub.service";

describe("POST /pos-hub/import/:restaurantId/day", () => {
  const controller = (assert: jest.Mock, importDay: jest.Mock) =>
    new PosHubController(
      {} as PosHubService,
      {} as any,
      {} as any,
      {} as any,
      { importDay } as unknown as PosDayImportService,
      { assertCanManageRestaurant: assert } as unknown as OrganizationsService,
      {} as any,
    );

  it("asks the owner-or-manager check first and stops when it refuses", async () => {
    const assert = jest.fn(async () => {
      throw new HttpException("Only an owner or a manager can do that", 403);
    });
    const importDay = jest.fn();
    await expect(controller(assert, importDay).importDay("r1", "u1", { csv: "x" })).rejects.toThrow("Only an owner or a manager");
    expect(assert).toHaveBeenCalledWith("u1", "r1", "bring in a day's sales from the till's export");
    expect(importDay).not.toHaveBeenCalled();
  });

  it("a refusal reaches the house as its words and status", async () => {
    const assert = jest.fn(async () => undefined);
    const importDay = jest.fn(async () => ({ ok: false, status: 409, refused: "2026-11-20 already has checks from the till" }));
    const err = await controller(assert, importDay).importDay("r1", "u1", { csv: "x" }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(409);
    expect(err.getResponse()).toEqual({ message: "2026-11-20 already has checks from the till" });
  });
});
