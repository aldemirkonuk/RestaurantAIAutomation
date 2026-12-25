import React, { useMemo } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import Animated from "react-native-reanimated";
import { useQuery } from "@tanstack/react-query";
import { AppText } from "@/components/ui/AppText";
import { Card, Hairline, Screen, ScreenHeader } from "@/components/ui/Screen";
import { Skeleton } from "@/components/ui/Skeleton";
import { ErrorState, FreshnessLabel, UnreadLine } from "@/components/ui/StateViews";
import { usePullRefresh } from "@/components/ui/usePullRefresh";
import {
  clock,
  eventWindow,
  memberNames,
  rotaHeadline,
  shiftHours,
  shiftsOn,
  splitEvents,
  type EventRow,
  type ShiftRow,
} from "@/components/today/teamView";
import { rise } from "@/design/enter";
import { dayWords } from "@/lib/calendarDay";
import { color, space } from "@/design/tokens";
import { api, ApiError } from "@/api/client";
import { currentWeekStart, useTeamMembers, useTeamWeek } from "@/api/queries";
import { useSession } from "@/state/session";

interface MyWeek {
  member: { id: string } | null;
  mine: ShiftRow[];
  open: ShiftRow[];
}

/** The gateway answers 403: the full week and the roster are the managers'. */
const refused = (error: unknown) => error instanceof ApiError && error.status === 403;

function useMyWeek(enabled: boolean) {
  const user = useSession((s) => s.user);
  const weekStart = currentWeekStart();
  return useQuery({
    queryKey: ["team", "my-week", user?.restaurantId, user?.id, weekStart],
    queryFn: () =>
      api<MyWeek>(`/restaurants/${user?.restaurantId}/team/my-week?weekStart=${weekStart}`),
    enabled: enabled && !!user?.restaurantId,
    refetchInterval: 10 * 60_000,
  });
}

/**
 * Asked by the phone's own dates. `/calendar/today` answers for the UTC day,
 * which in Turkey is still yesterday until 03:00.
 */
function useEvents() {
  const status = useSession((s) => s.status);
  const restaurantId = useSession((s) => s.user?.restaurantId);
  const { startDate, endDate } = eventWindow(new Date());
  return useQuery({
    queryKey: ["calendar", "window", restaurantId, startDate],
    queryFn: async () =>
      (
        await api<{ events: EventRow[] }>(
          `/calendar/events?startDate=${startDate}&endDate=${endDate}&includeRecurring=true&limit=100`,
        )
      ).events,
    enabled: status === "signedIn" && !!restaurantId,
    refetchInterval: 10 * 60_000,
  });
}

export default function TeamScreen() {
  const week = useTeamWeek();
  const members = useTeamMembers();
  const staff = refused(week.error);
  const mine = useMyWeek(staff);
  const events = useEvents();
  const pull = usePullRefresh(
    staff ? mine.refetch : week.refetch,
    events.refetch,
    ...(staff ? [] : [members.refetch]),
  );

  const names = useMemo(() => memberNames(members.data ?? []), [members.data]);
  const now = new Date();
  const calendar = splitEvents(events.data ?? [], now);
  const rota = staff ? mine : week;
  const house = shiftsOn(week.data?.shifts ?? [], now);
  const own = shiftsOn(mine.data?.mine ?? [], now).on;
  const ownOpen = shiftsOn(mine.data?.open ?? [], now).open;
  const peopleOn = new Set(house.on.map((s) => s.member_id)).size;

  const title = !rota.data
    ? "Team"
    : staff
      ? own.length
        ? "You work today"
        : mine.data?.member
          ? "No shift for you today"
          : "Team"
      : rotaHeadline(peopleOn, house.open.length);

  if (rota.isError && !rota.data && !(staff && mine.isPending) && events.isError && !events.data) {
    return (
      <Screen>
        <ScreenHeader title="Team" />
        <ErrorState
          title="Could not read the rota"
          message="Check your connection and try again."
          onAction={pull.onRefresh}
        />
      </Screen>
    );
  }

  return (
    <Screen>
      <ScrollView
        refreshControl={<RefreshControl {...pull} tintColor={color.seal} colors={[color.seal]} />}
        contentContainerStyle={{ paddingBottom: space.huge }}
      >
        <ScreenHeader title={title}>
          <FreshnessLabel
            updatedAt={rota.dataUpdatedAt || null}
            failed={rota.isError && !!rota.data}
            align="left"
          />
        </ScreenHeader>

        <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
          <Animated.View entering={rise(0)}>
            <Card>
              <CardTitle>{staff ? "Your shift" : "On today"}</CardTitle>
              {!rota.data ? (
                rota.isError && !(staff && mine.isPending) ? (
                  <UnreadLine what="The rota" onRetry={() => rota.refetch()} />
                ) : (
                  <Reading />
                )
              ) : staff ? (
                !mine.data?.member ? (
                  <Quiet>
                    Your account is not on the rota yet. Ask a manager to add you.
                  </Quiet>
                ) : (
                  <Shifts
                    shifts={own}
                    empty="Nothing on the rota for you today."
                    name={() => null}
                  />
                )
              ) : (
                <Shifts
                  shifts={house.on}
                  empty="No shifts on the rota today."
                  name={(s) =>
                    names.get(String(s.member_id)) ??
                    (members.isPending
                      ? "…"
                      : members.isError
                        ? "Name could not be read"
                        : "Not on the team list")
                  }
                />
              )}
            </Card>
          </Animated.View>

          {(staff ? ownOpen : house.open).length > 0 ? (
            <Animated.View entering={rise(1)}>
              <Card style={{ backgroundColor: color.warningTint }}>
                <CardTitle>Open today</CardTitle>
                <Shifts
                  shifts={staff ? ownOpen : house.open}
                  empty=""
                  name={() => "Nobody yet"}
                />
              </Card>
            </Animated.View>
          ) : null}

          <Animated.View entering={rise(2)}>
            <Card>
              <CardTitle>Today at the house</CardTitle>
              {!events.data ? (
                events.isError ? (
                  <UnreadLine what="The calendar" onRetry={() => events.refetch()} />
                ) : (
                  <Reading />
                )
              ) : calendar.today.length === 0 ? (
                <Quiet>Nothing in the calendar.</Quiet>
              ) : (
                calendar.today.map((e, i) => (
                  <Line
                    key={e.id}
                    first={i === 0}
                    title={e.title ?? "Event"}
                    value={e.allDay || !e.eventTime ? "All day" : clock(e.eventTime)}
                  />
                ))
              )}
            </Card>
          </Animated.View>

          {calendar.later.length > 0 ? (
            <Animated.View entering={rise(3)}>
              <Card>
                <CardTitle>Coming up</CardTitle>
                {calendar.later.slice(0, 5).map((e, i) => (
                  <Line
                    key={e.id}
                    first={i === 0}
                    title={e.title ?? "Event"}
                    value={dayWords(e.eventDate)}
                  />
                ))}
              </Card>
            </Animated.View>
          ) : null}
        </View>
      </ScrollView>
    </Screen>
  );
}

function CardTitle({ children }: { children: string }) {
  return (
    <AppText
      variant="caption"
      tone="tertiary"
      accessibilityRole="header"
      style={{ marginBottom: space.xs }}
    >
      {children}
    </AppText>
  );
}

function Quiet({ children }: { children: string }) {
  return (
    <AppText variant="footnote" tone="secondary">
      {children}
    </AppText>
  );
}

function Reading() {
  return (
    <View style={{ gap: space.sm }} accessibilityLabel="Reading">
      <Skeleton width={190} height={15} />
      <Skeleton width={150} height={15} />
    </View>
  );
}

function Shifts({
  shifts,
  empty,
  name,
}: {
  shifts: ShiftRow[];
  empty: string;
  name: (s: ShiftRow) => string | null;
}) {
  if (shifts.length === 0) return <Quiet>{empty}</Quiet>;
  return (
    <>
      {shifts.map((s, i) => {
        const who = name(s);
        return (
          <Line
            key={s.id ?? i}
            first={i === 0}
            title={who ?? s.role ?? "Shift"}
            detail={who ? s.role : null}
            value={shiftHours(s)}
          />
        );
      })}
    </>
  );
}

function Line({
  first,
  title,
  detail,
  value,
}: {
  first: boolean;
  title: string;
  detail?: string | null;
  value: string;
}) {
  return (
    <>
      {first ? null : <Hairline />}
      <View
        accessible
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          columnGap: space.md,
          paddingVertical: space.md,
        }}
      >
        <View style={{ flexShrink: 1 }}>
          <AppText variant="bodyMedium" numberOfLines={2}>
            {title}
          </AppText>
          {detail ? (
            <AppText variant="caption" tone="tertiary">
              {detail}
            </AppText>
          ) : null}
        </View>
        <AppText variant="footnote" tone="secondary" style={{ fontVariant: ["tabular-nums"] }}>
          {value}
        </AppText>
      </View>
    </>
  );
}
