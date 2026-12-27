import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppContextValue } from '@/state/AppContext';
import { colors, radii, spacing } from '@/theme/colors';
import { body, numeral } from '@/theme/typography';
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
      <SectionTitle title="Engine control unit" />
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
          label="Scan codes"
          variant="primary"
          busy={busy === 'scan'}
          disabled={!connected || busy !== null}
          onPress={dtc.scan}
          style={styles.action}
        />
        <ActionButton
          label="Clear codes"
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
          title="No fault codes"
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
    <View style={[styles.card, styles.dtc]}>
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
            {stored ? 'Stored' : 'Pending'}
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
  <View style={[styles.card, styles.notice]}>
    <Ionicons name={icon} size={24} color={color} />
    <View style={styles.noticeText}>
      <Text style={[styles.noticeTitle, { color }]}>{title}</Text>
      <Text style={styles.noticeBody}>{body}</Text>
    </View>
  </View>
);

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.xxxl },
  section: { gap: spacing.md },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    paddingHorizontal: spacing.lg,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.lg,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  infoRowLast: { borderBottomWidth: 0 },
  infoLabel: { color: colors.textSecondary, fontSize: 14 },
  infoValue: { ...numeral, flex: 1, textAlign: 'right', fontSize: 13 },
  scanTime: { color: colors.textMuted, fontSize: 12, fontVariant: ['tabular-nums'] },
  actions: { flexDirection: 'row', gap: spacing.sm },
  action: { flex: 1 },
  hint: body,
  dtc: { paddingVertical: spacing.lg, gap: spacing.sm },
  dtcTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  dtcCode: { ...numeral, fontSize: 20 },
  severity: { borderRadius: radii.pill, paddingHorizontal: 10, paddingVertical: 3 },
  severityText: { fontSize: 11, fontWeight: '700' },
  system: {
    marginLeft: 'auto',
    color: colors.textMuted,
    fontSize: 12,
    textTransform: 'capitalize',
  },
  dtcDescription: { color: colors.text, fontSize: 14, lineHeight: 20 },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.lg,
  },
  noticeText: { flex: 1 },
  noticeTitle: { fontSize: 15, fontWeight: '700' },
  noticeBody: { ...body, marginTop: 2 },
});
