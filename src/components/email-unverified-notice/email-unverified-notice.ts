import { IRouter } from '@aurelia/router'
import { resolve } from 'aurelia'

/**
 * What a payment screen shows in place of the card to a fan whose email is not
 * verified: why, and the way to Settings, where it is verified.
 */
export class EmailUnverifiedNotice {
	private readonly router = resolve(IRouter)

	public async openSettings(): Promise<void> {
		await this.router.load('/settings')
	}
}
