import { bikeHealth, type BikeHealthInput } from '@/components/garage/bikeHealth';
import { rideNotice, type RideNoticeInput } from '../rideAlerts';

const calm: RideNoticeInput = {
  recorderState: 'recording', pauseReason: null, saveFailed: false, bikeConnected: true, bikeSeenThisRide: true,
  coolantTempC: 88, coolantText: '88°C', batteryVoltage: 14.1,
};

describe('rideNotice', () => {
  it('says nothing while everything is normal', () => {
    expect(rideNotice(calm)).toBeNull();
    expect(rideNotice({ ...calm, recorderState: 'idle', bikeConnected: false })).toBeNull();
  });

  it('warns about heat, a lost bike and a weak battery', () => {
    expect(rideNotice({ ...calm, coolantTempC: 108, coolantText: '108°C' })).toMatchObject({ kind: 'coolant', tone: 'warning' });
    expect(rideNotice({ ...calm, bikeConnected: false })).toMatchObject({ kind: 'disconnected', tone: 'warning' });
    expect(rideNotice({ ...calm, batteryVoltage: 11.6 })).toMatchObject({ kind: 'battery', tone: 'warning' });
  });

  it('does not call a ride without a bike a fault', () => {
    expect(rideNotice({ ...calm, bikeConnected: false, bikeSeenThisRide: false })).toBeNull();
  });

  it('treats a pause as calm, and heat as more important than a pause', () => {
    expect(rideNotice({ ...calm, recorderState: 'paused', pauseReason: 'auto', bikeConnected: false }))
      .toMatchObject({ kind: 'autoPaused', tone: 'neutral' });
    expect(rideNotice({ ...calm, recorderState: 'paused', coolantTempC: 110 })?.kind).toBe('coolant');
  });
});

describe('bikeHealth', () => {
  const fine: BikeHealthInput = { state: 'connected', faults: 0, milOn: false, batteryVoltage: 12.8, coolantTempC: 85 };

  it('only calls a connected bike nominal', () => {
    expect(bikeHealth(fine)).toEqual({ tone: 'good', text: 'All systems nominal' });
    expect(bikeHealth({ ...fine, state: 'disconnected' }).tone).toBe('neutral');
    expect(bikeHealth({ ...fine, state: 'error' }).tone).toBe('warning');
  });

  it('names what is wrong', () => {
    expect(bikeHealth({ ...fine, faults: 1 }).text).toBe('1 fault code stored');
    expect(bikeHealth({ ...fine, faults: 3 })).toEqual({ tone: 'warning', text: '3 fault codes stored' });
    expect(bikeHealth({ ...fine, milOn: true }).tone).toBe('warning');
    expect(bikeHealth({ ...fine, batteryVoltage: 11.9 }).text).toContain('11.9 V');
    expect(bikeHealth({ ...fine, coolantTempC: 110 }).text).toContain('hot');
  });
});
