// `CloseWatcher` (HTML "Close requests and close watchers"), which TypeScript's
// DOM library does not declare yet. Delete this file when it does.
// https://html.spec.whatwg.org/multipage/interaction.html#close-requests-and-close-watchers

declare class CloseWatcher extends EventTarget {
	constructor(options?: CloseWatcherOptions)
	requestClose(): void
	close(): void
	destroy(): void
	oncancel: ((this: CloseWatcher, event: Event) => unknown) | null
	onclose: ((this: CloseWatcher, event: Event) => unknown) | null
}

interface CloseWatcherOptions {
	signal?: AbortSignal
}

interface Window {
	CloseWatcher: typeof CloseWatcher
}
