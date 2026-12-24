import { route } from '@aurelia/router'

import { ScannerRoute } from '../scanner-route/scanner-route'

/**
 * Root component of the reception app. Mounts in `reception.html` as
 * `<reception-shell>` and routes its root to the scanner screen.
 *
 * A Scanner's link is `https://reception.<domain>/#<link token>`: the path is
 * the root and the link token is in the URL fragment, never in the path, so it
 * is never sent to a server. The app has no sign-in and no other route.
 */
@route({
	title: 'Liverty Music',
	// The screen is imported statically, so it has no file of its own that can
	// fail to load (e2e/prod-build/missing-console-chunk.spec.ts).
	routes: [
		{
			path: '',
			component: ScannerRoute,
			title: '受付',
		},
	],
})
export class ReceptionShell {}
