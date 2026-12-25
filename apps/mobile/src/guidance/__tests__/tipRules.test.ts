import { readGuidance, tipFor, withPages } from "../tipRules";
import { DEFAULT_GUIDANCE_STATE } from "../types";

const base = {
  pathname: "/",
  guidance: DEFAULT_GUIDANCE_STATE,
  touring: false,
  offeredThisLaunch: null,
};

it("offers a tip once, on a page that has one", () => {
  expect(tipFor(base)).toBe("dashboard");
  expect(tipFor({ ...base, pathname: "/settings" })).toBeNull();
});

it("shows nothing while the saved answers are unread", () => {
  expect(readGuidance(undefined)).toBeNull();
  expect(tipFor({ ...base, guidance: null })).toBeNull();
});

it.each(["dismissed", "completed", "snoozed"] as const)(
  "never brings back a %s tip",
  (tip) => {
    const guidance = readGuidance({ guidance: { pages: { dashboard: { tip } } } });
    expect(tipFor({ ...base, guidance })).toBeNull();
  },
);

it("keeps to one page's tip per launch", () => {
  expect(tipFor({ ...base, offeredThisLaunch: "dashboard" })).toBe("dashboard");
  expect(
    tipFor({ ...base, pathname: "/cellar", offeredThisLaunch: "dashboard" }),
  ).toBeNull();
});

it("stays out of a running tour and honours a stop for all tips", () => {
  expect(tipFor({ ...base, touring: true })).toBeNull();
  const guidance = readGuidance({ guidance: { global: { hide_all_tips: true } } });
  expect(tipFor({ ...base, guidance })).toBeNull();
});

it("changes one page and keeps everything else that was saved", () => {
  const saved = {
    theme: "light",
    guidance: { pages: { inventory: { tip: "dismissed", tour: "completed" } } },
  };
  const next = withPages(saved, { dashboard: { tip: "dismissed" } });
  expect(next).toMatchObject({ theme: "light" });
  expect(readGuidance(next)?.pages).toEqual({
    inventory: { tip: "dismissed", tour: "completed" },
    dashboard: { tip: "dismissed" },
  });
  expect(withPages(undefined, { dashboard: { tip: "dismissed" } })).toBeUndefined();
});
