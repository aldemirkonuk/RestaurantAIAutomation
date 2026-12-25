import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/api/client";
import { useSession } from "@/state/session";
import { trackGuidance } from "./analytics";
import { TOUR_REGISTRY } from "./content";
import { readGuidance, tipFor, withPages } from "./tipRules";
import { PAGE_TOUR_IDS, type GuidanceState, type PageTourId } from "./types";

interface GuidanceContextValue {
  tipVisibleFor: PageTourId | null;
  activeTour: PageTourId | null;
  tourStepIndex: number;
  startTour: (pageId: PageTourId) => void;
  nextTourStep: () => void;
  skipTour: () => void;
  dismissTip: (pageId: PageTourId) => void;
  resetTips: () => void;
  onboarding: {
    menu_uploaded: boolean;
    vendor_added: boolean;
    team_member_invited: boolean;
    completed_at: string | null;
  } | null;
}

const GuidanceContext = createContext<GuidanceContextValue | null>(null);

export function GuidanceProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const userId = useSession((s) => s.user?.id);
  const houseId = useSession((s) => s.user?.restaurantId);
  // Not while locked: nothing private is asked for before the gate is passed.
  const enabled = useSession((s) => s.status === "signedIn") && !!userId;
  const qc = useQueryClient();
  const [offered, setOffered] = useState<PageTourId | null>(null);
  const [activeTour, setActiveTour] = useState<PageTourId | null>(null);
  const [tourStepIndex, setTourStepIndex] = useState(0);

  useEffect(() => {
    setOffered(null);
    setActiveTour(null);
    setTourStepIndex(0);
  }, [userId]);

  const prefsKey = useMemo(() => ["user-preferences", userId], [userId]);
  const prefsQuery = useQuery({
    queryKey: prefsKey,
    enabled,
    staleTime: 30_000,
    queryFn: async () => {
      const res = await api<{ preferences: Record<string, unknown> }>(
        `/users/${userId}/preferences`,
      );
      return res.preferences ?? {};
    },
  });

  const onboardingQuery = useQuery({
    queryKey: ["onboarding-progress", userId, houseId],
    enabled,
    staleTime: 30_000,
    retry: 1,
    queryFn: async () => {
      try {
        return await api<NonNullable<GuidanceContextValue["onboarding"]>>(
          "/onboarding/progress",
        );
      } catch {
        return null;
      }
    },
  });

  const guidance = useMemo(
    () => readGuidance(prefsQuery.data),
    [prefsQuery.data],
  );

  // Only what changed is sent (the server deep-merges), and it shows at once:
  // a tip that lingers after "Got it" gets pressed again.
  const { mutate: savePages } = useMutation({
    mutationFn: async (input: { pages: GuidanceState["pages"]; showTips?: boolean }) => {
      if (!userId) return;
      return api(`/users/${userId}/preferences`, {
        method: "PATCH",
        body: {
          preferences: {
            guidance: {
              pages: input.pages,
              ...(input.showTips ? { global: { hide_all_tips: false } } : {}),
            },
          },
        },
      });
    },
    onMutate: async ({ pages }) => {
      await qc.cancelQueries({ queryKey: prefsKey });
      qc.setQueryData<Record<string, unknown>>(prefsKey, (saved) =>
        withPages(saved, pages),
      );
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: prefsKey }),
  });

  const tipVisibleFor = tipFor({
    pathname,
    guidance: enabled ? guidance : null,
    touring: activeTour !== null,
    offeredThisLaunch: offered,
  });

  useEffect(() => {
    if (!tipVisibleFor || offered === tipVisibleFor) return;
    setOffered(tipVisibleFor);
    trackGuidance("tip_shown", { pageId: tipVisibleFor });
  }, [tipVisibleFor, offered]);

  const startTour = useCallback(
    (pageId: PageTourId) => {
      trackGuidance("tour_started", { pageId });
      setActiveTour(pageId);
      setTourStepIndex(0);
      savePages({ pages: { [pageId]: { tip: "completed", tour: "in_progress" } } });
    },
    [savePages],
  );

  const endTour = useCallback(
    (outcome: "completed" | "skipped") => {
      if (!activeTour) return;
      trackGuidance(outcome === "completed" ? "tour_completed" : "tour_skipped", {
        pageId: activeTour,
      });
      savePages({ pages: { [activeTour]: { tour: outcome } } });
      setActiveTour(null);
      setTourStepIndex(0);
    },
    [activeTour, savePages],
  );

  const nextTourStep = useCallback(() => {
    if (!activeTour) return;
    const next = tourStepIndex + 1;
    if (next >= (TOUR_REGISTRY[activeTour] ?? []).length) {
      endTour("completed");
      return;
    }
    trackGuidance("tour_step", { pageId: activeTour, step: next });
    setTourStepIndex(next);
  }, [activeTour, tourStepIndex, endTour]);

  const skipTour = useCallback(() => endTour("skipped"), [endTour]);

  const dismissTip = useCallback(
    (pageId: PageTourId) => {
      trackGuidance("tip_dismissed", { pageId });
      savePages({ pages: { [pageId]: { tip: "dismissed" } } });
    },
    [savePages],
  );

  const resetTips = useCallback(() => {
    setOffered(null);
    savePages({
      pages: Object.fromEntries(
        PAGE_TOUR_IDS.map((id) => [id, { tip: "unseen" as const }]),
      ),
      showTips: true,
    });
  }, [savePages]);

  const value: GuidanceContextValue = {
    tipVisibleFor,
    activeTour,
    tourStepIndex,
    startTour,
    nextTourStep,
    skipTour,
    dismissTip,
    resetTips,
    onboarding: onboardingQuery.data ?? null,
  };

  return (
    <GuidanceContext.Provider value={value}>{children}</GuidanceContext.Provider>
  );
}

export function useGuidanceOptional() {
  return useContext(GuidanceContext);
}
