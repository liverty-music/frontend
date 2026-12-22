import type { AppConfig } from '../../config/app-config'

/**
 * Whether a fan can choose HALL or ARENA. In production that needs a live
 * publishable key: with a test key a published test card would buy a paid
 * plan for nothing. The switch to the live key puts the plans on sale.
 */
export function sellsPaidPlans(config: AppConfig): boolean {
	return (
		config.environment !== 'prod' ||
		config.stripePublishableKey?.startsWith('pk_live_') === true
	)
}
