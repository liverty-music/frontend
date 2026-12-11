/**
 * What a shared address names: the app itself (Settings 友達に教える), the live
 * lineup images of Timetable, the tier list image of My Artists, or a Concert
 * page.
 */
export type ShareCampaign = 'app' | 'timetable' | 'tier' | 'concert'

/**
 * Every address the app hands to a share sheet or copies for sharing: `path`
 * on `origin` with the campaign values that count the friend's visit and
 * sign-up under this kind of share (spec recommend-liverty-music-to-a-friend,
 * "Shared addresses name the share"). It carries nothing about who shared it.
 */
export function shareAddress(
	origin: string,
	path: string,
	campaign: ShareCampaign,
): string {
	const url = new URL(path, origin)
	url.search = new URLSearchParams({
		utm_source: 'share',
		utm_medium: 'fan',
		utm_campaign: campaign,
	}).toString()
	return url.href
}
