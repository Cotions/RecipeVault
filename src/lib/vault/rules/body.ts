// Body rules: E301, W401, W402, W609.

import { isBlank, type RuleContext } from './context';

const LONG_STEP = 400;
// A 3-digit temperature: '350 °F', '180°C', '350F', '375°', '350 degrés'.
const TEMP_RE = /(?<!\d)(\d{3})\s*(?:°\s*([FC])?|degr[ée]s?\s*([FC])?|([FC]))(?!\p{L})/iu;
// The oven named just before a bare 3-digit number: 'Four à 425', 'au four 350',
// 'four chaud (400)', 'bake at 350', 'oven 375'.
const OVEN_WORD_RE =
	/(?<!\p{L})(?:four|oven|bake[ds]?|baking)(?!\p{L})[^\d.;]{0,20}?(?<!\d)(\d{3})(?!\d)(?:\s*°?\s*([FC])(?!\p{L}))?(?!\s*(?:ml|g|mm|cm|min)\b)/iu;
// Sugar work measured with a thermometer, not the oven: 'jusqu'à 234° (boule molle)'.
const CANDY_RE = /thermom[eè]tre|thermometer|boule\s+(?:molle|dure)|(?:soft|hard)[\s-]ball|candy/iu;

/** An oven temperature mentioned in a step, as [temperature, unit, text found]. */
function ovenTemperature(step: string): [string, string, string] | undefined {
	let m = step.match(OVEN_WORD_RE);
	if (m) return [m[1], (m[2] ?? 'F').toUpperCase(), m[0].trim()];
	if (CANDY_RE.test(step)) return undefined;
	m = step.match(TEMP_RE);
	if (m) return [m[1], (m[2] ?? m[3] ?? m[4] ?? 'F').toUpperCase(), m[0].trim()];
	return undefined;
}

export function checkBody(ctx: RuleContext): void {
	const { body } = ctx;
	const hasMethod = body.sections.some((s) => s.kind === 'method');
	const unknown = body.sections
		.map((s, i) => ({ s, i }))
		.filter(({ s }) => s.kind === 'other');

	if (!hasMethod && unknown.length) {
		ctx.report(
			'E301',
			`body.sections[${unknown[0].i}]`,
			`no recognized method heading, and unrecognized heading${unknown.length > 1 ? 's' : ''} ${unknown.map(({ s }) => `\`${'#'.repeat(s.level)} ${s.heading}\``).join(', ')}.`,
			'Put the numbered steps under `## Préparation` (French) or `## Instructions` (English). Other accepted headings: `## Notes`, `## Variantes`, `## Alternatives`.'
		);
	} else if (!hasMethod) {
		ctx.report('W401', null, 'no `## Préparation` section found.', 'Add `## Préparation` (or `## Instructions` in English) with the numbered steps.');
	}

	body.steps.forEach((step, i) => {
		if (step.text.length > LONG_STEP) {
			ctx.report('W402', `body.steps[${i}]`, `step is ${step.text.length} characters — probably several steps merged.`, 'Split it into one numbered step per action.');
		}
	});

	if (isBlank(ctx.fm.oven)) {
		for (let i = 0; i < body.steps.length; i++) {
			const t = ovenTemperature(body.steps[i].text);
			if (!t) continue;
			ctx.report(
				'W609',
				`body.steps[${i}]`,
				`the step mentions an oven temperature (\`${t[2]}\`) but \`oven\` is absent.`,
				`Add \`oven: { temp: ${t[0]}, unit: ${t[1]} }\`.`
			);
			break;
		}
	}
}
