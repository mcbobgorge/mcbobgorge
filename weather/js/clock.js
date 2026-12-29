// Dates and hours in a place's own time zone.

export const HOUR = 3600e3;
const local = Intl.DateTimeFormat().resolvedOptions().timeZone;

export class Clock {
  constructor(zone = local) {
    this.zone = zone;
    const make = (options) => new Intl.DateTimeFormat('en-US', { timeZone: zone, ...options });
    this.formats = {
      hour: make({ hour: 'numeric' }),
      minute: make({ hour: 'numeric', minute: '2-digit' }),
      day: make({ weekday: 'short' }),
      date: make({ weekday: 'short', month: 'short', day: 'numeric' }),
      full: make({ year: 'numeric', month: 'short', day: 'numeric' }),
      parts: make({ hourCycle: 'h23', hour: '2-digit', year: 'numeric', month: '2-digit', day: '2-digit' }),
      zone: make({ timeZoneName: 'short' }),
    };
    this.whole = +make({ minute: 'numeric' }).format(Math.floor(Date.now() / HOUR) * HOUR) === 0;
  }

  hour(t) { return this.formats[this.whole ? 'hour' : 'minute'].format(t); } // 3 PM, or 3:30 PM where zones run on the half hour
  minute(t) { return this.formats.minute.format(t); } // 3:05 PM
  day(t) { return this.formats.day.format(t); } // Tue
  date(t) { return this.formats.date.format(t); } // Tue, Dec 29

  /** { key: '2026-12-29', h: 15 } */
  parts(t) {
    const p = Object.fromEntries(this.formats.parts.formatToParts(t).map((x) => [x.type, x.value]));
    return { key: `${p.year}-${p.month}-${p.day}`, h: +p.hour };
  }

  /** The zone's short name, only when it is not the reader's own. */
  suffix(t) {
    if (this.zone === local) return '';
    const mine = new Clock().parts(t), there = this.parts(t);
    if (mine.key === there.key && mine.h === there.h) return '';
    return ` ${this.formats.zone.formatToParts(t).find((x) => x.type === 'timeZoneName')?.value ?? ''}`;
  }
}

/** "now", "in 5 hours", "40 min ago", "in 3 days" */
export function fromNow(t, now = Date.now()) {
  const min = Math.round((t - now) / 60e3), far = Math.abs(min);
  if (min <= 0 && min > -3) return 'now';
  const say = (n, unit) => `${n} ${unit}${n === 1 || unit === 'min' ? '' : 's'}`;
  const size = far < 90 ? say(far, 'min') : far < 48 * 60 ? say(Math.round(far / 60), 'hour') : far < 60 * 24 * 60 ? say(Math.round(far / 1440), 'day') : far < 24 * 43800 ? say(Math.round(far / 43800), 'month') : say(Math.round(far / 525960), 'year');
  return min < 0 ? `${size} ago` : `in ${size}`;
}
