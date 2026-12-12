import { ConflictException } from "@nestjs/common";
import { MenusService } from "./menus.service";

/**
 * Perf p8-s8. makeCurrent read the menu's lines and then its version row.
 * (The PATCH /onboarding/progress half was dropped: #1089 rewrote that body so
 * it writes only the person's answers and reads no threshold at all.)
 */
function makeCurrentService(
  lines: () => Promise<unknown>,
  version: () => Promise<unknown>,
) {
  const rpc = jest.fn();
  const svc = new MenusService(
    { supabase: { rpc } } as any,
    {} as any,
    {} as any,
    {} as any,
  );
  (svc as any).readLines = jest.fn(lines);
  (svc as any).readVersionRow = jest.fn(version);
  (svc as any).assertNotBeingReread = jest.fn().mockResolvedValue(undefined); // this suite's client has no tables
  (svc as any).computePlan = jest.fn().mockResolvedValue({ fingerprint: "fp" });
  return { svc, rpc };
}

describe("makeCurrent — the lines and the version row are asked together", () => {
  it("starts the version read before the lines read answers", async () => {
    let releaseLines: (v: unknown) => void = () => undefined;
    const { svc } = makeCurrentService(
      () => new Promise((r) => (releaseLines = r)),
      async () => ({ status: "draft", read_state: "done" }),
    );
    const pending = svc.makeCurrent("r1", "m1", "u1", "other");
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect((svc as any).readVersionRow).toHaveBeenCalledTimes(1);
    releaseLines([{ id: "l1" }]);
    await expect(pending).rejects.toBeInstanceOf(ConflictException);
  });

  it("a failed lines read throws before the switch", async () => {
    const { svc, rpc } = makeCurrentService(
      async () => {
        throw new Error("Failed to load menu items: down");
      },
      async () => ({ status: "draft" }),
    );
    await expect(svc.makeCurrent("r1", "m1", "u1", "fp")).rejects.toThrow(
      "Failed to load menu items: down",
    );
    expect(rpc).not.toHaveBeenCalled();
  });

  it("when both reads fail, the lines' failure is the one said", async () => {
    const { svc, rpc } = makeCurrentService(
      async () => {
        throw new Error("lines down");
      },
      async () => {
        throw new Error("version down");
      },
    );
    await expect(svc.makeCurrent("r1", "m1", "u1", "fp")).rejects.toThrow(
      "lines down",
    );
    expect(rpc).not.toHaveBeenCalled();
  });
});
