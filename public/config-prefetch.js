// Starts the /config.json request while index.html is still being parsed, so
// it overlaps with loading and evaluating the app's entry script instead of
// following it (several hundred milliseconds on a slow phone). loadAppConfig
// (shared/config/app-config.ts) takes the answer over. A classic script: the
// page's CSP allows same-origin scripts but not inline ones.
//
// The signal of a fetch also aborts reading its body, so the body is read here,
// at once. Left to loadAppConfig, an answer that arrived in time was thrown
// away whenever the app's own files took longer than the limit to load.
window.__configRequest = fetch('/config.json', {
	cache: 'no-store',
	signal: AbortSignal.timeout(5000),
}).then(async (res) => ({
	ok: res.ok,
	status: res.status,
	statusText: res.statusText,
	body: await res.text(),
}))
// A failure is reported by loadAppConfig when it takes the answer over.
window.__configRequest.catch(function () {})
