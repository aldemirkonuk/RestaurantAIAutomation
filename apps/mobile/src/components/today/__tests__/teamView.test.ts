import {
  clock,
  eventWindow,
  memberNames,
  rotaHeadline,
  shiftHours,
  shiftsOn,
  splitEvents,
} from "@/components/today/teamView";
import { dayWords } from "@/lib/calendarDay";

/** 00:30 on Friday 4 September in Istanbul: still Thursday in UTC. */
const JUST_PAST_MIDNIGHT = new Date(2026, 8, 4, 0, 30);

const shift = (over: object) => ({
  id: "s",
  member_id: "m1",
  shift_date: "2026-09-04",
  start_time: "17:00",
  end_time: "23:00",
  state: "scheduled",
  ...over,
});

describe("shiftsOn", () => {
  it("reads today off the phone's calendar, not UTC's", () => {
    const { on } = shiftsOn(
      [shift({ id: "yesterday", shift_date: "2026-09-03" }), shift({ id: "today" })],
      JUST_PAST_MIDNIGHT,
    );
    expect(on.map((s) => s.id)).toEqual(["today"]);
  });

  it("does not list a person who called out, and lists the slot they left as open", () => {
    const { on, open } = shiftsOn(
      [
        shift({ id: "out", state: "callout" }),
        shift({ id: "slot", state: "open", member_id: null }),
        shift({ id: "cover", state: "covered", member_id: "m2" }),
      ],
      JUST_PAST_MIDNIGHT,
    );
    expect(on.map((s) => s.id)).toEqual(["cover"]);
    expect(open.map((s) => s.id)).toEqual(["slot"]);
  });
});

describe("events as the gateway sends them", () => {
  const events = [
    { id: "late", title: "Tasting", eventDate: "2026-09-04", eventTime: "18:30", allDay: false },
    { id: "all", title: "Holiday", eventDate: "2026-09-04", eventTime: "20:00", allDay: true },
    { id: "off", eventDate: "2026-09-04", status: "cancelled" },
    { id: "next", eventDate: "2026-09-05" },
  ];

  it("splits today from later, whole days first, cancelled ones out", () => {
    const { today, later } = splitEvents(events, JUST_PAST_MIDNIGHT);
    expect(today.map((e) => e.id)).toEqual(["all", "late"]);
    expect(later.map((e) => e.id)).toEqual(["next"]);
  });

  it("asks for the phone's own days", () => {
    expect(eventWindow(JUST_PAST_MIDNIGHT)).toEqual({
      startDate: "2026-09-04",
      endDate: "2026-10-04",
    });
  });
});

describe("words", () => {
  it("writes times and days without moving them", () => {
    expect(clock("18:30:00", "en-GB")).toBe("18:30");
    expect(clock(undefined)).toBe("");
    // The comma differs between ICU versions.
    expect(dayWords("2026-09-05", "en-GB", new Date(2026, 8, 1))).toMatch(/^Sat,? 5 Sept?$/);
    expect(shiftHours(shift({}), "en-GB")).toBe("17:00 – 23:00");
    expect(shiftHours({})).toBe("Hours not set");
  });

  it("names people from the roster, or says the name is not recorded", () => {
    const names = memberNames([
      { id: "m1", display_name: "Deniz" },
      { id: "m2", display_name: null, linkedUser: { name: "Ece" } },
      { id: "m3" },
    ]);
    expect([...names.values()]).toEqual(["Deniz", "Ece", "Name not recorded"]);
  });

  it("answers the screen in one line", () => {
    expect(rotaHeadline(0, 0)).toBe("Nobody is on today");
    expect(rotaHeadline(1, 0)).toBe("One person on today");
    expect(rotaHeadline(5, 1)).toBe("5 people on today, 1 shift open");
  });
});
