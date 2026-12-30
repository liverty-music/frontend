import { type IContainer, Registration } from 'aurelia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { IFollowRpcClient } from '../../src/adapter/rpc/client/follow-client'
import { saveFollows } from '../../src/adapter/storage/guest-storage'
import type { Artist } from '../../src/entities/artist'
import { IArtistBubbleStore } from '../../src/services/artist-bubble-store'
import { IArtistStore } from '../../src/services/artist-store'
import { IAuthService } from '../../src/services/auth-service'
import { IConcertStore } from '../../src/services/concert-store'
import { runDiscoveryPrefetch } from '../../src/services/discovery-prefetch-task'
import { IFollowPlanStore } from '../../src/services/follow-plan-store'
import { runFollowPrefetch } from '../../src/services/follow-prefetch-task'
import { IFollowStore } from '../../src/services/follow-store'
import { IHapticService } from '../../src/services/haptic-service'
import { IOnboardingService } from '../../src/services/onboarding-service'
import { IPromptCardService } from '../../src/services/prompt-card-service'
import { createTestContainer } from '../helpers/create-container'

const artist = (id: string): Artist => ({ id, name: id, mbid: '' })

/**
 * The app's start for a guest who kept follows on the device, with the real
 * follow and bubble stores: what a page load finds before any route runs.
 */
describe('A guest’s follows at the start of the app', () => {
	const follows = ['g1', 'g2', 'g3', 'g4', 'g5'].map(artist)
	let artists: {
		listTop: ReturnType<typeof vi.fn>
		listSimilar: ReturnType<typeof vi.fn>
	}

	function start(isOnboarding: boolean): IContainer {
		return createTestContainer(
			Registration.instance(IAuthService, {
				isAuthenticated: false,
				ready: Promise.resolve(),
				user: null,
			}),
			Registration.instance(IOnboardingService, {
				isOnboarding,
				isCompleted: !isOnboarding,
			}),
			Registration.instance(IArtistStore, artists),
			Registration.instance(IFollowRpcClient, {}),
			Registration.instance(IConcertStore, { forgetRendered: () => {} }),
			Registration.instance(IPromptCardService, {}),
			Registration.instance(IHapticService, {}),
			Registration.instance(IFollowPlanStore, {}),
		)
	}

	beforeEach(() => {
		localStorage.clear()
		saveFollows(
			follows.map((a) => ({ artist: a, hype: 'nearby', hypeSetBy: 'default' })),
		)
		artists = {
			listTop: vi.fn(async () => [artist('g1'), artist('top')]),
			listSimilar: vi.fn(async (id: string) => [
				artist('g2'),
				artist(`like-${id}`),
			]),
		}
	})

	for (const isOnboarding of [true, false]) {
		const when = isOnboarding ? 'during' : 'after'

		// @spec components/infrastructure/fan/web/route/discovery "User has followed artists (Step 1-b)"
		// @spec components/infrastructure/fan/web/route/discovery "Follow state hydration on page reload"
		// The app only reaches our API, so the listening service of this scenario
		// has no counterpart here: every followed artist's similar artists show.
		// @spec stories/discover-artists "Listening service down"
		it(`seeds Discovery from every kept follow ${when} onboarding`, async () => {
			const container = start(isOnboarding)

			runDiscoveryPrefetch(container, '/discovery')
			const bubbles = container.get(IArtistBubbleStore)
			await vi.waitFor(() => expect(bubbles.field).not.toHaveLength(0))

			expect(artists.listSimilar.mock.calls).toEqual(
				follows.map((a) => [a.id, 10]),
			)
			// The followed artists the server returned are left out.
			expect(bubbles.field.map((a) => a.id).toSorted()).toEqual([
				...follows.map((a) => `like-${a.id}`),
				'top',
			])
		})

		it(`restores the follow list on any screen ${when} onboarding`, async () => {
			const container = start(isOnboarding)

			runFollowPrefetch(container)
			await container.get(IAuthService).ready

			expect(container.get(IFollowStore).followedArtists).toEqual(follows)
		})
	}
})
