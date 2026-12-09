import { bindable } from 'aurelia'

/**
 * One row of a fan list, in the Material 3 list item layout: an optional
 * leading icon, the label (with an optional line of supporting text) and an
 * optional caret. A setting's current state is the supporting text: Material
 * 3 sets a trailing value in label-small, which is meant for meta text such as
 * a count, so the list item has none.
 *
 * The whole row is one target: a link when `href` is set, otherwise a button.
 * A tap reaches the parent as the button's `click`, which bubbles to the host
 * (`<list-item click.trigger="...">`).
 */
export class ListItem {
	/** `svg-icon` name of the leading icon; empty for none. */
	@bindable public icon = ''
	@bindable public label = ''
	/**
	 * A second line below the label: a description or a setting's current
	 * state; empty for a one-line row.
	 */
	@bindable public supporting = ''
	/**
	 * The supporting text stays on one line, cut with an ellipsis when it does
	 * not fit (rows that are told apart by their first words, such as
	 * namesakes); otherwise it wraps.
	 */
	@bindable public supportingOneLine = false
	/** A chevron at the trailing edge: the row opens something. */
	@bindable public caret = false
	/** With an address, the row is a link to it. */
	@bindable public href = ''
	@bindable public testId = ''
}
