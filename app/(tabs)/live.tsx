import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AllPidsView } from '@/components/live/AllPidsView';
import { CockpitView } from '@/components/live/CockpitView';
import { DiagnosticsView } from '@/components/live/DiagnosticsView';
import {
  ConnectPrompt,
  ObdStatusPill,
  SegmentedControl,
  SegmentOption,
  useSimulatorLauncher,
} from '@/components/live/shared';
import { useDtcDiagnostics } from '@/components/live/useDtcDiagnostics';
import { useAppState } from '@/state/AppContext';
import { colors, spacing } from '@/theme/colors';

type LiveTab = 'cockpit' | 'pids' | 'diagnostics';

const TABS: ReadonlyArray<SegmentOption<LiveTab>> = [
  { value: 'cockpit', label: 'Cockpit' },
  { value: 'pids', label: 'All PIDs' },
  { value: 'diagnostics', label: 'Diagnostics' },
];

// Every adapter log line updates app state; memoized views skip the updates they do not show.
const Cockpit = React.memo(CockpitView);
const AllPids = React.memo(AllPidsView);

export default function LiveBikeDataScreen() {
  const router = useRouter();
  const {
    settings,
    obdState,
    obdDevice,
    obdSnapshot,
    ecuInfo,
    obdLogs,
    liveSample,
    activeRideStats,
    connectSimulator,
    sendRawObdCommand,
    readDtcs,
    clearDtcs,
  } = useAppState();
  const [tab, setTab] = useState<LiveTab>('cockpit');
  const { launching, launch } = useSimulatorLauncher(connectSimulator);

  const connected = obdState === 'connected';
  // Held here so results survive switching between the three views.
  const dtc = useDtcDiagnostics({ connected, readDtcs, clearDtcs });
  const openGarage = useCallback(() => router.push('/garage'), [router]);

  const prompt = connected ? null : (
    <ConnectPrompt
      state={obdState}
      launching={launching}
      onConnect={openGarage}
      onSimulate={launch}
    />
  );

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <ObdStatusPill
          state={obdState}
          device={obdDevice}
          batteryVoltage={obdSnapshot.batteryVoltage}
          onPress={openGarage}
        />
        <SegmentedControl options={TABS} value={tab} onChange={setTab} />
      </View>
      <View style={styles.body}>
        {tab === 'cockpit' && (
          <Cockpit
            snapshot={obdSnapshot}
            liveSample={liveSample}
            stats={activeRideStats}
            settings={settings}
            header={prompt}
          />
        )}
        {tab === 'pids' && (
          <AllPids snapshot={obdSnapshot} ecuInfo={ecuInfo} emptyState={prompt} />
        )}
        {tab === 'diagnostics' && (
          <DiagnosticsView
            connected={connected}
            ecuInfo={ecuInfo}
            batteryVoltage={obdSnapshot.batteryVoltage}
            dtc={dtc}
            logs={obdLogs}
            sendRawObdCommand={sendRawObdCommand}
            header={prompt}
          />
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: { gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  body: { flex: 1 },
});
