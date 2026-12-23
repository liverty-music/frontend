import { INode, resolve } from 'aurelia'

import { sharedImageOf } from '../../lib/share/share-address'
import { dispatchSettling } from '../../util/settling-event'

/**
 * Welcome's commit actions: [Get Started], [Log In] and the "can't sign in"
 * link below it. A friend who came from a shared tier list also reads, above
 * [Get Started], what they can make themselves. Shown under the demo timetable, or in the hero when there is no
 * demo. The buttons ask for the
 * action with bubbling `get-started` and `login` events; each stays busy until
 * the promise the handler passes to `waitUntil` settles.
 */
export class WelcomeCta {
	private readonly host = resolve(INode) as HTMLElement

	/**
	 * The visitor opened an address a shared tier list came with. A shared
	 * Timetable image adds no line: the demo timetable needs the room.
	 */
	public readonly fromTierList =
		sharedImageOf(window.location.search) === 'tier'

	/** Asks to start onboarding. */
	public getStarted(): Promise<unknown> | undefined {
		return dispatchSettling(this.host, 'get-started')
	}

	/** Asks to sign in. */
	public login(): Promise<unknown> | undefined {
		return dispatchSettling(this.host, 'login')
	}
}
