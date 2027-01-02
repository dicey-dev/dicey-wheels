import {
  DIAL_START_DEG, DIAL_STOP_DEG, DIAL_SWEEP_DEG, dialMaxThousands, needleAngle, odometerDrums, redZoneStartRpm, shiftPips,
} from '../dialMath';

describe('needle', () => {
  it('sweeps the scale and rests on its stop without an engine', () => {
    expect(needleAngle(0, 10_000)).toBe(DIAL_START_DEG);
    expect(needleAngle(5000, 10_000)).toBe(DIAL_START_DEG + DIAL_SWEEP_DEG / 2);
    expect(needleAngle(99_999, 10_000)).toBe(DIAL_START_DEG + DIAL_SWEEP_DEG);
    expect(needleAngle(null, 10_000)).toBe(DIAL_STOP_DEG);
    expect(needleAngle(NaN, 10_000)).toBe(DIAL_STOP_DEG);
  });

  it('fits the scale and red band to the engine', () => {
    expect(dialMaxThousands(9500)).toBe(10);
    expect(dialMaxThousands(12_500)).toBe(13);
    expect(redZoneStartRpm(9500)).toBe(8500);
  });
});

describe('shift pips', () => {
  it('lights one by one, then flashes at the shift point', () => {
    expect([6999, 7000, 7500, 8000].map((rpm) => shiftPips(rpm, 8500).lit)).toEqual([0, 1, 2, 3]);
    expect(shiftPips(8499, 8500).flash).toBe(false);
    expect(shiftPips(8500, 8500)).toEqual({ lit: 3, flash: true });
  });

  it('stays dark with the shift light off, whichever way off is written', () => {
    for (const off of [null, 0]) expect(shiftPips(9500, off)).toEqual({ lit: 0, flash: false });
    expect(shiftPips(null, 8500)).toEqual({ lit: 0, flash: false });
  });
});

describe('odometer', () => {
  it('rolls tenths without rounding up early', () => {
    expect(odometerDrums(0)).toEqual({ digits: [0, 0, 0, 0, 0], leading: 3 });
    expect(odometerDrums(42.09).digits).toEqual([0, 0, 4, 2, 0]);
    expect(odometerDrums(42.3)).toEqual({ digits: [0, 0, 4, 2, 3], leading: 2 });
    expect(odometerDrums(1234.5).leading).toBe(0);
    expect(odometerDrums(NaN).digits).toEqual([0, 0, 0, 0, 0]);
  });
});
