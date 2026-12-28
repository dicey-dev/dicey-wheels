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

export const PreferencesSection = memo(function PreferencesSection({ settings, updateSettings }:
  Pick<AppContextValue, 'settings' | 'updateSettings'>) {
  const save = (patch: Partial<AppSettings>) => void saveSettings(updateSettings, patch);
  return (
    <Section title="Preferences">
      <ChoiceRow label="Units" options={UNITS} value={settings.unitSystem}
        onChange={unitSystem => save({ unitSystem })} />
      <ChoiceRow label="Map style" options={MAP_STYLES} value={settings.mapStyle}
        onChange={mapStyle => save({ mapStyle })} />
      <StepperRow label="Max heart rate" detail="Sets your heart-rate zones" unit="bpm" step={1} min={120} max={230}
        value={settings.riderMaxHrBpm} onChange={riderMaxHrBpm => save({ riderMaxHrBpm })} />
      <ToggleRow label="Shift light"
        detail={`Calls SHIFT from ${settings.bikeProfile.shiftLightRpm.toLocaleString('en-US')} rpm`}
        value={settings.shiftLightEnabled} onChange={shiftLightEnabled => save({ shiftLightEnabled })} />
    </Section>
  );
});
