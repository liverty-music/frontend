/**
 * Whether the app runs installed (home-screen icon) rather than in a browser
 * tab. iOS Safari reports an installed app through `navigator.standalone`
 * rather than the media query.
 */
export function isInstalledApp(): boolean {
	return (
		(navigator as { standalone?: boolean }).standalone === true ||
		window.matchMedia('(display-mode: standalone)').matches
	)
}
