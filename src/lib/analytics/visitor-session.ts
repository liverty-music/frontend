import { DI } from 'aurelia'

/**
 * What usage analytics asks about sign-in before its first event: whether
 * anyone is signed in on this device. `main.ts` binds it to the auth service,
 * so analytics does not depend on how sign-in works.
 */
export interface IVisitorSession {
	/** Resolves once the stored session, if any, has been restored. */
	hasStoredSession(): Promise<boolean>
}

export const IVisitorSession =
	DI.createInterface<IVisitorSession>('IVisitorSession')
