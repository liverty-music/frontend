/**
 * A route template that is wrapped in `<template ...attributes>` gives its
 * attributes to the route's host element. A test that parses the raw template
 * into a document needs the wrapper's content, because the content of a
 * `<template>` element is inert there and `querySelector` does not reach it.
 *
 * Only a root wrapper is removed: nothing but imports and comments may come
 * before it, so a template with no wrapper, whose own `<template if.bind>`
 * elements are content, is returned as it is.
 */
export function hostContent(html: string): string {
	const open = /<template\b[^>]*>/.exec(html)
	const close = html.lastIndexOf('</template>')
	if (!open || close < open.index) return html
	const before = html
		.slice(0, open.index)
		.replace(/<import[^>]*><\/import>|<!--[\s\S]*?-->/g, '')
	if (before.trim() !== '') return html
	return (
		html.slice(0, open.index) +
		html.slice(open.index + open[0].length, close) +
		html.slice(close + '</template>'.length)
	)
}
