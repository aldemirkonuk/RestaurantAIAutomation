import { ServiceUnavailableException } from "@nestjs/common";
import { CalendarController } from "./calendar.controller";
import { CalendarService } from "./calendar.service";

/**
 * "Today" is the date on the house's clock. 2026-09-03T02:30Z is still
 * 2 September in Los Angeles, and 2026-09-02T22:30Z is already 3 September in
 * Istanbul.
 */

function make(house: { data: any; error: any }) {
  const chain: any = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => house,
  };
  const service = new CalendarService(
    { supabase: { from: () => chain } } as never,
    {} as never,
  );
  const listEvents = jest
    .spyOn(service, "listEvents")
    .mockResolvedValue({
      events: [],
      total: 0,
      page: 1,
      limit: 50,
      hasMore: false,
    });
  const weather = { windowFor: jest.fn(async () => ({})) };
  const none = {} as never;
  const route = new CalendarController(
    service,
    none,
    weather as never,
    none,
    none,
    none,
    none,
  );
  return { route, listEvents, weather };
}

const zone = (timezone: string | null) => ({
  data: { timezone, country: null },
  error: null,
});
const user = { userId: "u", restaurantId: "r" };

describe("the calendar's today is the house's", () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it.each([
    ["America/Los_Angeles", "2026-09-03T02:30:00Z", "2026-09-02", "2026-10-02"],
    ["Europe/Istanbul", "2026-09-02T22:30:00Z", "2026-09-03", "2026-10-03"],
  ])("%s at %s", async (tz, now, today, last) => {
    jest.setSystemTime(new Date(now));
    const { route, listEvents, weather } = make(zone(tz));

    expect((await route.getTodayEvents(user)).timeZone).toBe(tz);
    expect(listEvents.mock.calls[0][1]).toMatchObject({
      startDate: today,
      endDate: today,
    });

    await route.getUpcomingEvents(user);
    expect(listEvents.mock.calls[1][1]).toMatchObject({
      startDate: today,
      endDate: last,
    });

    await route.getWeather({} as never, user);
    expect(weather.windowFor).toHaveBeenCalledWith("r", today, today);
  });

  it("says when the house has no zone and the UTC date stood in", async () => {
    jest.setSystemTime(new Date("2026-09-03T02:30:00Z"));
    const { route, listEvents } = make(zone(null));
    expect((await route.getTodayEvents(user)).timeZone).toBeNull();
    expect(listEvents.mock.calls[0][1]).toMatchObject({
      startDate: "2026-09-03",
    });
  });

  it("refuses rather than guess when the zone could not be read", async () => {
    const { route, listEvents } = make({
      data: null,
      error: { message: "timeout" },
    });
    await expect(route.getTodayEvents(user)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(listEvents).not.toHaveBeenCalled();
  });
});
