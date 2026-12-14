import { StorageKeys } from '../../constants/storage-keys'
import { sharedImageOf } from '../../lib/share/share-address'
import { loadOnboardingComplete } from './onboarding-storage'

/**
 * Which onboarding the visitor goes through: a friend who came from a shared
 * tier list makes one first, everyone else sees the Timetable first
 * (recommend-liverty-music-to-a-friend "A friend from a tier list makes one
 * first").
 */
export type OnboardingStory = 'tier' | 'standard'

export function loadOnboardingStory(): OnboardingStory {
	try {
		return localStorage.getItem(StorageKeys.onboardingStory) === 'tier'
			? 'tier'
			: 'standard'
	} catch {
		return 'standard'
	}
}

/**
 * Chooses the story from the query string of the first arrival, and keeps it:
 * a later arrival does not change it while the fan is onboarding. Called at
 * start-up, before the router moves off the address the visitor came by.
 */
export function chooseOnboardingStory(search: string): void {
	try {
		if (loadOnboardingComplete()) return
		if (localStorage.getItem(StorageKeys.onboardingStory) !== null) return
		const story: OnboardingStory =
			sharedImageOf(search) === 'tier' ? 'tier' : 'standard'
		localStorage.setItem(StorageKeys.onboardingStory, story)
	} catch {
		// Blocked storage: the standard story.
	}
}
