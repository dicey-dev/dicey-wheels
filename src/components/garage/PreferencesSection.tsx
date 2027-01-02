import { memo } from 'react';
import type { AppContextValue } from '@/state/AppContext';
import type { AppSettings, MapStyleId, UnitSystem } from '@/types';
import { ChoiceRow, saveSettings, Section, StepperRow, ToggleRow } from './ui';

const UNITS: ReadonlyArray<{ value: UnitSystem; label: string }> = [
  { value: 'metric', label: 'km/h' },
  { value: 'imperial', label: 'mph' },
];
const MAP_STYLES: ReadonlyArray<{ value: MapStyleId; label: string }> = [
  { value: 'dark', label: 'Dark' },
  { value: 'streets', label: 'Streets' },
  { value: 'satellite', label: 'Satellite' },
  { value: 'terrain', label: 'Terrain' },
];

type Props = Pick<AppContextValue, 'settings' | 'updateSettings'>;

/** What the dial shows. */
export const PreferencesSection = memo(function PreferencesSection({ settings, updateSettings }: Props) {
  const save = (patch: Partial<AppSettings>) => void saveSettings(updateSettings, patch);
  const bike = settings.bikeProfile;
  return (
    <Section>
      <ChoiceRow label="Units" options={UNITS} value={settings.unitSystem} onChange={unitSystem => save({ unitSystem })} />
      <ToggleRow label="Shift light" detail="Lights the pips, the HUD and the watch" value={settings.shiftLightEnabled}
        onChange={shiftLightEnabled => save({ shiftLightEnabled })} />
      {settings.shiftLightEnabled && (
        <StepperRow label="Shift at" unit="rpm" step={100} min={Math.ceil(bike.redlineRpm / 200) * 100} max={bike.redlineRpm}
          value={bike.shiftLightRpm}
          onChange={shiftLightRpm => save({ bikeProfile: { ...bike, shiftLightRpm } })} />
      )}
    </Section>
  );
});

export const MapAndHeartSection = memo(function MapAndHeartSection({ settings, updateSettings }: Props) {
  const save = (patch: Partial<AppSettings>) => void saveSettings(updateSettings, patch);
  return (
    <Section>
      <ChoiceRow label="Map style" options={MAP_STYLES} value={settings.mapStyle} onChange={mapStyle => save({ mapStyle })} />
      <StepperRow label="Max heart rate" detail="Sets your heart-rate zones" unit="bpm" step={1} min={120} max={230}
        value={settings.riderMaxHrBpm} onChange={riderMaxHrBpm => save({ riderMaxHrBpm })} />
    </Section>
  );
});
