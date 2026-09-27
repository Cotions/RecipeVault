// Timing and quantity: E108, E109, E111, W601, W602, plus `yield`.

import { parseDuration, suggestDuration } from '../duration';
import { markedNumber } from '../markers';
import { ALLOWED_KEYS } from '../vocab';
import { stripAccents } from '../normalize';
import { checkKeys, isBlank, isMap, join, show, type RuleContext } from './context';
import { checkAmount } from './ingredients';

const DURATION_FORMAT = 'Durations are written `30m`, `1h`, `1h15m`; ranges `45m-50m`.';
const PLAIN = 'numbers stay plain, markers never go in';

export function checkTimes(ctx: RuleContext): void {
	const times = ctx.fm.times;
	if (isBlank(times) || (isMap(times) && Object.keys(times).length === 0)) {
		ctx.report('W602', 'times', 'no `times`.', 'Add `times:` with the `prep`, `cook` or `rest` times the source states — only those.');
		return;
	}
	if (!isMap(times)) {
		ctx.report('E109', 'times', `\`times: ${show(times)}\` is not a \`{ prep, cook, rest }\` entry.`, `Write \`times: { prep: 20m, cook: 1h }\`. ${DURATION_FORMAT}`);
		return;
	}
	checkKeys(ctx, times, 'times', ALLOWED_KEYS.times);
	for (const key of ALLOWED_KEYS.times) {
		const v = times[key];
		if (v === undefined || v === null) continue;
		if (parseDuration(v)) continue;
		ctx.report('E109', join('times', key), `\`${key}: ${show(v)}\` is not in the duration format.`, durationFix(key, v));
	}
}

function durationFix(key: string, v: unknown): string {
	const guess = suggestDuration(v);
	const marked = markedNumber(v);
	if (marked && !marked.plain)
		return marked.markers === '[+]'
			? `Remove \`${key}\`: ${PLAIN} \`times\`, and a time the source does not state is left out.`
			: `Remove \`${key}\`: ${PLAIN} \`times\`; the step text keeps the time with its marker.`;
	if (marked && guess) return `Write \`${key}: ${guess}\` — ${PLAIN} \`times\`; the doubt (\`${marked.markers}\`) stays in the step text.`;
	if (typeof v === 'string' && /\b(?:nuit|night|overnight)\b/i.test(stripAccents(v)))
		return `An overnight soak or rest is not a duration: remove \`${key}\` and keep it in the step text.`;
	const context =
		typeof v === 'string' && /\s(de|d'|pour|au|dans|of|for|in)\b/i.test(v) ? ' What the time is for goes in the steps.' : '';
	return (guess ? `Write \`${key}: ${guess}\`.` : DURATION_FORMAT) + context;
}

export function checkServings(ctx: RuleContext): void {
	const { fm } = ctx;
	const s = fm.servings;
	const max = fm.servings_max;
	const posInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;

	if (isBlank(s)) {
		if (!isBlank(max)) ctx.report('E108', 'servings_max', '`servings_max` is set without `servings`.', 'A range is `servings` (the low end) plus `servings_max`.');
		else if (isBlank(fm.yield)) ctx.report('W601', 'servings', 'no `servings` (and no `yield`).', 'Add `servings:` if the source says how many it serves, or `yield:` for things not counted in portions.');
	} else if (!posInt(s)) {
		const range = typeof s === 'string' ? s.match(/^\s*(\d+)\s*(?:-|–|à|to|ou|or)\s*(\d+)\s*$/) : null;
		const one = typeof s === 'string' ? s.match(/^\s*(\d+)\b/) : null;
		const marked = markedNumber(s);
		const fix = marked
			? `${/^\d+$/.test(marked.plain) ? `Write \`servings: ${marked.plain}\`` : 'Write the number the source gives'} — ${PLAIN} \`servings\`; the doubt goes in \`servings_note: "${marked.markers}"\`.`
			: range
				? `Write \`servings: ${range[1]}\` and \`servings_max: ${range[2]}\`.`
				: one
					? `Write \`servings: ${one[1]}\`; any remark goes in \`servings_note\`.`
					: 'Write a whole number; a range is `servings` plus `servings_max`; things not counted in portions go in `yield`.';
		ctx.report('E108', 'servings', `\`servings: ${show(s)}\` is not a positive whole number.`, fix);
	}
	if (!isBlank(s) && !isBlank(max)) {
		if (!posInt(max)) {
			const marked = markedNumber(max);
			ctx.report(
				'E108',
				'servings_max',
				`\`servings_max: ${show(max)}\` is not a positive whole number.`,
				marked
					? `Write a plain whole number — ${PLAIN} \`servings_max\`; the doubt goes in \`servings_note: "${marked.markers}"\`.`
					: 'Write a whole number greater than `servings`.'
			);
		} else if (posInt(s) && max <= s)
			ctx.report('E108', 'servings_max', `\`servings_max: ${max}\` is not greater than \`servings: ${s}\`.`, 'Write the high end of the range in `servings_max`, or remove it.');
	}

	const y = fm.yield;
	if (isMap(y)) {
		checkKeys(ctx, y, 'yield', ALLOWED_KEYS.yield);
		checkAmount(ctx, y, 'yield');
	}
}

export function checkOven(ctx: RuleContext): void {
	const oven = ctx.fm.oven;
	if (isBlank(oven)) return;
	const fix = 'Write `oven: { temp: 350, unit: F }`; a range adds `temp_max`.';
	if (!isMap(oven)) {
		const m = String(oven).match(/^\s*(\d{2,3})\s*°?\s*([FC])?\s*$/i);
		ctx.report(
			'E111',
			'oven',
			`\`oven: ${show(oven)}\` is not a \`{ temp, unit }\` entry.`,
			m ? `Write \`oven: { temp: ${m[1]}, unit: ${(m[2] ?? 'F').toUpperCase()} }\`.` : fix
		);
		return;
	}
	checkKeys(ctx, oven, 'oven', ALLOWED_KEYS.oven);
	if (typeof oven.temp !== 'number' || !Number.isFinite(oven.temp)) {
		const marked = markedNumber(oven.temp);
		const digits = (marked ? marked.plain : String(oven.temp ?? '')).match(/\d{2,3}/);
		ctx.report(
			'E111',
			'oven.temp',
			isBlank(oven.temp) ? '`oven.temp` is missing.' : `\`oven.temp: ${show(oven.temp)}\` is not a number.`,
			marked
				? `${digits ? `Write \`temp: ${digits[0]}\`` : 'Write the temperature as a number'} — ${PLAIN} \`oven\`; the doubt (\`${marked.markers}\`) stays in the step text.`
				: digits
					? `Write \`temp: ${digits[0]}\`, with the unit in \`unit\`.`
					: fix
		);
	}
	if (oven.unit !== 'F' && oven.unit !== 'C') {
		const u = typeof oven.unit === 'string' ? oven.unit.replace(/[°\s]/g, '').toUpperCase() : '';
		ctx.report(
			'E111',
			'oven.unit',
			isBlank(oven.unit) ? '`oven.unit` is missing.' : `\`oven.unit: ${show(oven.unit)}\` is not \`F\` or \`C\`.`,
			u === 'F' || u === 'C' ? `Write \`unit: ${u}\`.` : 'Write `unit: F` or `unit: C`; a temperature with no unit on a Quebec card is °F.'
		);
	}
	if (!isBlank(oven.temp_max)) {
		if (typeof oven.temp_max !== 'number' || !Number.isFinite(oven.temp_max))
			ctx.report('E111', 'oven.temp_max', `\`oven.temp_max: ${show(oven.temp_max)}\` is not a number.`, 'Write the high end of the range as a number.');
		else if (typeof oven.temp === 'number' && oven.temp_max <= oven.temp)
			ctx.report('E111', 'oven.temp_max', `\`oven.temp_max: ${oven.temp_max}\` is not greater than \`temp: ${oven.temp}\`.`, '`temp_max` is only the high end of a range ("350 à 375"). Two temperatures in turn ("425 puis 350") are not a range: remove `temp_max`, keep the first temperature in `temp`, and the change in the step text.');
	}
}
