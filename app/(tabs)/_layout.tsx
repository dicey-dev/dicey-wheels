import { memo, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ComponentProps, FC } from 'react';
import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GarageIcon, type IconProps, RouteRibbonIcon, TachIcon } from '@/components/icons/DiceyIcons';
import { useAppState } from '@/state/AppContext';
import { colors } from '@/theme/colors';
import { fonts } from '@/theme/typography';

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

const TABS: Record<string, { title: string; Icon: FC<IconProps> }> = {
  index: { title: 'Ride', Icon: TachIcon },
  rides: { title: 'Rides', Icon: RouteRibbonIcon },
  garage: { title: 'Garage', Icon: GarageIcon },
};
const BAR_HEIGHT = 62;

export default function TabLayout() {
  const { recorderState } = useAppState();
  return <Navigation rideActive={recorderState === 'recording' || recorderState === 'paused'} />;
}

const Navigation = memo(function Navigation({ rideActive }: { rideActive: boolean }) {
  return (
    <Tabs tabBar={(props) => <ChronoTabBar {...props} rideActive={rideActive} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.bg } }}>
      <Tabs.Screen name="index" options={{ title: 'Ride' }} />
      <Tabs.Screen name="rides" options={{ title: 'Rides' }} />
      <Tabs.Screen name="garage" options={{ title: 'Garage' }} />
      {/* Old Live Data links land on Diagnostics. */}
      <Tabs.Screen name="live" options={{ href: null }} />
    </Tabs>
  );
});

/**
 * Three tabs. During a ride the bar folds away on the Ride screen, so no glove can leave it by
 * accident. Anywhere else it stays, otherwise a ride started from the watch would trap the rider.
 */
function ChronoTabBar({ state, navigation, rideActive }: TabBarProps & { rideActive: boolean }) {
  const { bottom } = useSafeAreaInsets();
  const focused = state.routes[state.index]?.name;
  const hidden = rideActive && focused === 'index';
  const shown = useRef(new Animated.Value(hidden ? 0 : 1)).current;
  const [folded, setFolded] = useState(hidden);

  useEffect(() => {
    if (!hidden) setFolded(false);
    const animation = Animated.timing(shown, {
      toValue: hidden ? 0 : 1, duration: 240, easing: Easing.inOut(Easing.quad), useNativeDriver: false,
    });
    animation.start(({ finished }) => {
      if (finished && hidden) setFolded(true);
    });
    return () => animation.stop();
  }, [hidden, shown]);

  const height = shown.interpolate({ inputRange: [0, 1], outputRange: [0, BAR_HEIGHT + bottom] });
  return (
    <Animated.View style={[styles.clip, { height, opacity: shown }]} pointerEvents={hidden ? 'none' : 'auto'}
      accessibilityElementsHidden={folded} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}>
      <View style={[styles.bar, { paddingBottom: bottom }]} accessibilityRole="tablist">
        {state.routes.map((route) => {
          const tab = TABS[route.name];
          if (!tab) return null;
          const active = route.name === focused;
          const color = active ? colors.accent : colors.textMuted;
          return (
            <Pressable key={route.key} accessibilityRole="tab" accessibilityState={{ selected: active }}
              accessibilityLabel={tab.title} style={styles.tab}
              onPress={() => {
                const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!active && !event.defaultPrevented) navigation.navigate(route.name);
              }}>
              {active && <View style={styles.active} />}
              <tab.Icon size={23} color={color} />
              <Text style={[styles.label, { color }]} allowFontScaling={false}>{tab.title}</Text>
            </Pressable>
          );
        })}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden', backgroundColor: colors.bg },
  bar: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: colors.border },
  tab: { flex: 1, height: BAR_HEIGHT - 1, alignItems: 'center', justifyContent: 'center', gap: 4 },
  active: { position: 'absolute', top: -1, width: 28, height: 2, borderRadius: 1, backgroundColor: colors.accent },
  label: { fontFamily: fonts.medium, fontSize: 11.5 },
});
