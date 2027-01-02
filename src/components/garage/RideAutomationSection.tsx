import { memo } from 'react';
import type { AppContextValue } from '@/state/AppContext';
import { colors } from '@/theme/colors';
import { saveSettings, Section, ToggleRow } from './ui';

export const RideAutomationSection = memo(function RideAutomationSection({
  settings, updateSettings, overlaySupported, overlayPermissionGranted, hudVisible, toggleHud, requestOverlayPermission,
}: Pick<AppContextValue, 'settings' | 'updateSettings' | 'overlaySupported' | 'overlayPermissionGranted'> & {
  hudVisible: boolean;
  toggleHud: () => void;
  requestOverlayPermission: AppContextValue['requestOverlayPermission'];
}) {
  const needsPermission = overlaySupported && !overlayPermissionGranted;
  return (
    <Section>
      <ToggleRow label="Ignition auto-pause"
        detail="Pauses automatically when bike ignition/OBD disconnects and resumes when it reconnects. Manual pause always stays paused."
        value={settings.autoPauseEnabled}
        onChange={autoPauseEnabled => void saveSettings(updateSettings, { autoPauseEnabled })} />
      <ToggleRow label="Floating HUD"
        detail={!overlaySupported ? 'Needs the Android build of Dicey Wheels'
          : needsPermission ? 'Android permission needed. Turn on to allow it.'
            : hudVisible ? 'Showing over other apps' : 'Allowed. Shows speed and revs over navigation apps.'}
        detailColor={needsPermission ? colors.warning : hudVisible ? colors.accent : undefined}
        value={hudVisible} disabled={!overlaySupported} onChange={toggleHud} />
      {overlaySupported && (
        <ToggleRow label="Show HUD by itself"
          detail={settings.autoHudEnabled && needsPermission ? 'Waiting for the Android permission'
            : 'Appears when you leave the app during a ride, and goes when you return'}
          detailColor={settings.autoHudEnabled && needsPermission ? colors.warning : undefined}
          value={settings.autoHudEnabled}
          onChange={autoHudEnabled => {
            void saveSettings(updateSettings, { autoHudEnabled });
            if (autoHudEnabled && needsPermission) void requestOverlayPermission().catch(() => {});
          }} />
      )}
      <ToggleRow label="Keep screen awake" detail="While a ride is recording" value={settings.keepScreenAwake}
        onChange={keepScreenAwake => void saveSettings(updateSettings, { keepScreenAwake })} />
    </Section>
  );
});
