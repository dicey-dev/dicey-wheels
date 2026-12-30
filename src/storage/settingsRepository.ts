import type { AppSettings } from '@/types';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_BIKE_PROFILE,
  DEFAULT_CALIBRATION_OFFSETS,
} from '@/config/bikeProfile';
import {
  getDatabase,
  parseJson,
  readAppValue,
  SqlExecutorProvider,
  writeAppValue,
} from './database';

const SETTINGS_KEY = 'app_settings';

export class SettingsRepository {
  constructor(private readonly getExecutor: SqlExecutorProvider = getDatabase) {}

  /** Stored settings over the defaults, so settings added in later versions get a value. */
  async getSettings(): Promise<AppSettings> {
    const json = await readAppValue(await this.getExecutor(), SETTINGS_KEY);
    const stored = parseJson<Partial<AppSettings>>(json, {});
    const mergedProfile = {
      ...DEFAULT_APP_SETTINGS.bikeProfile,
      ...stored.bikeProfile,
    };
    // Migrate legacy v1 approximated default ratios (2.517 primary) to current defaults (2.839)
    if (
      mergedProfile.id === DEFAULT_BIKE_PROFILE.id &&
      Math.abs(mergedProfile.primaryRatio - 2.517) < 0.01
    ) {
      mergedProfile.primaryRatio = DEFAULT_BIKE_PROFILE.primaryRatio;
      mergedProfile.finalDriveRatio = DEFAULT_BIKE_PROFILE.finalDriveRatio;
      mergedProfile.gearRatios = [...DEFAULT_BIKE_PROFILE.gearRatios];
      mergedProfile.rearTireCircumferenceM = DEFAULT_BIKE_PROFILE.rearTireCircumferenceM;
    }
    return {
      ...DEFAULT_APP_SETTINGS,
      ...stored,
      calibration: {
        ...DEFAULT_CALIBRATION_OFFSETS,
        ...stored.calibration,
      },
      bikeProfile: mergedProfile,
    };
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    await writeAppValue(await this.getExecutor(), SETTINGS_KEY, JSON.stringify(settings));
  }
}

export const settingsRepository = new SettingsRepository();
