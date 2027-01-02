import { pathOf, ROUTE_SPECS, type RouteName } from '../../src/route-specs'
import { mockFanRpc } from '../support/fan-auth'
import { expect, test } from '../support/test'

/** The fan procedures the server answers without a sign-in. */
const PUBLIC_METHODS = new Set([
	'ArtistService/ListTop',
	'ArtistService/ListSimilar',
	'ArtistService/Search',
	'ArtistService/ChooseNamesake',
	'CatalogArtistService/ListByArtist',
	'ConcertService/ListByArtist',
	'ConcertService/ListByArtists',
	'ConcertService/ListByLocation',
	'ConcertService/Get',
	'TicketSaleService/ListByEvent',
	'UserService/RequestPasskeyRecovery',
])

/** `Service/Method` of a fan RPC's address, or '' for any other address. */
const methodOf = (address: string): string =>
	/\/liverty_music\.rpc\.[\w.]+\.(\w+\/\w+)$/.exec(address)?.[1] ?? ''

const needsAccount = (method: string): boolean =>
	method !== '' && !PUBLIC_METHODS.has(method)

/** The client of a method, as `rpcClients` names it: `CatalogArtistService/Get` → `catalog-artist`. */
const clientOf = (method: string): string =>
	method
		.replace(/Service\/.*$/, '')
		.replace(/(?<=[a-z])[A-Z]/g, '-$&')
		.toLowerCase()

/** The client whose module is at `address`, on the dev server or in a build. */
const clientLoadedFrom = (address: string): string | undefined =>
	/\/rpc\/client\/([\w-]+)-client\.ts|\/assets\/([\w-]+)-client-\w+\.js/
		.exec(address)
		?.slice(1)
		.find((name) => name)

const ID = '019a0000-0000-7000-8000-0000000000e1'

// The sign-in and passkey callbacks finish a redirect of the identity
// provider; a guest has no way to open them with anything to read.
const CALLBACKS: RouteName[] = ['sign-in-callback', 'passkeys-callback']

/** Where a screen that is a signed-in fan's only sends a guest. */
const SENT_TO: Partial<Record<RouteName, string>> = {
	checkout: `/concerts/${ID}`,
	'new-lottery-entry': `/concerts/${ID}`,
	'lottery-entries': `/concerts/${ID}`,
	'new-resale-entry': `/concerts/${ID}`,
	'resale-entries': '/tickets',
	order: '/tickets',
	'identity-verification-callback': '/timetable',
	notifications: '/welcome',
}

for (const name of Object.keys(ROUTE_SPECS) as RouteName[]) {
	if (CALLBACKS.includes(name)) continue
	const address = `/${pathOf(name).replace(/:\w+/g, ID)}?stock=${ID}&sale=${ID}`
	test(`@spec components/infrastructure/fan/web/global/app-shell "A guest's screen reads nothing that needs an account" (${name})`, async ({
		page,
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('pwa.installed', 'true')
			localStorage.setItem('guest.home', 'JP-13')
			localStorage.setItem('language', 'ja')
		})
		const calls = await mockFanRpc(page)
		// A client's module is requested at its first call, which is sent once the
		// module has loaded: on the dev server, file by file, that takes a while.
		const loaded = new Set<string>()
		page.on('request', (request) => {
			const client = clientLoadedFrom(request.url())
			if (client) loaded.add(client)
		})
		await page.goto(address)
		const sentTo = SENT_TO[name]
		if (sentTo) await page.waitForURL((url) => url.pathname === sentTo)
		// Not the navigation bar: Welcome, where some screens lead, has none.
		await expect(page.locator('au-viewport > *').first()).toBeVisible({
			timeout: 30_000,
		})
		// A screen starts its reads without awaiting them, so give one that is
		// still coming a bounded time to be sent.
		await expect(
			page.waitForRequest((request) => needsAccount(methodOf(request.url())), {
				timeout: 1_000,
			}),
		).rejects.toThrow()
		await expect
			.poll(() =>
				[...loaded].filter((c) => !calls.some((x) => clientOf(x.method) === c)),
			)
			.toEqual([])
		expect(calls.map((c) => c.method).filter(needsAccount)).toEqual([])
		// The page preloads exactly the clients this screen calls while it opens.
		if (!sentTo) {
			const screen: { path: string; rpcClients?: readonly string[] } =
				ROUTE_SPECS[name]
			const listed = screen.rpcClients ?? []
			expect([...loaded].sort()).toEqual([...listed].sort())
		}
	})
}
