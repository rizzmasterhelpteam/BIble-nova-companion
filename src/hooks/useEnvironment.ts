import { useMemo } from 'react';
import {
  ENVIRONMENTS,
  getEnvironmentForHour,
  type EnvironmentId,
  type EnvironmentMeta,
} from '../../shared/types';

const STORAGE_KEY = 'bnv_ui_environment';

export interface StoredEnvironmentPref {
  environmentId: EnvironmentId;
  autoDayNight: boolean;
}

export function loadLocalEnvironmentPref(): StoredEnvironmentPref {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredEnvironmentPref>;
      if (parsed.environmentId && ENVIRONMENTS.some((e) => e.id === parsed.environmentId)) {
        return {
          environmentId: parsed.environmentId,
          autoDayNight: parsed.autoDayNight !== false,
        };
      }
    }
  } catch {
    // ignore storage failures
  }
  return {
    environmentId: getEnvironmentForHour(new Date().getHours()),
    autoDayNight: true,
  };
}

export function saveLocalEnvironmentPref(pref: StoredEnvironmentPref): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pref));
  } catch {
    // ignore
  }
}

export function useEnvironment(
  preferredId: EnvironmentId,
  autoDayNight: boolean
): EnvironmentMeta {
  return useMemo(() => {
    const resolvedId = autoDayNight
      ? getEnvironmentForHour(new Date().getHours())
      : preferredId;
    return ENVIRONMENTS.find((e) => e.id === resolvedId) || ENVIRONMENTS[0];
  }, [preferredId, autoDayNight]);
}
