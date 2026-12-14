import { join } from 'node:path';
import { readOperatorJson, writeOperatorJsonAtomic } from './admission-operator-files.js';

const DAY = 86_400_000;
const LIMIT = 256;
type Row = { id: string; days: [number, number][] };

/** Local UTC-hour observations of authenticated links. No schedules go on the wire. */
export class ReplicaHours {
  private rows = new Map<string, Map<number, number>>();
  private path: string;
  constructor(directory: string) {
    this.path = join(directory, 'replica-hours.json');
    try {
      const rows = readOperatorJson(this.path, 65536) as Row[];
      for (const { id, days } of rows.slice(0, LIMIT)) {
        if (typeof id === 'string' && Array.isArray(days))
          this.rows.set(id, new Map(days.slice(-4).filter(([d,m]) => Number.isInteger(d)
            && Number.isInteger(m) && m > 0 && m <= 0xffffff)));
      }
    } catch { /* Missing or unusable history falls back to existing placement. */ }
  }

  observe(ids: Iterable<string>, now: number) {
    const day = Math.floor(now / DAY);
    const bit = 1 << Math.floor((now % DAY) / 3600000);
    let changed = false;
    for (const [id, days] of this.rows) {
      for (const d of days.keys()) if (d < day - 3 || d > day) { days.delete(d); changed = true; }
      if (!days.size) this.rows.delete(id);
    }
    for (const id of ids) {
      const days = this.rows.get(id) ?? new Map<number,number>();
      if (!this.rows.has(id) && this.rows.size >= LIMIT) continue;
      const previous = days.get(day) ?? 0;
      if (previous & bit) continue;
      days.set(day, previous | bit);
      this.rows.set(id, days);
      changed = true;
    }
    if (changed) writeOperatorJsonAtomic(this.path,
      [...this.rows].map(([id,days]) => ({id, days:[...days]})), 65536);
  }

  mask(id: string, now: number) {
    const day = Math.floor(now / DAY);
    const days = this.rows.get(id);
    const [a,b,c] = [1,2,3].map(offset => days?.get(day-offset) ?? 0);
    return (a & b) | (a & c) | (b & c);
  }
}
