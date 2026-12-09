import stylelint from 'stylelint';

const {
	createPlugin,
	utils: { report, ruleMessages, validateOptions },
} = stylelint;

const ruleName = 'cube/no-numbered-grid-placement';

const messages = ruleMessages(ruleName, {
	rejected: (prop, value) =>
		`"${prop}: ${value}" places by grid line number. Name the area or the lines in the grid's template and place by that name.`,
});

const meta = {
	url: 'https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_grid_layout/Grid_layout_using_named_grid_lines',
	fixable: false,
};

/** The longhands and shorthands that say where an item goes in a grid. */
const PLACEMENT = /^grid-(area|(column|row)(-start|-end)?)$/;

/**
 * A line number or a span count: an integer of its own between spaces and
 * slashes. A digit inside a name (`col-2`) or a custom property is not one.
 */
const NUMBER = /(^|[\s/])[+-]?\d+(?=$|[\s/])/;

/** @type {import('stylelint').Rule} */
const ruleFunction = (primary) => {
	return (root, result) => {
		const validOptions = validateOptions(result, ruleName, {
			actual: primary,
			possible: [true],
		});

		if (!validOptions) return;

		root.walkDecls(PLACEMENT, (decl) => {
			if (!NUMBER.test(decl.value)) return;

			report({
				message: messages.rejected(decl.prop, decl.value),
				node: decl,
				result,
				ruleName,
			});
		});
	};
};

ruleFunction.ruleName = ruleName;
ruleFunction.messages = messages;
ruleFunction.meta = meta;

export default createPlugin(ruleName, ruleFunction);
