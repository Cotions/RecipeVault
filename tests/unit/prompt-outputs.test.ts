// The prompt stress test: invented sources (tests/fixtures/prompt/sources/)
// transcribed by a weak and a strong model with prompt draft 3.1, and by the weak
// model again with draft 3.2 (haiku-3.2/).
// The snapshot records the codes each output gets, so a change to the checker
// shows its effect here. Codes only — messages change too often to snapshot.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPaste } from '../../src/lib/vault/check';

const DIR = 'tests/fixtures/prompt/outputs';

describe.each(['haiku', 'sonnet', 'haiku-3.2'])('prompt stress outputs: %s', (model) => {
	const dir = join(DIR, model);
	const files = readdirSync(dir).filter((f) => f.endsWith('.md')).sort();

	it('codes per file', () => {
		const codes: Record<string, string> = {};
		for (const f of files) {
			const r = checkPaste(readFileSync(join(dir, f), 'utf8'));
			// One entry per fence, separated by ' | '.
			codes[f] = r.files.map((x) => x.diagnostics.map((d) => d.code).join(' ') || '-').join(' | ');
		}
		expect(codes).toMatchSnapshot();
	});
});
