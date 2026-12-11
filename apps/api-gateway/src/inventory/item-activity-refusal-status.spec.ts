import { HttpException, HttpStatus, UnprocessableEntityException } from "@nestjs/common";
import { InventoryController } from "./inventory.controller";

/**
 * r114 walk w-inventory: #3145 made the service refuse a house with no time zone with a 422, but the
 * controller's catch wrapped every error as a 500, so the card still read a server fault. A refusal
 * the service made keeps its own status; only an unexpected error is a 500.
 */
describe("GET inventory/:rid/item/:id/activity keeps the service's refusal status", () => {
  const controllerWith = (getItemActivity: () => Promise<unknown>) =>
    new InventoryController({ getItemActivity } as never, {} as never, {} as never);

  it("a house with no time zone answers 422 with the sentence", async () => {
    const said = "The days of this good's movements cannot be drawn: this house has no time zone set.";
    const c = controllerWith(async () => {
      throw new UnprocessableEntityException(said);
    });
    const err = await c.getItemActivity("r1", "i1").catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect((err as HttpException).getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
    expect((err as HttpException).message).toBe(said);
  });

  it("an unexpected error is still a 500 with its message", async () => {
    const c = controllerWith(async () => {
      throw new Error("db down");
    });
    const err = await c.getItemActivity("r1", "i1").catch((e) => e);
    expect((err as HttpException).getStatus()).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect((err as HttpException).message).toBe("db down");
  });
});
