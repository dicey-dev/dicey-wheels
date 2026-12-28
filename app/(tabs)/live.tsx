import React, { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AllPidsView } from '@/components/live/AllPidsView';
import { DiagnosticsView } from '@/components/live/DiagnosticsView';
import { LiveStatusBar } from '@/components/live/LiveStatusBar';
import { OverviewView } from '@/components/live/OverviewView';
import { RiderCard } from '@/components/live/RiderCard';
import {
  Collapsible,
  SegmentedControl,
  SegmentOption,
  WaitingForBike,
} from '@/components/live/shared';
import { useDtcDiagnostics } from '@/components/live/useDtcDiagnostics';
import { useAppState } from '@/state/AppContext';
import { colors, spacing } from '@/theme/colors';

type LiveTab = 'overview' | 'pids' | 'diagnostics';

const TABS: ReadonlyArray<SegmentOption<LiveTab>> = [
  { value: 'overview', label: 'Overview' },
  { value: 'pids', label: 'All PIDs' },
  { value: 'diagnostics', label: 'Diagnostics' },
];

// Every adapter log line updates app state; memoized views skip the updates they do not show.
const riderGroup = (
  <Collapsible title="Rider · Galaxy Watch">
    <RiderCard />
  </Collapsible>
);
const Overview = React.memo(OverviewView);
const AllPids = React.memo(AllPidsView);

export default function LiveBikeDataScreen() {
  const router = useRouter();
  const {
    settings,
    obdState,
    autoConnectActive,
    autoConnectStatus,
    obdSnapshot,
    ecuInfo,
    obdLogs,
    watchState,
    sendRawObdCommand,
    readDtcs,
    clearDtcs,
  } = useAppState();
  const [tab, setTab] = useState<LiveTab>('overview');

  const connected = obdState === 'connected';
  // Held here so results survive switching between the three views.
  const dtc = useDtcDiagnostics({ connected, readDtcs, clearDtcs });
  const openGarage = useCallback(
    () => router.navigate({ pathname: '/garage', params: { section: 'bike', at: String(Date.now()) } }),
    [router]
  );

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <LiveStatusBar />
        <SegmentedControl options={TABS} value={tab} onChange={setTab} />
      </View>
      <View style={styles.body}>
        {!connected ? (
          <ScrollView contentContainerStyle={styles.waiting}>
            <WaitingForBike
              state={obdState}
              autoConnectStatus={autoConnectActive ? autoConnectStatus : null}
              rememberedName={
                settings.lastDeviceTransport === 'simulator' ? null : settings.lastDeviceName
              }
              onConnect={openGarage}
            />
            {tab === 'overview' && watchState === 'connected' ? riderGroup : null}
          </ScrollView>
        ) : tab === 'overview' ? (
          <Overview snapshot={obdSnapshot} ecuInfo={ecuInfo} settings={settings} rider={riderGroup} />
        ) : tab === 'pids' ? (
          <AllPids snapshot={obdSnapshot} ecuInfo={ecuInfo} />
        ) : (
          <DiagnosticsView
            ecuInfo={ecuInfo}
            batteryVoltage={obdSnapshot.batteryVoltage}
            dtc={dtc}
            logs={obdLogs}
            sendRawObdCommand={sendRawObdCommand}
          />
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.lg,
  },
  body: { flex: 1 },
  waiting: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.md },
});
