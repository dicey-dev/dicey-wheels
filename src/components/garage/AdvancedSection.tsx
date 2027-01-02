import { memo } from 'react';
import { StyleSheet, Text } from 'react-native';
import { MetricStrip } from '@/components/gauges/MetricStrip';
import { ActionButton, isObdBusy, useSimulatorLauncher } from '@/components/live/shared';
import type { AppContextValue } from '@/state/AppContext';
import { colors, spacing } from '@/theme/colors';
import { fonts } from '@/theme/typography';
import { HandshakeLog } from './HandshakeLog';
import { Disclosure, Section, SettingRow } from './ui';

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
    <Section>
      <SettingRow label="Bike simulator" detail={simulatorDetail}>
        <ActionButton label={demo ? 'Stop' : 'Start'} busy={launching}
          disabled={rideActive || (connected && !demo) || (!demo && isObdBusy(obdState))}
          onPress={() => void (demo ? disconnectObd().catch(() => {}) : launch())} />
      </SettingRow>
      <Disclosure label="Handshake log"><HandshakeLog /></Disclosure>
      <Disclosure label="Bike profile">
        <Text style={styles.name}>{bike.make} {bike.model} · {bike.year}</Text>
        <MetricStrip columns={2} metrics={[
          { label: 'Engine', value: String(bike.displacementCc), unit: 'cc' },
          { label: 'Redline', value: bike.redlineRpm.toLocaleString('en-US'), unit: 'rpm' },
          { label: 'Shift light', value: bike.shiftLightRpm.toLocaleString('en-US'), unit: 'rpm' },
          { label: 'Fuel tank', value: bike.fuelTankLiters.toFixed(1), unit: 'L' },
        ]} />
      </Disclosure>
    </Section>
  );
});

const styles = StyleSheet.create({
  name: { color: colors.text, fontSize: 14, fontFamily: fonts.medium, marginBottom: spacing.md },
});
