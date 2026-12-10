// Keep the due time across short app, power and Wi-Fi eligibility windows.
export interface VolunteerSchedule {
  nextAt: number;
  failures: number;
}

export const VOLUNTEER_START_WINDOW_MS = 30 * 60_000;

export function loadVolunteerSchedule(key: string): VolunteerSchedule {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (Number.isSafeInteger(saved?.nextAt) && saved.nextAt >= 0 &&
        Number.isSafeInteger(saved.failures) && saved.failures >= 0 && saved.failures <= 7) return saved;
  } catch { /* Missing or obsolete scheduling metadata can be regenerated. */ }
  return { nextAt: 0, failures: 0 };
}

export function volunteerRetry(failures: number, event: Pick<CloseEvent, 'code' | 'reason'>): VolunteerSchedule {
  const hint = event.code === 4008 && /^rate_limited:(\d{1,8})$/.exec(event.reason);
  const minimum = hint ? Number(hint[1]) : (event.code === 4008 ? 60_001 : 0);
  const window = Math.min(60_000, 1000 * 2 ** failures);
  return { failures: Math.min(failures + 1, 7),
    nextAt: Date.now() + minimum + Math.ceil(window * (0.5 + Math.random() / 2)) };
}
