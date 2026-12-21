/**
 * A route template that is wrapped in `<template ...attributes>` gives its
 * attributes to the route's host element. A test that parses the raw template
 * into a document needs the wrapper's content, because the content of a
 * `<template>` element is inert there and `querySelector` does not reach it.
 */
export function hostContent(html: string): string {
	return html
		.replace(
			/^(\s*(?:<import[^>]*><\/import>\s*|<!--[\s\S]*?-->\s*)*)<template\b[^>]*>/,
			'$1',
		)
		.replace(/<\/template>\s*$/, '')
}
