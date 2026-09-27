// Durations: 30m, 1h, 1h15m; ranges 45m-50m — the canonical form. Also read,
// because they are unambiguous: 1h30 (= 1h30m), and a range with the unit on
// the last side only: 30-40m, 6-8h, 1h-1h30, 2h30-3h, 3-3h30. Nothing else.

import { stripMarkers } from './markers';
import { stripAccents } from './normalize';
import type { Duration } from './types';

// 1h, 30m, 1h15m, or 1h30 with the minutes' `m` left off.
const ONE = /^(?:(\d+)h)?(?:(\d+)m)?$|^(\d+)h(\d+)$/;

function one(s: string): number | undefined {
	const m = s.match(ONE);
	if (!m) return undefined;
	if (m[3] !== undefined) return (Number(m[3]) * 60 + Number(m[4])) * 60;
	if (m[1] === undefined && m[2] === undefined) return undefined;
	return (Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60;
}

/**
 * The low side of a range. A bare number takes the first unit of the high
 * side: `6-8h` is 6h-8h, `30-40m` is 30m-40m, `3-3h30` is 3h-3h30.
 */
function low(s: string, high: string): number | undefined {
	if (!/^\d+$/.test(s)) return one(s);
	const unit = high.match(/^\d+([hm])/)?.[1];
	return unit ? one(s + unit) : undefined;
}

/** Parse a duration value; undefined when it is not in the format. Markers are ignored. */
export function parseDuration(v: unknown): Duration | undefined {
	if (typeof v !== 'string') return undefined;
	const s = stripMarkers(v.normalize('NFC'));
	const parts = s.split('-');
	if (parts.length > 2) return undefined;
	if (parts.length === 1) {
		const seconds = one(parts[0]);
		return seconds === undefined ? undefined : { raw: v, seconds };
	}
	const seconds = low(parts[0], parts[1]);
	const maxSeconds = one(parts[1]);
	if (seconds === undefined || maxSeconds === undefined || maxSeconds <= seconds) return undefined;
	return { raw: v, seconds, maxSeconds };
}

/** Format seconds as the canonical duration: 75 min → '1h15m'. */
export function formatDuration(seconds: number): string {
	const min = Math.round(seconds / 60);
	const h = Math.floor(min / 60);
	const m = min % 60;
	return h && m ? `${h}h${m}m` : h ? `${h}h` : `${m}m`;
}

const NUM = String.raw`(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?)`;
const HOURS = String.raw`(?:h|hr|hrs|heures?|hours?)`;
const MINUTES = String.raw`(?:m|mn|min|mins|minutes?)`;

function num(s: string): number {
	const t = s.replace(',', '.').trim();
	let m: RegExpMatchArray | null;
	if ((m = t.match(/^(\d+)\s+(\d+)\/(\d+)$/))) return +m[1] + +m[2] / +m[3];
	if ((m = t.match(/^(\d+)\/(\d+)$/))) return +m[1] / +m[2];
	return Number(t);
}

/** Minutes in one free-text duration: '2 hrs', '1 1/4 heure', '1 h 30', '30 min'. */
function freeMinutes(s: string, defaultUnit?: 'h' | 'm'): number | undefined {
	const t = s.trim();
	let m: RegExpMatchArray | null;
	if ((m = t.match(new RegExp(`^${NUM}\\s*${HOURS}\\s*(?:(\\d+)\\s*${MINUTES}?)?$`))))
		return num(m[1]) * 60 + Number(m[2] ?? 0);
	if ((m = t.match(new RegExp(`^${NUM}\\s*${MINUTES}$`)))) return num(m[1]);
	if (defaultUnit && (m = t.match(new RegExp(`^${NUM}$`))))
		return num(m[1]) * (defaultUnit === 'h' ? 60 : 1);
	return undefined;
}

/**
 * Best-effort conversion of a malformed duration to the format, for the fix
 * text of E109: '2 hrs' → '2h', '45-50 minutes' → '45m-50m'. Trailing words
 * ('de réfrigération') are dropped; the caller says where they belong.
 */
export function suggestDuration(v: unknown): string | undefined {
	if (typeof v === 'number' && v > 0) return formatDuration(v * 60);
	if (typeof v !== 'string') return undefined;
	let s = stripAccents(stripMarkers(v)).toLowerCase().trim();
	s = s.replace(/\s+(?:de|d'|of|pour|for|au|dans|in)\b.*$/, '').trim();
	const range = s.split(/\s*(?:-|–|\ba\b|\bto\b|\bou\b)\s*/);
	if (range.length === 2) {
		// A bare low side takes the high side's first unit: '3 à 3 h 30' → 3h-3h30m.
		const unit = /^[\d\s.,/]*h/.test(range[1]) ? 'h' : 'm';
		const a = freeMinutes(range[0], unit);
		const b = freeMinutes(range[1]);
		if (a !== undefined && b !== undefined && b > a)
			return `${formatDuration(a * 60)}-${formatDuration(b * 60)}`;
		return undefined;
	}
	const m = freeMinutes(s);
	return m !== undefined && m > 0 ? formatDuration(m * 60) : undefined;
}
