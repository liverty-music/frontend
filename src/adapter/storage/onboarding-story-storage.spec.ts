import { beforeEach, describe, expect, it } from 'vitest'

import {
	chooseOnboardingStory,
	loadOnboardingStory,
} from './onboarding-story-storage'

const STORY = 'stories/recommend-liverty-music-to-a-friend'
const TIER = '?utm_source=share&utm_medium=fan&utm_campaign=tier'

describe('the onboarding story', () => {
	beforeEach(() => localStorage.clear())

	it(`@spec ${STORY} "The friend makes a tier list first"`, () => {
		chooseOnboardingStory(TIER)

		expect(loadOnboardingStory()).toBe('tier')
	})

	it(`@spec ${STORY} "A visitor from an advertisement"`, () => {
		chooseOnboardingStory('?utm_source=x&utm_campaign=launch')

		expect(loadOnboardingStory()).toBe('standard')
	})

	it('is standard for a live lineup image', () => {
		chooseOnboardingStory('?utm_source=share&utm_campaign=timetable')

		expect(loadOnboardingStory()).toBe('standard')
	})

	it('does not change at a later arrival while onboarding', () => {
		chooseOnboardingStory(TIER)
		chooseOnboardingStory('')

		expect(loadOnboardingStory()).toBe('tier')
	})

	it('is not chosen once onboarding is complete', () => {
		localStorage.setItem('onboardingComplete', 'true')

		chooseOnboardingStory(TIER)

		expect(loadOnboardingStory()).toBe('standard')
	})
})
