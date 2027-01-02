import { DEFAULT_BIKE_PROFILE as bike } from '@/config/bikeProfile';
import { estimateGear, expectedRpmForGear } from '../gearEstimator';

describe('estimateGear', () => {
  it('recovers every gear from measured speed and revs', () => {
    for (let gear = 1; gear <= 6; gear++) {
      const speed = 15 * gear;
      expect(estimateGear(speed, expectedRpmForGear(speed, gear, bike), bike)).toBe(gear);
    }
  });

  it('shows nothing rather than guessing', () => {
    expect(estimateGear(null, 5000, bike)).toBeNull();
    expect(estimateGear(60, null, bike)).toBeNull();
    expect(estimateGear(4, 2500, bike)).toBeNull();
    // Rolling with the clutch in: revs match no gear.
    expect(estimateGear(90, 1500, bike)).toBeNull();
  });
});
