// Starts the /config.json request while index.html is still being parsed, so
// it overlaps with loading and evaluating the app's entry script instead of
// following it (several hundred milliseconds on a slow phone). loadAppConfig
// (shared/config/app-config.ts) takes the answer over. A classic script: the
// page's CSP allows same-origin scripts but not inline ones.
//
// The signal of a fetch also aborts reading its body, so the body is read here,
// at once. Left to loadAppConfig, an answer that arrived in time was thrown
// away whenever the app's own files took longer than the limit to load.
//
// The address names the build the page is of, as loadAppConfig's does, so a
// service worker never answers it with the config it kept for another build.
//
// The pages name a copy of this file under `/assets/`, named by its content
// (`scripts/build.ts`), so it and the app come from one release. The pages of
// the release before keep-every-release-loadable name the root copy instead, and
// can get this one from a new server during the rollout. An app that does not
// find the name it knows asks for the document itself, so give the global a new
// name whenever what it holds changes (`__configRequest` held a `Response`,
// `__configAnswer` the config of whichever build the worker had kept).
var appBuild = document.querySelector('meta[name="app-build"]')
window.__buildConfigAnswer = fetch(
	appBuild
		? '/config.json?build=' + encodeURIComponent(appBuild.content)
		: '/config.json',
	{
		cache: 'no-store',
		signal: AbortSignal.timeout(5000),
	},
).then(async (res) => ({
	ok: res.ok,
	status: res.status,
	statusText: res.statusText,
	body: await res.text(),
}))
// A failure is reported by loadAppConfig when it takes the answer over.
window.__buildConfigAnswer.catch(function () {})
