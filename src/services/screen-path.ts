import { isInAppPath } from '../../shared/services/auth-service'
import { ROUTE_SPECS } from '../route-specs'

/**
 * Whether `path` (a pathname, with or without a query) is the address of a
 * screen of the fan app: a same-origin path that one of the routes takes. The
 * callbacks a sign-in returns through are not screens.
 */
export function isScreenPath(path: unknown): path is string {
	if (!isInAppPath(path)) return false
	const segments = path.split(/[?#]/)[0].split('/').slice(1)
	// The app root, which the router sends on to the first screen.
	if (segments.join('') === '') return true
	return Object.entries(ROUTE_SPECS).some(([name, { path: pattern }]) => {
		if (name.endsWith('-callback')) return false
		const parts = pattern.split('/')
		return (
			parts.length === segments.length &&
			parts.every((part, i) =>
				part.startsWith(':') ? segments[i] !== '' : part === segments[i],
			)
		)
	})
}
