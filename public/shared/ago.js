// "5 minutes ago" and friends, from a number of milliseconds.
const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function agoText(ms) {
  if (ms < MIN) return '< 1 minute ago';
  const days = ms / DAY;
  const [n, unit] = ms < HOUR ? [ms / MIN, 'minute']
    : ms < DAY ? [ms / HOUR, 'hour']
      : days < 30 ? [days, 'day']
        : days < 365 ? [Math.max(1, days / 30.44), 'month']
          : [days / 365, 'year'];
  const k = Math.floor(n);
  return `${k} ${unit}${k === 1 ? '' : 's'} ago`;
}
