import React from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { Ionicons } from "@expo/vector-icons";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { PressableScale } from "@/components/ui/PressableScale";
import { AppText } from "@/components/ui/AppText";
import { CountBadge } from "@/components/ui/IconButton";
import { color, space, touchTarget } from "@/design/tokens";
import { spring } from "@/design/motion";
import { useFeed } from "@/api/queries";
import { todayBadge } from "@/components/today/feedView";

type IconName = keyof typeof Ionicons.glyphMap;

const TAB_META: Record<string, { label: string; icon: IconName; iconActive: IconName }> = {
  index: { label: "Today", icon: "today-outline", iconActive: "today" },
  cellar: { label: "Cellar", icon: "wine-outline", iconActive: "wine" },
  supply: { label: "Supply", icon: "cube-outline", iconActive: "cube" },
  team: { label: "Team", icon: "people-outline", iconActive: "people" },
  insights: { label: "Insights", icon: "stats-chart-outline", iconActive: "stats-chart" },
};

function TabItem({
  routeName,
  focused,
  onPress,
  badge,
}: {
  routeName: string;
  focused: boolean;
  onPress: () => void;
  badge?: { text: string; spoken: string } | null;
}) {
  const meta = TAB_META[routeName];
  const lift = useSharedValue(focused ? 1 : 0);

  React.useEffect(() => {
    lift.value = withSpring(focused ? 1 : 0, spring.settle);
  }, [focused, lift]);

  // The mark grows out from under the icon you chose.
  const markStyle = useAnimatedStyle(() => ({
    opacity: lift.value,
    transform: [{ scaleX: 0.4 + 0.6 * lift.value }],
  }));

  if (!meta) return null;

  return (
    <PressableScale
      onPress={onPress}
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        minHeight: touchTarget + space.sm,
        paddingVertical: space.xs,
      }}
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={badge ? `${meta.label}, ${badge.spoken}` : meta.label}
    >
      <View style={{ width: 52, height: 30, alignItems: "center", justifyContent: "center" }}>
        <Animated.View
          style={[
            {
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              borderRadius: 999,
              backgroundColor: color.wineTintStrong,
            },
            markStyle,
          ]}
        />
        <Ionicons
          name={focused ? meta.iconActive : meta.icon}
          size={22}
          color={focused ? color.seal : color.inkTertiary}
        />
        <CountBadge text={badge?.text ?? null} style={{ top: -3, right: 2 }} />
      </View>
      <AppText
        variant="caption"
        tone={focused ? "wine" : "tertiary"}
        numberOfLines={1}
        maxFontSizeMultiplier={1.3}
        style={{ marginTop: space.xs, fontSize: 11 }}
      >
        {meta.label}
      </AppText>
    </PressableScale>
  );
}

export function TabBar({ state, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const { data: feed } = useFeed();
  const pending = todayBadge(feed);

  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: "row",
        backgroundColor: color.surface,
        borderTopWidth: 1,
        borderTopColor: color.hairline,
        paddingBottom: Math.max(insets.bottom, space.sm),
        paddingTop: space.xs,
      }}
    >
      {state.routes.map((route, index) => (
        <TabItem
          key={route.key}
          routeName={route.name}
          focused={state.index === index}
          badge={route.name === "index" ? pending : undefined}
          onPress={() => {
            const event = navigation.emit({
              type: "tabPress",
              target: route.key,
              canPreventDefault: true,
            });
            if (state.index !== index && !event.defaultPrevented) {
              navigation.navigate(route.name);
            }
          }}
        />
      ))}
    </View>
  );
}
