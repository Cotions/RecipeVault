// E200–E216: the ingredient list. Rules from docs/RECIPE-SCHEMA.md, codes from
// docs/VALIDATION.md.

import { markedNumber, stripMarkers } from '../markers';
import { fold } from '../normalize';
import { fmt, parseQuantity } from '../quantity';
import type { Lang } from '../types';
import { ALLOWED_KEYS, COUNT_UNITS, UNITS, findAllQtyUnits, findQtyUnit, isUnit, unitForAlias, type QtyUnitMatch } from '../vocab';
import { checkKeys, isBlank, isMap, join, show, type RuleContext } from './context';

const UNIT_LIST = `Allowed units: ${UNITS.join(', ')}.`;
const QUEBEC_HINT = 'Quebec abbreviations: tasse/t. → cup, livre → lb, c. à thé → tsp, c. à soupe → tbsp.';

export function checkIngredients(ctx: RuleContext): void {
	const ing = ctx.fm.ingredients;
	const example = '`ingredients:` then `- group: …` with `items:` holding `- { qty: 1, unit: cup, name: farine }` entries';
	if (isBlank(ing) || (Array.isArray(ing) && ing.length === 0)) {
		ctx.report('E200', 'ingredients', '`ingredients` is missing or empty.', `Add ${example}.`);
		return;
	}
	if (!Array.isArray(ing)) {
		ctx.report(
			'E208',
			'ingredients',
			'`ingredients` is not a list of groups.',
			`Write ${example}. A recipe with one component can omit \`group:\`.`
		);
		return;
	}
	const loose = ing.map((g, i) => (isMap(g) && 'items' in g ? -1 : i)).filter((i) => i >= 0);
	if (loose.length === ing.length) {
		ctx.report(
			'E208',
			'ingredients',
			'`ingredients` is a flat list of entries, not groups with `items`.',
			'Wrap the entries in a group: `ingredients:` then `- items:` with the entries indented under it (`group:` is optional for a single component).'
		);
		return;
	}
	for (const i of loose) {
		ctx.report(
			'E208',
			`ingredients[${i}]`,
			'this entry sits directly in `ingredients` instead of inside a group’s `items`.',
			'Move it into the `items:` list of a group.'
		);
	}

	ing.forEach((g, gi) => {
		if (!isMap(g) || !('items' in g)) return;
		const gpath = `ingredients[${gi}]`;
		checkKeys(ctx, g, gpath, ALLOWED_KEYS.group);
		const items = g.items;
		if (!Array.isArray(items) || items.length === 0) {
			ctx.report('E200', join(gpath, 'items'), 'this group has no ingredient entries.', 'List its ingredients under `items:`, or remove the group.');
			return;
		}
		const seen = new Map<string, number>();
		items.forEach((item, ii) => {
			const path = `${gpath}.items[${ii}]`;
			checkItem(ctx, item, path);
			if (isMap(item) && typeof item.name === 'string' && item.name.trim()) {
				const key = fold(stripMarkers(item.name));
				const first = seen.get(key);
				if (first === undefined) seen.set(key, ii);
				else
					ctx.report(
						'E209',
						join(path, 'name'),
						`\`name: ${show(item.name)}\` appears twice in this group (also \`${gpath}.items[${first}]\`).`,
						'Merge the two entries, or move one to another group if they belong to different components.'
					);
			}
		});
	});
}

/** One ingredient entry — also used for object entries of `or`. */
function checkItem(ctx: RuleContext, item: unknown, path: string): void {
	if (typeof item === 'string') {
		ctx.report(
			'E207',
			path,
			`\`${show(item)}\` is a plain string, not an ingredient entry with \`name\`.`,
			`Write it as an entry: \`${entryFromText(item, ctx.lang)}\``
		);
		return;
	}
	if (!isMap(item)) {
		ctx.report('E207', path, 'this ingredient entry is not a `{ … }` entry with a `name`.', 'Write it as `{ qty: …, unit: …, name: … }`.');
		return;
	}
	const stray = checkStrayWords(ctx, item, path);
	checkKeys(ctx, stray.length ? omit(item, stray) : item, path, ALLOWED_KEYS.item);

	const name = item.name;
	if (!isBlank(name) && typeof name !== 'string') {
		ctx.report('E207', join(path, 'name'), `\`name: ${show(name)}\` is not text.`, 'Write the name as text, e.g. `name: farine`.');
	} else if (typeof name !== 'string' || name.trim() === '') {
		ctx.report('E207', path, 'ingredient entry has no `name`.', 'Add `name:` — the generic ingredient, e.g. `name: farine`.');
	} else {
		checkNameText(ctx, name, join(path, 'name'), item);
		if (name.includes(',') && isBlank(item.note) && isBlank(item.prep)) {
			const parts = name.split(',').map((p) => p.trim()).filter(Boolean);
			ctx.report(
				'E211',
				join(path, 'name'),
				`\`name: ${show(name)}\` contains a comma — probably several ingredients, or a preparation, in one entry.`,
				`One ingredient per entry: ${parts.map((p) => `\`{ name: ${p} }\``).join(', ')}. If it is one ingredient, move the descriptor to \`prep\` or \`note\`.`
			);
		}
	}

	checkAmount(ctx, item, path);

	if (item.to_taste === true && (!isBlank(item.qty) || !isBlank(item.unit))) {
		ctx.report(
			'E206',
			join(path, 'to_taste'),
			'`to_taste: true` together with a `qty` or `unit`.',
			'Pick one: keep the amount and remove `to_taste`, or remove `qty` and `unit`.'
		);
	}
	if (!isBlank(item.buy_instead) && isBlank(item.recipe)) {
		ctx.report(
			'E212',
			join(path, 'buy_instead'),
			'`buy_instead` is only meaningful with `recipe:`.',
			'Remove `buy_instead`, or add `recipe:` with the sub-recipe slug.'
		);
	}
	if (item.alt !== undefined) checkAlt(ctx, item.alt, join(path, 'alt'));
	if (item.or !== undefined) checkOr(ctx, item.or, join(path, 'or'));
	if (typeof item.note === 'string') checkNote(ctx, item, join(path, 'note'));
}

/**
 * qty / qty_max / unit, as found on ingredient entries and on `yield` objects:
 * E201–E205.
 */
export function checkAmount(ctx: RuleContext, obj: Record<string, unknown>, path: string): void {
	const hasQty = !isBlank(obj.qty);
	const hasUnit = !isBlank(obj.unit);
	let qtyValue: number | undefined;
	if (hasQty) {
		const q = parseQuantity(obj.qty);
		if (q.ok) qtyValue = q.value;
		else
			ctx.report(
				'E204',
				join(path, 'qty'),
				`\`qty: ${show(obj.qty)}\` is not a number or a fraction string${detail(q.reason)}.`,
				markerFix('qty', obj.qty, q.suggestion) ??
					(q.suggestion
						? `Write \`qty: ${q.suggestion}\`${q.suggestion.includes('qty_max') ? ' — a range is `qty` plus `qty_max`, never one string' : ''}.`
						: 'Use a number (`2`, `0.5`) or a fraction in quotes as written (`"1 1/2"`, `"2/3"`); a range is `qty` plus `qty_max`.')
			);
	}
	if (hasUnit) checkUnit(ctx, obj.unit, join(path, 'unit'));
	if (hasQty && !hasUnit)
		ctx.report(
			'E203',
			path,
			`\`qty: ${show(obj.qty)}\` present but \`unit\` missing.`,
			'Every qty needs a unit. Countable items use `unit: piece`.'
		);
	if (hasUnit && !hasQty)
		ctx.report(
			'E202',
			path,
			`\`unit: ${show(obj.unit)}\` present but \`qty\` missing.`,
			'Add the `qty`, or remove `unit` if the source gives no amount.'
		);
	if (!isBlank(obj.qty_max)) {
		const m = parseQuantity(obj.qty_max);
		if (!hasQty)
			ctx.report('E205', join(path, 'qty_max'), '`qty_max` present without `qty`.', 'A range is `qty` (the low end) plus `qty_max` (the high end).');
		else if (!m.ok)
			ctx.report(
				'E204',
				join(path, 'qty_max'),
				`\`qty_max: ${show(obj.qty_max)}\` is not a number or a fraction string${detail(m.reason)}.`,
				markerFix('qty_max', obj.qty_max, m.suggestion) ??
					(m.suggestion ? `Write \`qty_max: ${m.suggestion}\`.` : 'Use a number or a fraction in quotes, like `qty`.')
			);
		else if (qtyValue !== undefined && m.value <= qtyValue)
			ctx.report(
				'E205',
				join(path, 'qty_max'),
				`\`qty_max: ${show(obj.qty_max)}\` is not greater than \`qty: ${show(obj.qty)}\`.`,
				'`qty` is the low end of the range and `qty_max` the high end; remove `qty_max` if there is no range.'
			);
	}
}

/**
 * The fix for a number field holding a marker (`qty: "[+]"`, `qty: "2-3 [?]"`):
 * numbers stay plain, the doubt goes in `note`. Undefined when there is no marker.
 */
function markerFix(key: string, v: unknown, suggestion?: string): string | undefined {
	const marked = markedNumber(v);
	if (!marked) return undefined;
	const rule = `numbers stay plain, markers never go in \`${key}\``;
	if (marked.plain === '')
		return marked.markers === '[+]'
			? `Remove \`qty\` and \`unit\`: ${rule}. With no amount on the source the entry is just its \`name\` (plus \`to_taste: true\` for a seasoning).`
			: `Remove \`qty\` and \`unit\`: ${rule}; the doubt goes in \`note: "${marked.markers}"\`.`;
	return `${suggestion ? `Write \`${key}: ${suggestion}\`` : 'Write the number alone'} — ${rule}; the doubt goes in \`note: "${marked.markers}"\`.`;
}

function checkUnit(ctx: RuleContext, unit: unknown, path: string): void {
	if (isUnit(unit)) return;
	const marked = markedNumber(unit);
	if (marked) {
		const plain = isUnit(marked.plain) ? marked.plain : unitForAlias(marked.plain, ctx.lang);
		ctx.report(
			'E201',
			path,
			`\`unit: ${show(unit)}\` is not allowed.`,
			marked.plain === ''
				? `Remove \`qty\` and \`unit\`: markers never go in \`unit\`. ${marked.markers === '[+]' ? 'With no amount on the source the entry is just its `name`.' : `The doubt goes in \`note: "${marked.markers}"\`.`}`
				: `${plain ? `Write \`unit: ${plain}\`` : 'Write the unit alone'} — markers never go in \`unit\`; the doubt goes in \`note: "${marked.markers}"\`.`
		);
		return;
	}
	const alias = typeof unit === 'string' ? unitForAlias(unit, ctx.lang) : undefined;
	if (alias) {
		ctx.report('E201', path, `\`unit: ${show(unit)}\` is not allowed; \`${unit}\` is written \`${alias}\`.`, `Write \`unit: ${alias}\`.`);
	} else if (alias === null) {
		const choices = ctx.lang === 'fr' ? '`cup` (tasse) or `tbsp`' : '`tbsp` (T) or `tsp` (t)';
		ctx.report(
			'E201',
			path,
			`\`unit: ${show(unit)}\` is not allowed, and is ambiguous in a \`lang: ${ctx.lang}\` recipe.`,
			`Write the unit the source means: ${choices}.`
		);
	} else {
		ctx.report('E201', path, `\`unit: ${show(unit)}\` is not allowed.`, `${UNIT_LIST} ${QUEBEC_HINT} Countable items use \`unit: piece\`; sizes go in \`note\`.`);
	}
}

/** E210: a quantity with a unit inside a name (or a plain-string `or` entry). */
function checkNameText(ctx: RuleContext, name: string, path: string, item?: Record<string, unknown>): void {
	const m = findQtyUnit(name);
	if (!m) return;
	const extra = item ? pick(item, ['note', 'prep']) : '';
	const what = item ? `\`name: ${show(name)}\`` : `\`or\` entry \`${show(name)}\``;
	const how = item ? 'Move it' : 'Write the replacement as an entry';
	ctx.report('E210', path, `${what} contains a quantity.`, `${how}: \`${entryFromText(name, ctx.lang, extra)}\``);
}

/** E216: a quantity and unit in `note`, which belong in qty/unit. */
function checkNote(ctx: RuleContext, item: Record<string, unknown>, path: string): void {
	const note = item.note as string;
	const amounts = findAllQtyUnits(note);
	if (!amounts.length) return;
	const alternative = amounts.some((m) => /(?:^|[\s,;(])(?:ou|or)\s/i.test(note.slice(0, m.start)));
	// One size on a counted or contained item is what `note` is for:
	// `{ qty: 1, unit: can, note: "796 ml" }` — also when written in both unit
	// systems, `10 oz / 284 ml`, `environ 1 lb (450 g)`.
	const oneSize = amounts.length === 1 || oneSizeTwoSystems(note, amounts, ctx.lang);
	if (!alternative && oneSize && (COUNT_UNITS as readonly unknown[]).includes(item.unit)) return;
	const m = amounts[0];
	const unit = unitForAlias(m.unitText, ctx.lang) ?? '<unit>';
	const name = typeof item.name === 'string' ? item.name : '…';
	const amount = `qty: ${fmt(m.qty.replace(/\s+/g, ' '))}, unit: ${unit}`;
	const fix = alternative
		? `A replacement with its own amount goes in \`or\`: \`or: [{ ${amount}, name: … }]\`.`
		: amounts.length > 1 && (COUNT_UNITS as readonly unknown[]).includes(item.unit)
			? '`note` may hold one size only; move the other amounts to `qty`/`unit` or `alt`, or into `or` if they are a replacement.'
			: `Move it: \`{ ${amount}, name: ${name} }\`; a second measure of the same amount goes in \`alt: { ${amount} }\`.`;
	ctx.report('E216', path, `\`note: ${show(note)}\` contains a quantity and unit.`, fix);
}

// Package sizes are printed in these; a spoon or cup measure is an amount, not a size.
const METRIC: readonly string[] = ['g', 'kg', 'ml', 'cl', 'l'];
const IMPERIAL: readonly string[] = ['lb', 'oz'];

/**
 * Two amounts that are one size in two unit systems: `10 oz / 284 ml`,
 * `1 lb (450 g)`. The imperial side must be `lb` or `oz`: `4 ml (3/4 c. à thé)`
 * is an amount written twice, which belongs in qty/unit and `alt`.
 */
function oneSizeTwoSystems(note: string, amounts: QtyUnitMatch[], lang: Lang): boolean {
	if (amounts.length !== 2) return false;
	const [a, b] = amounts;
	const between = note.slice(a.end, b.start);
	const paren = /^\s*\(\s*$/.test(between);
	if (!paren && !/^\s*\/\s*$/.test(between)) return false;
	if (paren && !/^\s*\)/.test(note.slice(b.end))) return false;
	const [ua, ub] = [unitForAlias(a.unitText, lang), unitForAlias(b.unitText, lang)];
	if (!ua || !ub) return false;
	return (METRIC.includes(ua) && IMPERIAL.includes(ub)) || (IMPERIAL.includes(ua) && METRIC.includes(ub));
}

/**
 * E219: in a `{ … }` entry, a comma ends the value, so the word after it is read
 * as a key with no value — `prep: cuits durs, hachés` loses `hachés`. An unknown
 * key whose value is null is that word. Returns the stray keys (not W610).
 */
function checkStrayWords(ctx: RuleContext, item: Record<string, unknown>, path: string): string[] {
	const keys = Object.keys(item);
	const stray = keys.filter((k) => item[k] === null && !(ALLOWED_KEYS.item as readonly string[]).includes(k));
	for (const k of stray) {
		// The words belong to the last real key before them, with the other stray words after it.
		let i = keys.indexOf(k);
		while (i > 0 && stray.includes(keys[i])) i--;
		const owner = stray.includes(keys[i]) ? undefined : keys[i];
		const words: string[] = [];
		for (let j = i + 1; j < keys.length && stray.includes(keys[j]); j++) words.push(keys[j]);
		const value = owner && (typeof item[owner] === 'string' || typeof item[owner] === 'number') ? String(item[owner]) : undefined;
		const joined = value !== undefined ? [value, ...words].join(', ') : undefined;
		const fix =
			owner === 'name' && joined
				? `If these are separate ingredients, give each its own entry (${[value, ...words].map((w) => `\`{ name: ${w} }\``).join(', ')}); if it is one name, quote it: \`name: "${joined}"\`.`
				: owner && joined
					? `Put the word back in the value and quote it: \`${owner}: "${joined}"\`.`
					: `Put the word back in the value it belongs to, and quote that value: \`prep: "…, ${k}"\`.`;
		ctx.report('E219', join(path, k), `the word \`${k}\` was read as a key with no value — a comma inside \`{ … }\` ends the value, so the word is lost.`, fix);
	}
	return stray;
}

function omit(obj: Record<string, unknown>, keys: string[]): Record<string, unknown> {
	return Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));
}

function checkAlt(ctx: RuleContext, alt: unknown, path: string): void {
	const fix = 'Write `alt: { qty: 1, unit: cup }` — only `qty`, `unit` and optionally `qty_max`.';
	if (!isMap(alt)) {
		ctx.report('E214', path, '`alt` is not a `{ qty, unit }` entry.', fix);
		return;
	}
	const extra = Object.keys(alt).filter((k) => !(ALLOWED_KEYS.alt as readonly string[]).includes(k));
	if (extra.length)
		ctx.report('E214', path, `\`alt\` has keys other than \`qty\`, \`qty_max\`, \`unit\`: ${extra.join(', ')}.`, fix);
	if (isBlank(alt.qty) || isBlank(alt.unit)) {
		ctx.report('E214', path, '`alt` needs both `qty` and `unit`.', fix);
		// Still check what is there, without repeating E202/E203.
		if (!isBlank(alt.qty) && !parseQuantity(alt.qty).ok) checkAmount(ctx, { qty: alt.qty, unit: 'g' }, path);
		if (!isBlank(alt.unit)) checkUnit(ctx, alt.unit, join(path, 'unit'));
		return;
	}
	checkAmount(ctx, alt, path);
}

function checkOr(ctx: RuleContext, or: unknown, path: string): void {
	if (!Array.isArray(or)) {
		ctx.report('E215', path, '`or` is not a list.', 'Write `or: [huile]`, or `or: [{ qty: 1, unit: tbsp, name: … }]` when the replacement has its own amount.');
		return;
	}
	or.forEach((entry, i) => {
		const p = join(path, i);
		if (typeof entry === 'string') {
			if (entry.trim() === '') ctx.report('E215', p, 'empty `or` entry.', 'Remove it.');
			else checkNameText(ctx, entry, p);
		} else if (isMap(entry)) {
			checkItem(ctx, entry, p);
		} else {
			ctx.report('E215', p, `\`or\` entry \`${show(entry)}\` is neither a name nor an ingredient entry.`, 'Write a plain name, or `{ qty: …, unit: …, name: … }`.');
		}
	});
}

/** Rewrite '500 g de lait' as '{ qty: 500, unit: ml, name: lait }' — best effort. */
function entryFromText(text: string, lang: Lang, extra = ''): string {
	const m = findQtyUnit(text);
	if (!m) return `{ name: ${text.trim()}${extra} }`;
	const unit = unitForAlias(m.unitText, lang) ?? '<unit>';
	const rest = (text.slice(0, m.start) + ' ' + text.slice(m.end))
		.replace(/^\s*(?:de |d['’]|of )/i, '')
		.replace(/\s+/g, ' ')
		.trim();
	const qty = fmt(m.qty.replace(/\s+/g, ' ').replace(',', '.'));
	return `{ qty: ${qty}, unit: ${unit}, name: ${rest || '…'}${extra} }`;
}

function detail(reason: string): string {
	return reason === 'not a number or a fraction string' ? '' : ` (${reason})`;
}

function pick(item: Record<string, unknown>, keys: string[]): string {
	return keys
		.filter((k) => typeof item[k] === 'string' && (item[k] as string).trim())
		.map((k) => `, ${k}: ${item[k]}`)
		.join('');
}
