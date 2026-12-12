/**
 * What a till button draws off the shelf is an owner's or a manager's call
 * (r113 inventory review). The mapping write now accepts a dish, so a staff
 * token could decide which foods every dish sale takes off the shelf; it
 * answered 200. The three writes carry RolesGuard and owner/manager, exactly
 * (ADR 0164). The reads stay open to the house. Fails with the decorators removed.
 */
import "reflect-metadata";
import { GUARDS_METADATA } from "@nestjs/common/constants";
import { RolesGuard } from "../auth/guards/roles.guard";
import { ROLES_KEY } from "../auth/decorators/roles.decorator";
import { PosHubController } from "./pos-hub.controller";

const proto = PosHubController.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;

describe("the mapping writes are an owner's or a manager's", () => {
  it.each(["upsertMapping", "setSaleUnitBatch", "setSaleUnit"])("%s is guarded by RolesGuard for owner and manager only", (name) => {
    expect(Reflect.getMetadata(GUARDS_METADATA, proto[name])).toContain(RolesGuard);
    expect(Reflect.getMetadata(ROLES_KEY, proto[name])).toEqual(["owner", "manager"]);
  });

  it("the mapping read is not narrowed", () => {
    expect(Reflect.getMetadata(ROLES_KEY, proto.listMappings)).toBeUndefined();
  });
});
