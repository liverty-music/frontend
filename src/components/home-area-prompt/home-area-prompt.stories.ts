import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, waitFor } from 'storybook/test'

import { releaseFocus } from '../../../.storybook/release-focus'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import ja from '../../locales/ja/translation.json'
import { IAudioEngine } from '../../services/audio-engine'
import { IHomeAreaPromptService } from '../../services/home-area-prompt-service'
import { IOnboardingService } from '../../services/onboarding-service'
import { IUserStore } from '../../services/user-store'
import { HomeAreaPrompt } from './home-area-prompt'

const meta = {
	title: 'Components/HomeAreaPrompt',
	component: HomeAreaPrompt,
} satisfies Meta<typeof HomeAreaPrompt>

export default meta
type Story = StoryObj<typeof meta>

const played = { notes: 0, flourishes: 0 }
const audio = {
	muted: false,
	volume: 1,
	unlock() {},
	prepare() {},
	holdCreation: () => () => {},
	playTutorialNote: () => {
		played.notes++
	},
	playTutorialFlourish: () => {
		played.flourishes++
	},
}

/** The prompt as a screen that wants a home area opens it. */
const render: Story['render'] = () => {
	played.notes = 0
	played.flourishes = 0
	return defineAureliaStory({
		template: '<div lang="ja"><home-area-prompt></home-area-prompt></div>',
		register: [HomeAreaPrompt],
		items: [
			Registration.instance(IHomeAreaPromptService, {
				isWanted: true,
				spot: document.body,
				closed() {},
			}),
			Registration.instance(IUserStore, {
				currentHome: null,
				saveHome: async () => {},
			}),
			Registration.instance(IOnboardingService, { isOnboarding: true }),
			Registration.instance(IAnalyticsService, { capture() {} }),
			Registration.instance(IAudioEngine, audio),
		],
	})
}

export const ReducedMotion = {
	tags: ['reduced-motion'],
	render,
	play: async ({ canvasElement, globals }) => {
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
		if (import.meta.env.MODE === 'test') {
			await expect(reduce).toBe(globals.reducedMotion)
		}
		const rig = await waitFor(() => {
			const el = canvasElement.querySelector<HTMLElement>(
				'dialog[open] tutorial-rig',
			)
			if (!el?.querySelector('.tutorial-char')) throw new Error('no line yet')
			return el
		})
		if (reduce) {
			// @spec components/infrastructure/fan/web/global/guide-moment "Home-area prompt under reduced motion"
			// Read as the wall appears: the whole line, with nothing to wait for.
			const chars = [...rig.querySelectorAll<HTMLElement>('.tutorial-char')]
			await expect(chars.map((c) => c.textContent).join('')).toBe(
				ja.homeAreaPrompt.timetable.replaceAll('\n', ''),
			)
			await expect(chars.filter((c) => c.dataset.on !== 'true')).toHaveLength(0)
			await expect(rig.getAnimations({ subtree: true })).toHaveLength(0)
			await expect([played.notes, played.flourishes]).toEqual([0, 0])
		}
		releaseFocus()
	},
} satisfies Story
