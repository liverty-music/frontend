import { route } from '@aurelia/router'

import { ApprovalQueueRoute } from '../approval-queue/approval-queue-route'
import { ApprovedConcertsRoute } from '../approved-concerts/approved-concerts-route'
import { ArtistConcertsRoute } from '../artist-concerts/artist-concerts-route'
import { ArtistMbidsRoute } from '../artist-mbids/artist-mbids-route'
import { AuthCallbackRoute } from '../auth-callback/auth-callback-route'
import { OrganizersRoute } from '../organizers/organizers-route'
import { UsersRoute } from '../users/users-route'
import { WelcomeRoute } from '../welcome/welcome-route'

/**
 * Root component of the admin console entry. Mounts in `admin.html` as
 * `<admin-shell>` and owns the admin route table.
 *
 * `AdminAuthHook` (registered globally in `admin/main.ts`) runs as a shared
 * `canLoad` guard for every route. The default `welcome` route is therefore
 * authentication-gated; only `auth/callback` opts out via
 * `data: { auth: false }` so the OIDC code exchange can complete before a
 * session exists.
 */
@route({
	title: 'Liverty Music Admin',
	// Screens are imported statically, so none has a file of its own that can
	// fail to load (e2e/prod-build/missing-console-chunk.spec.ts).
	routes: [
		{
			path: '',
			redirectTo: 'welcome',
		},
		{
			path: 'welcome',
			component: WelcomeRoute,
			title: 'Welcome',
		},
		{
			path: 'approval-queue',
			component: ApprovalQueueRoute,
			title: 'Approval Queue',
		},
		{
			path: 'approved-concerts',
			component: ApprovedConcertsRoute,
			title: 'Approved Concerts',
		},
		{
			path: 'organizers',
			component: OrganizersRoute,
			title: 'Organizers',
		},
		{
			path: 'users',
			component: UsersRoute,
			title: 'Users',
		},
		{
			path: 'artist-mbids',
			component: ArtistMbidsRoute,
			title: 'Artist MBIDs',
		},
		{
			path: 'artists/:artistId/concerts',
			component: ArtistConcertsRoute,
			title: 'Artist Concerts',
		},
		{
			path: 'auth/callback',
			component: AuthCallbackRoute,
			title: 'Signing In',
			data: { auth: false },
		},
	],
})
export class AdminShell {}
