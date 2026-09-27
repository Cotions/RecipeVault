import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkRecipe, sortDiagnostics } from '../../src/lib/vault/check';
import type { Diagnostic } from '../../src/lib/vault/types';

const BASE = readFileSync('tests/fixtures/check/invalid/E201-tasse.md', 'utf8').replace('unit: tasse', 'unit: cup');

/** Replace one line of the clean base card. */
const edit = (from: string, to: string) => {
	expect(BASE).toContain(from);
	return BASE.replace(from, to);
};
const codes = (text: string) => checkRecipe(text).diagnostics.map((d) => d.code);
const find = (text: string, code: string) => checkRecipe(text).diagnostics.filter((d) => d.code === code);

describe('checkRecipe on the clean base', () => {
	it('has no diagnostics and returns a typed recipe', () => {
		const r = checkRecipe(BASE);
		expect(r.diagnostics).toEqual([]);
		expect(r.recipe?.slug).toBe('pouding-chomeur');
		expect(r.recipe?.times?.cook).toEqual({ raw: '40m', seconds: 2400 });
		expect(r.recipe?.ingredients[0].items[1]).toEqual({ name: 'sucre', qty: { raw: '1/2', value: 0.5 }, unit: 'cup' });
		expect(r.recipe?.oven).toEqual({ temp: 350, unit: 'F' });
	});
});

describe('typed recipe', () => {
	it('derives the slug, defaults lang, strips wikilink brackets, records markers', () => {
		const text = edit('slug: pouding-chomeur\n', '').replace('title: Pouding chômeur', 'title: Pouding chômeur [+]').replace(
			'      - { qty: 2, unit: tbsp, name: beurre }',
			'      - { qty: 2, unit: tbsp, name: beurre, or: [margarine] }\n      - { qty: 1, unit: piece, name: pâte, recipe: "[[pate-brisee]]", buy_instead: true }'
		);
		const r = checkRecipe(text.replace('lang: fr\n', ''));
		expect(r.recipe?.slug).toBe('pouding-chomeur');
		expect(r.recipe?.slugDerived).toBe(true);
		expect(r.recipe?.lang).toBe('fr');
		expect(r.recipe?.ingredients[1].items[2].or).toEqual([{ name: 'margarine' }]);
		expect(r.recipe?.ingredients[1].items[3]).toMatchObject({ recipe: 'pate-brisee', buyInstead: true });
		expect(r.recipe?.markers).toEqual([{ kind: 'added', path: 'title', text: '[+]' }]);
	});

	it('is absent when there is an error', () => {
		expect(checkRecipe(edit('schema: 3\n', '')).recipe).toBeUndefined();
	});
});

describe('E201 messages', () => {
	it('maps a known Quebec alias', () => {
		const [d] = find(edit('unit: cup, name: farine', 'unit: livre, name: farine'), 'E201');
		expect(d.path).toBe('ingredients[0].items[0].unit');
		expect(d.message).toContain('`livre` is written `lb`');
		expect(d.fix).toBe('Write `unit: lb`.');
	});

	it('lists the allowed units and the Quebec mapping for an unknown unit', () => {
		const [d] = find(edit('unit: cup, name: farine', 'unit: cuillere, name: farine'), 'E201');
		expect(d.fix).toContain('Allowed units: g, kg, ml');
		expect(d.fix).toContain('tasse/t. → cup, livre → lb, c. à thé → tsp');
	});

	it('reads t. as a cup in French and t as a teaspoon in English', () => {
		expect(find(edit('unit: cup, name: farine', 'unit: t., name: farine'), 'E201')[0].fix).toBe('Write `unit: cup`.');
		const en = edit('lang: fr', 'lang: en').replace('unit: cup, name: farine', 'unit: t, name: farine');
		expect(find(en, 'E201')[0].fix).toBe('Write `unit: tsp`.');
		const enT = edit('lang: fr', 'lang: en').replace('unit: cup, name: farine', 'unit: T, name: farine');
		expect(find(enT, 'E201')[0].fix).toBe('Write `unit: tbsp`.');
	});

	it('checks units inside or objects and alt, with their paths', () => {
		const text = edit(
			'      - { qty: 2, unit: tbsp, name: beurre }',
			'      - { qty: 2, unit: tbsp, name: beurre, or: [{ qty: 1, unit: tasse, name: huile }], alt: { qty: 30, unit: mls } }'
		);
		expect(find(text, 'E201').map((d) => d.path)).toEqual([
			'ingredients[1].items[2].alt.unit',
			'ingredients[1].items[2].or[0].unit'
		]);
	});
});

describe('E210 / E216 fixes', () => {
	it('rewrites a name holding a quantity', () => {
		const [d] = find(edit('{ qty: 1, unit: cup, name: farine }', '{ name: 2 tasses de farine, prep: tamisée }'), 'E210');
		expect(d.fix).toBe('Move it: `{ qty: 2, unit: cup, name: farine, prep: tamisée }`');
	});

	it('moves a note amount into qty/unit', () => {
		const [d] = find(edit('{ qty: 2, unit: tbsp, name: beurre }', '{ name: beurre, note: 1/4 lbs }'), 'E216');
		expect(d.fix).toContain('`{ qty: "1/4", unit: lb, name: beurre }`');
	});

	it('points an alternative amount at or', () => {
		const [d] = find(edit('{ qty: 2, unit: tbsp, name: beurre }', '{ qty: 2, unit: tbsp, name: beurre, note: ou 1 c. à soupe de margarine }'), 'E216');
		expect(d.fix).toContain('`or: [{ qty: 1, unit: tbsp, name: … }]`');
	});

	const item = (s: string) => edit('{ qty: 2, unit: tbsp, name: beurre }', s);

	it.each([
		'{ qty: 1, unit: piece, name: fromage, note: environ 450 g }',
		'{ qty: 1, unit: piece, name: fromage, note: "format familial, environ 450 g" }',
		'{ qty: 1, unit: packet, name: levure, note: 8 g }',
		'{ qty: 2, unit: slice, name: bacon, note: 1/4 lb en tout }'
	])('allows one size on a counted or contained item: %s', (entry) => {
		expect(codes(item(entry))).toEqual([]);
	});

	it.each([
		['measure unit', '{ qty: 250, unit: g, name: fromage, note: environ 450 g }'],
		['no unit', '{ name: fromage, note: environ 450 g }'],
		['two amounts', '{ qty: 1, unit: can, name: épices, note: "4 ml (3/4 c. à thé)" }'],
		['alternative, French', '{ qty: 1, unit: packet, name: bouillon, note: ou 1 sachet de bouillon }'],
		['alternative mid-note', '{ qty: 1, unit: piece, name: citron, note: "gros, or 2 tbsp juice" }']
	])('still fires E216: %s', (_, entry) => {
		expect(codes(item(entry))).toEqual(['E216']);
	});

	it.each([
		'{ qty: 1, unit: can, name: soupe aux tomates, note: "10 oz / 284 ml" }',
		'{ qty: 1, unit: can, name: soupe aux tomates, note: "10 oz (284 ml)" }',
		'{ qty: 1, unit: piece, name: jarret de porc, note: "environ 1 lb / 450 g" }',
		'{ qty: 1, unit: packet, name: fromage, note: "env. 225 g (1/2 lb)" }',
		'{ qty: 1, unit: bag, name: nouilles, note: "about 12 oz / 340 g" }'
	])('allows one size written in two unit systems: %s', (entry) => {
		expect(codes(item(entry))).toEqual([]);
	});

	it.each([
		['same system twice', '{ qty: 1, unit: can, name: tomates, note: "796 ml / 28 oz / 1 l" }'],
		['a spoon measure is an amount', '{ qty: 1, unit: can, name: épices, note: "4 ml / 3/4 c. à thé" }'],
		['a replacement', '{ qty: 1, unit: can, name: tomates, note: "10 oz ou 284 ml" }']
	])('two-system size still fires E216: %s', (_, entry) => {
		expect(codes(item(entry))).toEqual(['E216']);
	});

	it('allows a can size in note', () => {
		expect(codes(edit('{ qty: 2, unit: tbsp, name: beurre }', '{ qty: 1, unit: can, name: lait évaporé, note: "385 ml" }'))).toEqual([]);
	});
});

describe('W610 unknown keys', () => {
	it('suggests the real key, at top level and nested', () => {
		const text = edit('servings: 8\n', 'serving: 8\n').replace('  prep: 15m\n', '  prep: 15m\n  marinade: 2h\n');
		const ds = find(text, 'W610');
		expect(ds.map((d) => [d.path, d.fix?.slice(0, 30)])).toEqual([
			['serving', 'Did you mean `servings`?'],
			['times.marinade', 'Allowed keys in `times`: prep, '.slice(0, 30)]
		]);
	});

	it('points a misplaced author at source.author', () => {
		expect(find(edit('servings: 8\n', 'servings: 8\nauteur: Lucienne\n'), 'W610')[0].fix).toBe('Did you mean `source.author`?');
	});

	it('turns an invented times.*_max into the range form', () => {
		const [d] = find(edit('  cook: 40m\n', '  cook: 40m\n  cook_max: 50m\n'), 'W610');
		expect(d.path).toBe('times.cook_max');
		expect(d.fix).toBe('A range is one value: `cook: 45m-50m`. Merge `cook_max: 50m` into `cook`.');
	});

	it('moves recipe: from a group to an ingredient entry', () => {
		const [d] = find(edit('  - group: Pâte\n', '  - group: Pâte\n    recipe: pate-a-gateau\n'), 'W610');
		expect(d.path).toBe('ingredients[0].recipe');
		expect(d.fix).toContain('`recipe:` goes on an ingredient entry, not on a group');
	});
});

describe('markers', () => {
	it('W605 lists each location, I701 flags [+]', () => {
		const text = edit('  author: Grand-maman Lucienne', '  author: Grand-maman Lucienne [?]')
			.replace('{ qty: 1, unit: cup, name: farine }', '{ qty: "1 [?]", unit: cup, name: farine }')
			.replace('4. Cuire 40 min.', '4. Cuire 40 min. [+]');
		const r = checkRecipe(text);
		expect(r.diagnostics.filter((d) => d.code === 'W605').map((d) => d.path)).toEqual([
			'ingredients[0].items[0].qty',
			'source.author'
		]);
		expect(r.diagnostics.filter((d) => d.code === 'I701').map((d) => d.path)).toEqual(['body.steps[3]']);
		expect(r.recipe?.ingredients[0].items[0].qty).toEqual({ raw: '1 [?]', value: 1 });
	});
});

describe('a value starting with an unquoted marker', () => {
	it('fires the field\'s own code with the quote fix', () => {
		const text = edit('title: Pouding chômeur', 'title: [?: Pouding]').replace('{ qty: 1, unit: cup, name: farine }', '{ qty: [?], unit: cup, name: farine }');
		const ds = checkRecipe(text).diagnostics;
		expect(ds.map((d) => [d.code, d.path, d.fix])).toEqual([
			['E204', 'ingredients[0].items[0].qty', 'Wrap the value in double quotes: `qty: "[?]"`.'],
			['E101', 'title', 'Wrap the value in double quotes: `title: "[?: Pouding]"`.']
		]);
	});

	it('followed by text it breaks the YAML: E002 names the value to quote', () => {
		const [d] = checkRecipe(edit('{ qty: 1, unit: cup, name: farine }', '{ qty: 1, unit: cup, name: [+] farine }')).diagnostics;
		expect(d.code).toBe('E002');
		expect(d.fix).toContain('`name: "[+] farine"`');
	});
});

describe('E218 text fields', () => {
	it('fires on a list, mapping or boolean in a text field, with its path', () => {
		const text = edit('tags: [dessert, quebecois]', 'tags: [dessert, true]').replace('name: eau, note: bouillante', 'name: eau, prep: { a: 1 }');
		expect(checkRecipe(text).diagnostics.map((d) => [d.code, d.path])).toEqual([
			['E218', 'ingredients[1].items[1].prep'],
			['E218', 'tags[1]']
		]);
	});

	it('checks or objects too', () => {
		const text = edit('{ qty: 2, unit: tbsp, name: beurre }', '{ qty: 2, unit: tbsp, name: beurre, or: [{ name: margarine, note: [?] }] }');
		expect(checkRecipe(text).diagnostics.map((d) => [d.code, d.path, d.fix])).toEqual([
			['E218', 'ingredients[1].items[2].or[0].note', 'Wrap the value in double quotes: `note: "[?]"`.']
		]);
	});

	it('keeps a number in a text field as text', () => {
		const r = checkRecipe(edit('name: eau, note: bouillante', 'name: eau, note: 796'));
		expect(r.diagnostics).toEqual([]);
		expect(r.recipe?.ingredients[1].items[1].note).toBe('796');
	});
});

describe('lenient durations', () => {
	it.each([
		['1h30', '1h30m'],
		['30-40m', '30m-40m'],
		['6-8h', '6h-8h'],
		['1h-1h30', '1h-1h30m'],
		['2h30-3h', '2h30m-3h'],
		['3h-3h30', '3h-3h30m']
	])('%s reads like %s', (lenient, canonical) => {
		const a = checkRecipe(edit('  cook: 40m\n', `  cook: ${lenient}\n`));
		const b = checkRecipe(edit('  cook: 40m\n', `  cook: ${canonical}\n`));
		expect(a.diagnostics).toEqual([]);
		expect({ ...a.recipe?.times?.cook, raw: '' }).toEqual({ ...b.recipe?.times?.cook, raw: '' });
	});
});

describe('numbers stay plain: markers in number fields', () => {
	it.each([
		['servings: 8\n', 'servings: "8 [?: 6]"\n', 'E108', 'Write `servings: 8` — numbers stay plain, markers never go in `servings`; the doubt goes in `servings_note: "[?: 6]"`.'],
		['oven: { temp: 350, unit: F }', 'oven: { temp: "325 [?: 375]", unit: F }', 'E111', 'Write `temp: 325` — numbers stay plain, markers never go in `oven`; the doubt (`[?: 375]`) stays in the step text.'],
		['  cook: 40m\n', '  cook: "[+]"\n', 'E109', 'Remove `cook`: numbers stay plain, markers never go in `times`, and a time the source does not state is left out.'],
		['  cook: 40m\n', '  cook: "35 à 40 min [?: 45]"\n', 'E109', 'Write `cook: 35m-40m` — numbers stay plain, markers never go in `times`; the doubt (`[?: 45]`) stays in the step text.'],
		['{ qty: 1, unit: cup, name: farine }', '{ qty: "2-3 [?]", unit: cup, name: farine }', 'E204', 'Write `qty: 2, qty_max: 3` — numbers stay plain, markers never go in `qty`; the doubt goes in `note: "[?]"`.']
	])('%s → %s', (from, to, code, fix) => {
		const [d] = find(edit(from, to), code);
		expect(d.fix).toBe(fix);
	});

	it('[+] in qty and unit: the entry is just its name', () => {
		const ds = checkRecipe(edit('{ qty: 1, unit: cup, name: farine }', '{ qty: "[+]", unit: "[+]", name: farine }')).diagnostics;
		expect(ds.find((d) => d.code === 'E204')?.fix).toContain('the entry is just its `name`');
		expect(ds.find((d) => d.code === 'E201')?.fix).toContain('markers never go in `unit`');
	});

	it('a range in one string becomes qty plus qty_max', () => {
		const [d] = find(edit('{ qty: 1, unit: cup, name: farine }', '{ qty: "2-3", unit: cup, name: farine }'), 'E204');
		expect(d.fix).toBe('Write `qty: 2, qty_max: 3` — a range is `qty` plus `qty_max`, never one string.');
	});

	it('two oven temperatures in turn are not a range', () => {
		const [d] = find(edit('oven: { temp: 350, unit: F }', 'oven: { temp: 425, temp_max: 350, unit: F }'), 'E111');
		expect(d.fix).toContain('keep the first temperature in `temp`');
	});

	it('an overnight soak is not a duration', () => {
		const [d] = find(edit('  cook: 40m\n', '  cook: 40m\n  rest: 1 nuit\n'), 'E109');
		expect(d.fix).toBe('An overnight soak or rest is not a duration: remove `rest` and keep it in the step text.');
	});
});

describe('E219 a word lost after a comma', () => {
	it('names the word and quotes the value back together, instead of W610', () => {
		const ds = checkRecipe(edit('{ qty: 1, unit: cup, name: farine }', '{ qty: 1, unit: cup, name: farine, prep: tamisée, pesée }')).diagnostics;
		expect(ds.map((d) => d.code)).toEqual(['E219']);
		expect(ds[0].path).toBe('ingredients[0].items[0].pesée');
		expect(ds[0].message).toContain('`pesée`');
		expect(ds[0].fix).toBe('Put the word back in the value and quote it: `prep: "tamisée, pesée"`.');
	});

	it('several words after one comma each', () => {
		const ds = find(edit('{ qty: 1, unit: cup, name: farine }', '{ qty: 1, unit: cup, name: farine, note: a, b, c }'), 'E219');
		expect(ds.map((d) => d.fix)).toEqual(['Put the word back in the value and quote it: `note: "a, b, c"`.', 'Put the word back in the value and quote it: `note: "a, b, c"`.']);
	});

	it('after a name, suggests separate entries', () => {
		const [d] = find(edit('{ qty: 1, unit: cup, name: farine }', '{ name: sel, poivre }'), 'E219');
		expect(d.fix).toContain('`{ name: sel }`, `{ name: poivre }`');
	});

	it('an unknown key with a value stays W610', () => {
		expect(codes(edit('{ qty: 1, unit: cup, name: farine }', '{ qty: 1, unit: cup, name: farine, grosseur: gros }'))).toEqual(['W610']);
	});
});

describe('body rules', () => {
	it('W401 when there is no method and no other heading', () => {
		expect(codes(BASE.slice(0, BASE.indexOf('## Préparation')))).toEqual(['W401']);
	});

	it('W402 on a very long step', () => {
		expect(codes(edit('4. Cuire 40 min.', `4. ${'Cuire longtemps. '.repeat(30)}`))).toEqual(['W402']);
	});

	it('W609 on a temperature in a step without oven', () => {
		const [d] = find(edit('oven: { temp: 350, unit: F }\n', '').replace('4. Cuire 40 min.', '4. Cuire à 375°F, 40 min.'), 'W609');
		expect(d.fix).toBe('Add `oven: { temp: 375, unit: F }`.');
	});

	const step = (text: string) => edit('oven: { temp: 350, unit: F }\n', '').replace('4. Cuire 40 min.', `4. ${text}`);

	it.each([
		['Four à 425, 15 min.', 425, 'F'],
		['Cuire au four à 350 pendant 40 min.', 350, 'F'],
		['Cuire à 350 °, 40 min.', 350, 'F'],
		['Cuire à 350 F, 40 min.', 350, 'F'],
		['Mettre au four 375.', 375, 'F'],
		['Four chaud (400), 40 min.', 400, 'F'],
		['Bake at 350 about 40 min.', 350, 'F'],
		['Cuire 40 min à 180 °C.', 180, 'C']
	])('W609 on %j', (text, temp, unit) => {
		const [d] = find(step(text), 'W609');
		expect(d.fix).toBe(`Add \`oven: { temp: ${temp}, unit: ${unit} }\`.`);
	});

	it.each([
		"Cuire jusqu'à 234° (boule molle).",
		'Cuire au thermomètre à bonbons jusqu’à 238 °F.',
		'Mettre dans un plat allant au four, couvrir de sauce.',
		'Mettre au four 40 min.',
		'Ajouter 250 ml de lait, mettre au four.'
	])('no W609 on %j', (text) => {
		expect(find(step(text), 'W609')).toEqual([]);
	});
});

describe('completeness', () => {
	it('W601 / W602 / W604', () => {
		const text = edit('servings: 8\n', '').replace('times:\n  prep: 15m\n  cook: 40m\n', '').replace('source:\n  type: family\n  author: Grand-maman Lucienne\n', '');
		expect(codes(text).sort()).toEqual(['W601', 'W602', 'W604']);
	});

	it('yield instead of servings is not W601', () => {
		expect(codes(edit('servings: 8\n', 'yield: "1 moule 9x13"\n'))).toEqual([]);
	});
});

describe('sortDiagnostics', () => {
	it('orders by severity, then path with numeric indices, frontmatter before body', () => {
		const d = (code: string, severity: Diagnostic['severity'], path: string | null): Diagnostic => ({ code, severity, path, message: '' });
		const sorted = sortDiagnostics([
			d('I701', 'info', 'title'),
			d('W605', 'warning', 'body.steps[0]'),
			d('W605', 'warning', 'title'),
			d('E201', 'error', 'ingredients[0].items[10].unit'),
			d('E201', 'error', 'ingredients[0].items[2].unit'),
			d('E101', 'error', null)
		]);
		expect(sorted.map((x) => `${x.code} ${x.path}`)).toEqual([
			'E101 null',
			'E201 ingredients[0].items[2].unit',
			'E201 ingredients[0].items[10].unit',
			'W605 title',
			'W605 body.steps[0]',
			'I701 title'
		]);
	});
});
