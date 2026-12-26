import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { AppContextValue } from '@/state/AppContext';
import { DtcCode } from '@/types';
import { errorText, resultHaptic, tapHaptic } from './shared';

export interface DtcDiagnostics {
  /** null until a scan has completed on the current connection. */
  codes: DtcCode[] | null;
  scannedAt: number | null;
  error: string | null;
  busy: 'scan' | 'clear' | null;
  scan: () => void;
  confirmClear: () => void;
}

/** Trouble-code scan and clear state. Results belong to one connection and reset with it. */
export function useDtcDiagnostics({
  connected,
  readDtcs,
  clearDtcs,
}: {
  connected: boolean;
  readDtcs: AppContextValue['readDtcs'];
  clearDtcs: AppContextValue['clearDtcs'];
}): DtcDiagnostics {
  const [codes, setCodes] = useState<DtcCode[] | null>(null);
  const [scannedAt, setScannedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'scan' | 'clear' | null>(null);
  const busyRef = useRef(false);
  const sessionRef = useRef(0);

  useEffect(() => {
    sessionRef.current += 1;
    busyRef.current = false;
    setCodes(null);
    setScannedAt(null);
    setError(null);
    setBusy(null);
  }, [connected]);

  const run = useCallback(
    async (kind: 'scan' | 'clear') => {
      if (busyRef.current) return;
      busyRef.current = true;
      const session = sessionRef.current;
      setBusy(kind);
      setError(null);
      try {
        if (kind === 'clear' && !(await clearDtcs())) {
          throw new Error(
            'The ECU refused to clear codes. Switch the ignition on with the engine off, then try again.'
          );
        }
        // Always read back: a fault that is still present returns immediately.
        const found = await readDtcs();
        if (session !== sessionRef.current) return;
        setCodes(found);
        setScannedAt(Date.now());
        resultHaptic(true);
      } catch (err) {
        if (session !== sessionRef.current) return;
        setError(errorText(err));
        resultHaptic(false);
      } finally {
        if (session === sessionRef.current) {
          busyRef.current = false;
          setBusy(null);
        }
      }
    },
    [clearDtcs, readDtcs]
  );

  const scan = useCallback(() => {
    tapHaptic();
    void run('scan');
  }, [run]);

  const confirmClear = useCallback(() => {
    tapHaptic();
    Alert.alert(
      'Clear trouble codes?',
      'This turns off the engine warning light and erases stored codes and freeze-frame data. It does not repair the fault.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Continue',
          onPress: () =>
            Alert.alert(
              'Erase for good?',
              'Readiness monitors reset too, and the bike needs a full drive cycle to complete them again. Note any codes you want to keep first.',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Clear codes', style: 'destructive', onPress: () => void run('clear') },
              ]
            ),
        },
      ]
    );
  }, [run]);

  return { codes, scannedAt, error, busy, scan, confirmClear };
}
