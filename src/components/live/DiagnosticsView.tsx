import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppContextValue } from '@/state/AppContext';
import { colors, fontMono, radii, spacing } from '@/theme/colors';
import { DtcCode, EcuInfo, ObdLogEntry } from '@/types';
import { ObdTerminal } from './ObdTerminal';
import { ActionButton, BATTERY_WARNING_V, IconName, SectionTitle } from './shared';
import { DtcDiagnostics } from './useDtcDiagnostics';

export interface DiagnosticsViewProps {
  connected: boolean;
  ecuInfo: EcuInfo | null;
  batteryVoltage: number | null;
  dtc: DtcDiagnostics;
  logs: ObdLogEntry[];
  sendRawObdCommand: AppContextValue['sendRawObdCommand'];
  header?: React.ReactNode;
}

export const DiagnosticsView: React.FC<DiagnosticsViewProps> = ({
  connected,
  ecuInfo,
  batteryVoltage,
  dtc,
  logs,
  sendRawObdCommand,
  header,
}) => (
  <ScrollView
    contentContainerStyle={styles.content}
    keyboardShouldPersistTaps="handled"
    automaticallyAdjustKeyboardInsets
    showsVerticalScrollIndicator={false}
  >
    {header}
    <EcuCard ecuInfo={ecuInfo} batteryVoltage={batteryVoltage} />
    <TroubleCodes connected={connected} ecuInfo={ecuInfo} dtc={dtc} />
    <ObdTerminal
      connected={connected}
      logs={logs}
      sendRawObdCommand={sendRawObdCommand}
      onClearCodes={dtc.confirmClear}
    />
  </ScrollView>
);

const EcuCard = React.memo(function EcuCard({
  ecuInfo,
  batteryVoltage,
}: {
  ecuInfo: EcuInfo | null;
  batteryVoltage: number | null;
}) {
  const volts = batteryVoltage ?? ecuInfo?.batteryVoltage ?? null;
  const lowBattery = volts !== null && volts < BATTERY_WARNING_V;
  return (
    <View style={styles.section}>
      <SectionTitle title="ECU info" />
      <View style={styles.card}>
        <InfoRow label="VIN" value={ecuInfo?.vin} />
        <InfoRow label="Calibration ID" value={ecuInfo?.calibrationId} />
        <InfoRow label="ECU name" value={ecuInfo?.ecuName} />
        <InfoRow label="Protocol" value={ecuInfo?.protocol} />
        <InfoRow label="Adapter" value={ecuInfo?.adapterVersion} />
        <InfoRow
          label="Engine warning light"
          value={ecuInfo ? (ecuInfo.milOn ? 'ON' : 'OFF') : null}
          color={ecuInfo?.milOn ? colors.red : colors.green}
        />
        <InfoRow
          label="Code count"
          value={ecuInfo ? String(ecuInfo.dtcCount) : null}
          color={ecuInfo && ecuInfo.dtcCount > 0 ? colors.red : undefined}
        />
        <InfoRow
          label="Battery"
          value={volts === null ? null : `${volts.toFixed(1)} V${lowBattery ? ' (low)' : ''}`}
          color={lowBattery ? colors.red : undefined}
          last
        />
      </View>
    </View>
  );
});

const InfoRow: React.FC<{
  label: string;
  value: string | null | undefined;
  color?: string;
  last?: boolean;
}> = ({ label, value, color = colors.text, last = false }) => (
  <View style={[styles.infoRow, last && styles.infoRowLast]}>
    <Text style={styles.infoLabel}>{label}</Text>
    <Text style={[styles.infoValue, { color: value ? color : colors.textMuted }]} selectable>
      {value || '—'}
    </Text>
  </View>
);

const TroubleCodes: React.FC<{
  connected: boolean;
  ecuInfo: EcuInfo | null;
  dtc: DtcDiagnostics;
}> = ({ connected, ecuInfo, dtc }) => {
  const { codes, busy, error, scannedAt } = dtc;
  const reported = ecuInfo?.dtcCount ?? 0;
  return (
    <View style={styles.section}>
      <SectionTitle
        title="Trouble codes"
        trailing={
          scannedAt !== null ? (
            <Text style={styles.scanTime}>
              Scanned {new Date(scannedAt).toLocaleTimeString()}
            </Text>
          ) : null
        }
      />
      <View style={styles.actions}>
        <ActionButton
          label="Scan DTCs"
          icon="search"
          variant="primary"
          busy={busy === 'scan'}
          disabled={!connected || busy !== null}
          onPress={dtc.scan}
          style={styles.action}
        />
        <ActionButton
          label="Clear DTCs"
          icon="trash-outline"
          busy={busy === 'clear'}
          disabled={!connected || busy !== null}
          onPress={dtc.confirmClear}
          style={styles.action}
        />
      </View>

      {error !== null && (
        <Notice icon="alert-circle" color={colors.red} title="Request failed" body={error} />
      )}
      {codes === null ? (
        error === null && (
          <Text style={styles.hint}>
            {connected
              ? 'Scan to read stored and pending codes from the ECU.'
              : 'Connect to the bike to scan for codes.'}
          </Text>
        )
      ) : codes.length > 0 ? (
        codes.map((code) => <DtcRow key={`${code.status}-${code.code}`} code={code} />)
      ) : reported > 0 ? (
        // An empty reply can also mean the read was missed, so never call that a clean bill.
        <Notice
          icon="warning"
          color={colors.amber}
          title="Codes reported but not read"
          body={`The ECU counts ${reported} stored ${reported === 1 ? 'code' : 'codes'}, but the scan returned none. Scan again.`}
        />
      ) : (
        <Notice
          icon="checkmark-circle"
          color={colors.green}
          title="No Fault Codes Found"
          body="The ECU returned no stored or pending codes."
        />
      )}
    </View>
  );
};

const DtcRow: React.FC<{ code: DtcCode }> = ({ code }) => {
  const stored = code.status === 'stored';
  const color = stored ? colors.red : colors.amber;
  return (
    <View style={[styles.card, styles.dtc, { borderColor: color }]}>
      <View style={styles.dtcTop}>
        <Text style={styles.dtcCode} selectable>
          {code.code}
        </Text>
        <View
          style={[
            styles.severity,
            { backgroundColor: stored ? colors.redMuted : colors.amberMuted },
          ]}
        >
          <Text style={[styles.severityText, { color }]}>
            {stored ? 'STORED FAULT' : 'PENDING'}
          </Text>
        </View>
        <Text style={styles.system}>{code.system}</Text>
      </View>
      <Text style={styles.dtcDescription}>{code.description}</Text>
    </View>
  );
};

const Notice: React.FC<{ icon: IconName; color: string; title: string; body: string }> = ({
  icon,
  color,
  title,
  body,
}) => (
  <View style={[styles.card, styles.notice, { borderColor: color }]}>
    <Ionicons name={icon} size={26} color={color} />
    <View style={styles.noticeText}>
      <Text style={[styles.noticeTitle, { color }]}>{title}</Text>
      <Text style={styles.noticeBody}>{body}</Text>
    </View>
  </View>
);

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.xxl, gap: spacing.xl },
  section: { gap: spacing.sm },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.lg,
    paddingVertical: spacing.sm + 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  infoRowLast: { borderBottomWidth: 0 },
  infoLabel: { color: colors.textSecondary, fontSize: 13 },
  infoValue: {
    flex: 1,
    textAlign: 'right',
    fontSize: 13,
    fontWeight: '700',
    fontFamily: fontMono,
  },
  scanTime: { color: colors.textMuted, fontSize: 11, fontVariant: ['tabular-nums'] },
  actions: { flexDirection: 'row', gap: spacing.sm },
  action: { flex: 1 },
  hint: { color: colors.textSecondary, fontSize: 13, paddingVertical: spacing.xs },
  dtc: { paddingVertical: spacing.md, gap: 6 },
  dtcTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  dtcCode: { color: colors.text, fontSize: 20, fontWeight: '900', fontFamily: fontMono },
  severity: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 3 },
  severityText: { fontSize: 10, fontWeight: '900', letterSpacing: 0.5 },
  system: {
    marginLeft: 'auto',
    color: colors.textSecondary,
    fontSize: 12,
    textTransform: 'capitalize',
  },
  dtcDescription: { color: colors.text, fontSize: 13, lineHeight: 19 },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
  },
  noticeText: { flex: 1 },
  noticeTitle: { fontSize: 15, fontWeight: '800' },
  noticeBody: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, marginTop: 2 },
});
