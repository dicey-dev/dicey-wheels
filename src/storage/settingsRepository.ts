import type { AppSettings } from '@/types';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_CALIBRATION_OFFSETS,
  SCRAMBLER_400X_PROFILE,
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
    // Migrate legacy v1 approximated Scrambler 400X ratios (2.517 primary) to verified factory ratios (2.839)
    if (
      mergedProfile.id === SCRAMBLER_400X_PROFILE.id &&
      Math.abs(mergedProfile.primaryRatio - 2.517) < 0.01
    ) {
      mergedProfile.primaryRatio = SCRAMBLER_400X_PROFILE.primaryRatio;
      mergedProfile.finalDriveRatio = SCRAMBLER_400X_PROFILE.finalDriveRatio;
      mergedProfile.gearRatios = [...SCRAMBLER_400X_PROFILE.gearRatios];
      mergedProfile.rearTireCircumferenceM = SCRAMBLER_400X_PROFILE.rearTireCircumferenceM;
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
