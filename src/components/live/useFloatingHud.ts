import { useCallback, useEffect, useRef } from 'react';
import { Alert, AppState } from 'react-native';
import { useAppState } from '@/state/AppContext';
import { errorText, tapHaptic } from './shared';

/**
 * Floating HUD switch. Android grants "draw over other apps" on its own settings page, so a first
 * request is remembered and finished when the rider comes back with the permission on.
 */
export function useFloatingHud(): { visible: boolean; toggle: () => void } {
  const {
    overlayPermissionGranted,
    overlayVisible,
    toggleOverlay,
    requestOverlayPermission,
    refreshOverlayPermission,
  } = useAppState();
  const awaitingPermission = useRef(false);
  const toggleRef = useRef(toggleOverlay);
  toggleRef.current = toggleOverlay;

  const run = useCallback(async () => {
    try {
      await toggleRef.current();
    } catch (error) {
      Alert.alert('Floating HUD is not available', errorText(error));
    }
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || !awaitingPermission.current) return;
      awaitingPermission.current = false;
      void refreshOverlayPermission().then((granted) => (granted ? run() : undefined));
    });
    return () => subscription.remove();
  }, [refreshOverlayPermission, run]);

  const toggle = useCallback(() => {
    tapHaptic();
    if (overlayPermissionGranted || overlayVisible) {
      void run();
      return;
    }
    Alert.alert(
      'Float the HUD over other apps',
      'Android asks once before an app may draw over others. Switch on Dicey Wheels, come back, and the HUD appears by itself.',
      [
        { text: 'Not now', style: 'cancel' },
        {
          text: 'Allow',
          onPress: () => {
            awaitingPermission.current = true;
            requestOverlayPermission().catch((error) => {
              awaitingPermission.current = false;
              Alert.alert('Floating HUD is not available', errorText(error));
            });
          },
        },
      ]
    );
  }, [overlayPermissionGranted, overlayVisible, requestOverlayPermission, run]);

  return { visible: overlayVisible, toggle };
}
