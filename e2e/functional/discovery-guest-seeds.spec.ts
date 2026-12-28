import { fakeId } from '../support/fake-id'
import { callsOf, mockFanRpc } from '../support/fan-auth'
import { expect, test } from '../support/test'

/**
 * A page load of Discovery by a guest who follows artists, in the running app
 * with the RPCs mocked: the bubbles start from artists similar to the follows
 * kept on the device, during onboarding and after it.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })

const CAPABILITY = 'components/infrastructure/fan/web/route/discovery'

const FOLLOWED = Array.from({ length: 5 }, (_, i) => ({
	id: fakeId(`followed-${i}`),
	name: `FOLLOWED ${i}`,
	mbid: '',
}))

for (const onboarding of ['during', 'after']) {
	test(`@spec ${CAPABILITY} "User has followed artists (Step 1-b)" (a guest ${onboarding} onboarding)`, async ({
		page,
	}) => {
		await page.addInitScript(
			({ followed, completed }) => {
				if (completed) {
					localStorage.setItem('onboardingComplete', 'true')
					localStorage.setItem('onboarding.celebrationShown', '1')
				}
				localStorage.setItem('pwa.installed', 'true')
				localStorage.setItem('language', 'ja')
				localStorage.setItem(
					'guest.followedArtists',
					JSON.stringify(
						followed.map((artist) => ({
							artist,
							hype: 'nearby',
							hypeSetBy: 'default',
						})),
					),
				)
			},
			{ followed: FOLLOWED, completed: onboarding === 'after' },
		)
		const calls = await mockFanRpc(page, {
			'ArtistService/ListTop': {
				artists: Array.from({ length: 50 }, (_, i) => ({
					id: { value: fakeId(`top-${i}`) },
					name: { value: `TOP ${i}` },
					mbid: { value: '' },
				})),
			},
			'ArtistService/ListSimilar': (body) => {
				const seed = (body.artistId as { value: string }).value
				return {
					body: {
						artists: Array.from({ length: 10 }, (_, i) => ({
							id: { value: fakeId(`similar-${seed}-${i}`) },
							name: { value: `SIMILAR ${i}` },
							mbid: { value: '' },
						})),
					},
				}
			},
		})

		await page.goto('/discovery')
		await expect
			.poll(() => callsOf(calls, 'ArtistService/ListSimilar').length, {
				timeout: 30_000,
			})
			.toBe(FOLLOWED.length)

		expect(
			callsOf(calls, 'ArtistService/ListSimilar')
				.map((c) => (c.body.artistId as { value: string }).value)
				.toSorted(),
		).toEqual(FOLLOWED.map((a) => a.id).toSorted())
	})
}
