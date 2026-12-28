import { memo } from 'react';
import type { AppContextValue } from '@/state/AppContext';
import { colors } from '@/theme/colors';
import { saveSettings, Section, ToggleRow } from './ui';

export const RideAutomationSection = memo(function RideAutomationSection({
  settings, updateSettings, overlaySupported, overlayPermissionGranted, hudVisible, toggleHud,
}: Pick<AppContextValue, 'settings' | 'updateSettings' | 'overlaySupported' | 'overlayPermissionGranted'> & {
  hudVisible: boolean;
  toggleHud: () => void;
}) {
  const needsPermission = overlaySupported && !overlayPermissionGranted;
  return (
    <Section title="Ride behavior">
      <ToggleRow label="Ignition auto-pause"
        detail="Pauses automatically when bike ignition/OBD disconnects and resumes when it reconnects. Manual pause always stays paused."
        value={settings.autoPauseEnabled}
        onChange={autoPauseEnabled => void saveSettings(updateSettings, { autoPauseEnabled })} />
      <ToggleRow label="Keep screen awake" detail="While a ride is recording" value={settings.keepScreenAwake}
        onChange={keepScreenAwake => void saveSettings(updateSettings, { keepScreenAwake })} />
      <ToggleRow label="Floating HUD"
        detail={!overlaySupported ? 'Needs the Android build of Dicey Wheels'
          : needsPermission ? 'Android permission needed. Turn on to allow it.'
            : hudVisible ? 'Showing over other apps' : 'Allowed. Shows speed and revs over navigation apps.'}
        detailColor={needsPermission ? colors.amber : hudVisible ? colors.accent : undefined}
        value={hudVisible} disabled={!overlaySupported} onChange={toggleHud} />
    </Section>
  );
});
