import { describe, it, expect } from 'vitest';
import stylelint from 'stylelint';
import plugin from '../../lib/rules/no-numbered-grid-placement.js';

const ruleName = 'cube/no-numbered-grid-placement';

async function warnings(declaration) {
	const result = await stylelint.lint({
		code: `.a { ${declaration}; }`,
		config: { plugins: [plugin], rules: { [ruleName]: true } },
	});
	return result.results[0].warnings.filter((w) => w.rule === ruleName);
}

describe(ruleName, () => {
	it.each([
		'grid-column: 1 / -1',
		'grid-row: 2',
		'grid-area: 1 / 1',
		'grid-column-start: 4',
		'grid-column-end: -1',
		'grid-row-start: +2',
		'grid-row-end: span 3',
		'grid-column: span 2',
		'grid-column: 2 / full-end',
		'grid-column: lane-home / 3',
	])('rejects %s', async (declaration) => {
		expect(await warnings(declaration)).toHaveLength(1);
	});

	it.each([
		'grid-area: content',
		'grid-column: row',
		'grid-column: lane-home / lane-away',
		'grid-row: top / bubbles',
		'grid-column-start: after-fab',
		'grid-area: col-2',
		'grid-column: auto',
		'grid-template-columns: repeat(3, 1fr)',
		'grid-template-areas: "stack"',
		'grid-auto-rows: 2rem',
	])('accepts %s', async (declaration) => {
		expect(await warnings(declaration)).toHaveLength(0);
	});
});
