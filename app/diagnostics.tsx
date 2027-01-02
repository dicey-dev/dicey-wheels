import React, { useCallback, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AllPidsView } from '@/components/live/AllPidsView';
import { DiagnosticsView } from '@/components/live/DiagnosticsView';
import { ObdTerminal } from '@/components/live/ObdTerminal';
import { SegmentedControl, SegmentOption, WaitingForBike } from '@/components/live/shared';
import { useDtcDiagnostics } from '@/components/live/useDtcDiagnostics';
import { useAppState } from '@/state/AppContext';
import { colors, spacing } from '@/theme/colors';
import { heading } from '@/theme/typography';

type BenchTool = 'faults' | 'pids' | 'terminal';

const TOOLS: ReadonlyArray<SegmentOption<BenchTool>> = [
  { value: 'faults', label: 'Fault codes' },
  { value: 'pids', label: 'Live PIDs' },
  { value: 'terminal', label: 'Terminal' },
];

// Every adapter log line updates app state; the memoized list skips the updates it does not show.
const AllPids = React.memo(AllPidsView);

/** Bench tools, one tap below Garage. */
export default function DiagnosticsScreen() {
  const router = useRouter();
  const {
    settings, obdState, autoConnectActive, autoConnectStatus, obdSnapshot, ecuInfo, obdLogs,
    sendRawObdCommand, readDtcs, clearDtcs,
  } = useAppState();
  const [tool, setTool] = useState<BenchTool>('faults');
  const connected = obdState === 'connected';
  // Held here so results survive switching between the three tools.
  const dtc = useDtcDiagnostics({ connected, readDtcs, clearDtcs });
  const goBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/garage');
  }, [router]);
  const openConnection = useCallback(
    () => router.navigate({ pathname: '/garage', params: { section: 'bike', at: String(Date.now()) } }),
    [router]
  );

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.header}>
        <Pressable onPress={goBack} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back to Garage"
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}>
          <Ionicons name="chevron-back" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">Diagnostics</Text>
      </View>
      <View style={styles.switch}>
        <SegmentedControl options={TOOLS} value={tool} onChange={setTool} />
      </View>
      <View style={styles.body}>
        {!connected ? (
          <ScrollView contentContainerStyle={styles.content}>
            <WaitingForBike state={obdState} autoConnectStatus={autoConnectActive ? autoConnectStatus : null}
              rememberedName={settings.lastDeviceTransport === 'simulator' ? null : settings.lastDeviceName}
              onConnect={openConnection} />
          </ScrollView>
        ) : tool === 'faults' ? (
          <DiagnosticsView ecuInfo={ecuInfo} batteryVoltage={obdSnapshot.batteryVoltage} dtc={dtc} />
        ) : tool === 'pids' ? (
          <AllPids snapshot={obdSnapshot} ecuInfo={ecuInfo} />
        ) : (
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
            automaticallyAdjustKeyboardInsets>
            <ObdTerminal connected logs={obdLogs} sendRawObdCommand={sendRawObdCommand} onClearCodes={dtc.confirmClear} />
          </ScrollView>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, height: 52, paddingHorizontal: spacing.sm },
  back: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { ...heading, fontSize: 20 },
  switch: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  body: { flex: 1 },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.md },
  pressed: { opacity: 0.6 },
});
