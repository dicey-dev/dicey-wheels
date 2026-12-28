import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ObdPlugIcon, RouteRibbonIcon, TachIcon, TelemetryPulseIcon,
} from '@/components/icons/DiceyIcons';
import { PulseDot } from '@/components/live/PulseDot';
import { useAppState } from '@/state/AppContext';
import type { RideRecorderState } from '@/telemetry/rideRecorder';
import { colors } from '@/theme/colors';

const tabs = [
  { name: 'index', title: 'Record', Icon: TachIcon },
  { name: 'live', title: 'Live Data', Icon: TelemetryPulseIcon },
  { name: 'rides', title: 'Rides', Icon: RouteRibbonIcon },
  { name: 'garage', title: 'Garage', Icon: ObdPlugIcon },
] as const;

export default function TabLayout() {
  const { recorderState, obdState } = useAppState();
  return <Navigation recorder={recorderState} connected={obdState === 'connected'} />;
}

const Navigation = memo(function Navigation({ recorder, connected }: {
  recorder: RideRecorderState;
  connected: boolean;
}) {
  const { bottom } = useSafeAreaInsets();
  return (
    <Tabs screenOptions={{
      headerShown: false,
      sceneStyle: { backgroundColor: colors.bg },
      tabBarStyle: {
        backgroundColor: colors.bg, borderTopColor: colors.border, borderTopWidth: 1, elevation: 0,
        height: 64 + bottom, paddingBottom: bottom,
      },
      tabBarItemStyle: { paddingVertical: 4 },
      tabBarActiveTintColor: colors.accentBright,
      tabBarInactiveTintColor: colors.textMuted,
      tabBarLabelStyle: { fontWeight: '600', fontSize: 11 },
      tabBarAllowFontScaling: false,
    }}>
      {tabs.map(({ name, title, Icon }) => {
        const status = name === 'index' && recorder !== 'idle' ? (recorder === 'recording' ? 'Recording' : 'Paused')
          : name === 'live' && connected ? 'Connected' : null;
        return (
          <Tabs.Screen key={name} name={name} options={{
            title,
            tabBarAccessibilityLabel: status ? `${title}, ${status}` : title,
            tabBarIconStyle: styles.icon,
            tabBarIcon: ({ color, focused }) => (
              <>
                {focused && <View style={styles.indicator} />}
                <Icon size={23} color={color} />
                {status && (
                  <View style={styles.dot}>
                    {status === 'Recording' ? <PulseDot color={colors.red} size={7} />
                      : status === 'Paused' ? <Ionicons name="pause" size={11} color={colors.amber} />
                      : <View style={styles.connected} />}
                  </View>
                )}
              </>
            ),
          }} />
        );
      })}
    </Tabs>
  );
});

const styles = StyleSheet.create({
  icon: { width: 48, height: 32, alignItems: 'center', justifyContent: 'center' },
  indicator: {
    position: 'absolute', top: -5, width: 24, height: 2.5, borderRadius: 2, backgroundColor: colors.accent,
  },
  dot: { position: 'absolute', top: 2, right: 7, padding: 2, borderRadius: 6, backgroundColor: colors.bg },
  connected: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.green },
});
