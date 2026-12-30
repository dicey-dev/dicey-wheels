import { memo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MetricStrip } from '@/components/gauges/MetricStrip';
import { ActionButton, Collapsible, isObdBusy, useSimulatorLauncher } from '@/components/live/shared';
import type { AppContextValue } from '@/state/AppContext';
import { colors, spacing } from '@/theme/colors';
import { body, numeral } from '@/theme/typography';
import { HandshakeLog } from './HandshakeLog';
import { Disclosure, Rows, SettingRow } from './ui';

const HOOKUP_STEPS = [
  'With the ignition off, locate the red 6-pin Euro 5 connector under the seat.',
  'Attach the 6-pin to 16-pin adapter, then plug in your Bluetooth OBD-II adapter.',
  'Turn the ignition on. Pair Classic adapters in Android Bluetooth settings, or scan in Garage for BLE. Tap your adapter to connect.',
];

type AdvancedProps = Pick<AppContextValue,
  'settings' | 'obdState' | 'obdDevice' | 'connectSimulator' | 'disconnectObd'
> & { rideActive: boolean };

export const AdvancedSection = memo(function AdvancedSection({
  settings, obdState, obdDevice, connectSimulator, disconnectObd, rideActive,
}: AdvancedProps) {
  const { launching, launch } = useSimulatorLauncher(connectSimulator);
  const bike = settings.bikeProfile;
  const connected = obdState === 'connected';
  const demo = connected && obdDevice?.transport === 'simulator';
  const simulatorDetail = rideActive
    ? 'Finish the current ride before changing where data comes from'
    : demo ? 'Running. Everything on screen is simulated.'
      : connected ? 'Disconnect the bike to use the simulator'
        : 'Explore the app with a simulated bike. Demo rides stay out of your totals.';
  return (
    <Collapsible title="Advanced" summary={demo ? 'Demo running' : undefined} summaryColor={colors.purple}>
      <Rows>
        <SettingRow label="Virtual Bike Simulator" detail={simulatorDetail}>
          <ActionButton label={demo ? 'Stop' : 'Start'} busy={launching}
            disabled={rideActive || (connected && !demo) || (!demo && isObdBusy(obdState))}
            onPress={() => void (demo ? disconnectObd().catch(() => {}) : launch())} />
        </SettingRow>
        <Disclosure label="OBD handshake log"><HandshakeLog /></Disclosure>
        <Disclosure label="6-pin OBD-II hookup guide">
          <View style={styles.steps}>
            {HOOKUP_STEPS.map((step, index) => (
              <View key={step} style={styles.step}>
                <Text style={styles.marker}>{index + 1}</Text>
                <Text style={[styles.body, styles.flex]}>{step}</Text>
              </View>
            ))}
          </View>
        </Disclosure>
        <Disclosure label="Bike profile">
          <Text style={styles.name}>{bike.make} {bike.model} · {bike.year}</Text>
          <MetricStrip columns={2} metrics={[
            { label: 'Engine', value: String(bike.displacementCc), unit: 'cc' },
            { label: 'Redline', value: bike.redlineRpm.toLocaleString('en-US'), unit: 'rpm' },
            { label: 'Shift light', value: bike.shiftLightRpm.toLocaleString('en-US'), unit: 'rpm' },
            { label: 'Fuel tank', value: bike.fuelTankLiters.toFixed(1), unit: 'L' },
          ]} />
        </Disclosure>
      </Rows>
    </Collapsible>
  );
});

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body,
  name: { color: colors.text, fontSize: 14, fontWeight: '600', marginBottom: spacing.md },
  steps: { gap: spacing.md },
  step: { flexDirection: 'row', gap: spacing.md },
  marker: { ...numeral, color: colors.accent, fontSize: 13, lineHeight: 19, width: 12 },
});
