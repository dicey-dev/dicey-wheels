import type { AppSettings } from '@/types';
import { DEFAULT_APP_SETTINGS } from '@/config/bikeProfile';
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
    return {
      ...DEFAULT_APP_SETTINGS,
      ...stored,
      bikeProfile: { ...DEFAULT_APP_SETTINGS.bikeProfile, ...stored.bikeProfile },
    };
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    await writeAppValue(await this.getExecutor(), SETTINGS_KEY, JSON.stringify(settings));
  }
}

export const settingsRepository = new SettingsRepository();
