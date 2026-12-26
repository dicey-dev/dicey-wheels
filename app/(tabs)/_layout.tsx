import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useAppState } from '@/state/AppContext';
import { colors } from '@/theme/colors';

const tabs = [
  { name: 'index', title: 'Record', icon: 'speedometer', outline: 'speedometer-outline' },
  { name: 'live', title: 'Live Data', icon: 'pulse', outline: 'pulse-outline' },
  { name: 'rides', title: 'Rides', icon: 'map', outline: 'map-outline' },
  { name: 'garage', title: 'Garage', icon: 'bluetooth', outline: 'bluetooth-outline' },
] as const;

export default function TabLayout() {
  const { recorderState, obdState } = useAppState();
  return <Navigation recording={recorderState === 'recording'} connected={obdState === 'connected'} />;
}

const Navigation = memo(function Navigation({ recording, connected }: {
  recording: boolean;
  connected: boolean;
}) {
  return (
    <Tabs screenOptions={{
      headerShown: false,
      sceneStyle: { backgroundColor: colors.bg },
      tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border },
      tabBarActiveTintColor: colors.accent,
      tabBarInactiveTintColor: colors.textMuted,
      tabBarLabelStyle: { fontWeight: '700', fontSize: 11 },
    }}>
      {tabs.map(({ name, title, icon, outline }) => {
        const status = name === 'index' && recording ? 'Recording'
          : name === 'live' && connected ? 'Connected' : null;
        return (
          <Tabs.Screen key={name} name={name} options={{
            title,
            tabBarAccessibilityLabel: status ? `${title}, ${status}` : title,
            tabBarIcon: ({ color, focused, size }) => (
              <View>
                <Ionicons name={focused ? icon : outline} size={size} color={color} />
                {status && <View style={[styles.dot, {
                  backgroundColor: name === 'index' ? colors.red : colors.green,
                }]} />}
              </View>
            ),
          }} />
        );
      })}
    </Tabs>
  );
});

const styles = StyleSheet.create({
  dot: {
    position: 'absolute', top: -1, right: -5, width: 11, height: 11, borderRadius: 6,
    borderColor: colors.surface, borderWidth: 2,
  },
});
