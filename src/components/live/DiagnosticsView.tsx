import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppContextValue } from '@/state/AppContext';
import { colors, radii, spacing } from '@/theme/colors';
import { body, code as codeText, numeral } from '@/theme/typography';
import { DtcCode, EcuInfo, ObdLogEntry } from '@/types';
import { ObdTerminal } from './ObdTerminal';
import { ActionButton, BATTERY_WARNING_V, Collapsible, IconName } from './shared';
import { DtcDiagnostics } from './useDtcDiagnostics';

export interface DiagnosticsViewProps {
  ecuInfo: EcuInfo | null;
  batteryVoltage: number | null;
  dtc: DtcDiagnostics;
  logs: ObdLogEntry[];
  sendRawObdCommand: AppContextValue['sendRawObdCommand'];
}

/** Shown only while a bike is connected. Scanning comes first; reference data stays folded. */
export const DiagnosticsView: React.FC<DiagnosticsViewProps> = ({
  ecuInfo,
  batteryVoltage,
  dtc,
  logs,
  sendRawObdCommand,
}) => (
  <ScrollView
    contentContainerStyle={styles.content}
    keyboardShouldPersistTaps="handled"
    automaticallyAdjustKeyboardInsets
    showsVerticalScrollIndicator={false}
  >
    <TroubleCodes ecuInfo={ecuInfo} dtc={dtc} />
    <EcuCard ecuInfo={ecuInfo} batteryVoltage={batteryVoltage} />
    <Collapsible title="Advanced OBD terminal">
      <ObdTerminal
        connected
        logs={logs}
        sendRawObdCommand={sendRawObdCommand}
        onClearCodes={dtc.confirmClear}
      />
    </Collapsible>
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
    <Collapsible title="ECU info">
      <InfoRow label="VIN" value={ecuInfo?.vin} />
      <InfoRow label="Calibration ID" value={ecuInfo?.calibrationId} />
      <InfoRow label="ECU name" value={ecuInfo?.ecuName} />
      <InfoRow label="Protocol" value={ecuInfo?.protocol} />
      <InfoRow label="Adapter" value={ecuInfo?.adapterVersion} />
      <InfoRow
        label="Engine warning light"
        value={ecuInfo ? (ecuInfo.milOn ? 'On' : 'Off') : null}
        color={ecuInfo?.milOn ? colors.red : undefined}
      />
      <InfoRow label="Code count" value={ecuInfo ? String(ecuInfo.dtcCount) : null} />
      <InfoRow
        label="Battery"
        value={volts === null ? null : `${volts.toFixed(1)} V${lowBattery ? ' (low)' : ''}`}
        color={lowBattery ? colors.amber : undefined}
        last
      />
    </Collapsible>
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

const TroubleCodes: React.FC<{ ecuInfo: EcuInfo | null; dtc: DtcDiagnostics }> = ({
  ecuInfo,
  dtc,
}) => {
  const { codes, busy, error, scannedAt } = dtc;
  const reported = ecuInfo?.dtcCount ?? 0;
  const scanned =
    scannedAt === null ? '' : ` Scanned ${new Date(scannedAt).toLocaleTimeString()}.`;
  return (
    <View style={styles.section}>
      {error !== null ? (
        <Notice icon="alert-circle" color={colors.red} title="Scan failed" body={error} />
      ) : codes === null ? (
        <Notice
          icon="scan-outline"
          color={colors.textSecondary}
          title="Not scanned"
          body={
            reported > 0
              ? `The ECU reports ${reported} stored ${reported === 1 ? 'code' : 'codes'}. Scan to read ${reported === 1 ? 'it' : 'them'}.`
              : 'Scan to read stored and pending fault codes from the ECU.'
          }
        />
      ) : codes.length > 0 ? (
        <Notice
          icon="warning"
          color={colors.red}
          title={`${codes.length} fault ${codes.length === 1 ? 'code' : 'codes'}`}
          body={scanned.trim()}
        />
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
          body={`The ECU returned no stored or pending codes.${scanned}`}
        />
      )}

      <ActionButton
        label={codes === null ? 'Scan codes' : 'Scan again'}
        icon="scan-outline"
        variant="primary"
        size="lg"
        busy={busy === 'scan'}
        disabled={busy !== null}
        onPress={dtc.scan}
      />

      {codes?.map((code) => <DtcRow key={`${code.status}-${code.code}`} code={code} />)}

      {((codes?.length ?? 0) > 0 || reported > 0) && (
        <ActionButton
          label="Clear codes"
          icon="trash-outline"
          variant="danger"
          busy={busy === 'clear'}
          disabled={busy !== null}
          onPress={dtc.confirmClear}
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
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxxl, gap: spacing.md },
  section: { gap: spacing.md, paddingBottom: spacing.lg },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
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
  dtc: { paddingVertical: spacing.lg, gap: spacing.sm },
  dtcTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  dtcCode: { ...codeText, color: colors.text, fontSize: 20, fontWeight: '700' },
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
