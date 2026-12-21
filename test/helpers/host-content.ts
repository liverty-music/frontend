/**
 * A route template that is wrapped in `<template ...attributes>` gives its
 * attributes to the route's host element. A test that parses the raw template
 * into a document needs the wrapper's content, because the content of a
 * `<template>` element is inert there and `querySelector` does not reach it.
 *
 * The root wrapper is the `<template>` tag at the start of a line (the
 * templates indent every other element), and its closing tag is the last
 * `</template>` at the start of a line. A template with no such wrapper is
 * returned as it is.
 */
export function hostContent(html: string): string {
	const open = /^<template\b[^>]*>/m.exec(html)
	const closes = [...html.matchAll(/^<\/template>/gm)]
	const close = closes.at(-1)
	if (!open || !close || close.index < open.index) return html
	return (
		html.slice(0, open.index) +
		html.slice(open.index + open[0].length, close.index) +
		html.slice(close.index + close[0].length)
	)
}
