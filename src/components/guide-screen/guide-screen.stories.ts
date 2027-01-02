import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { bindable, CustomElement, Registration, resolve } from 'aurelia'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { GuideTargetCustomAttribute } from '../../custom-attributes/guide-target'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { IAuthService } from '../../services/auth-service'
import { type GuideMoment, IGuideService } from '../../services/guide-service'
import { IOnboardingService } from '../../services/onboarding-service'
import { GuideScreen } from './guide-screen'

/** Shows `moment` once attached, as a screen does when its condition holds. */
class GuideStoryDriver {
	@bindable public moment: GuideMoment = 'discovery.swap'
	private readonly guide = resolve(IGuideService)

	public attached(): void {
		// replay() ignores the seen mark a previous story run left on the device.
		this.guide.replay(this.moment)
	}

	public detaching(): void {
		this.guide.dismiss(this.moment, 'route_leave')
	}
}
const Driver = CustomElement.define(
	{ name: 'guide-story-driver', template: '', bindables: ['moment'] },
	GuideStoryDriver,
)

const meta = {
	title: 'Components/GuideScreen',
	component: GuideScreen,
} satisfies Meta<typeof GuideScreen>

export default meta
type Story = StoryObj<typeof meta>

const items = [
	Registration.instance(IAuthService, { isAuthenticated: false }),
	Registration.instance(IOnboardingService, { isOnboarding: true }),
	Registration.instance(IAnalyticsService, {
		capture() {},
		identify() {},
		reset() {},
		getFeatureFlag: (_k: string, d: unknown) => d,
		captureException: () => undefined,
		addExceptionStep() {},
	}),
]

/**
 * A page with a target, a control elsewhere and a counter of taps each one
 * received, so a play function can show both still work under the moment.
 */
function render(target: string, moment: GuideMoment): Story['render'] {
	return () =>
		defineAureliaStory({
			template: `
			<div lang="ja">
				${target}
				<button type="button" data-testid="elsewhere" click.trigger="otherTaps++"
					style="position: fixed; inset-block-start: 8px; inset-inline-start: 8px;">ページのボタン</button>
				<p data-testid="counts">target \${targetTaps} / elsewhere \${otherTaps}</p>
				<guide-screen></guide-screen>
				<guide-story-driver moment="${moment}"></guide-story-driver>
			</div>`,
			props: {
				targetTaps: 0,
				otherTaps: 0,
				useTarget(this: { targetTaps: number }) {
					this.targetTaps++
				},
			},
			register: [GuideScreen, GuideTargetCustomAttribute, Driver],
			items,
		})
}

const BUTTON_TARGET = `
	<button type="button" data-testid="target" guide-target="discovery.swap"
		click.trigger="useTarget()"
		style="position: fixed; inset-block-end: 80px; inset-inline-end: 16px; inline-size: 64px; block-size: 64px;">
		ライブ
	</button>`

const FIELD_TARGET = `
	<div data-testid="target" guide-target="discovery.follow" click.trigger="useTarget()"
		style="position: fixed; inset: 64px 0 80px; background: var(--md-sys-color-surface-container);">
	</div>`

async function shownScreen(root: HTMLElement): Promise<HTMLElement> {
	return waitFor(() => {
		const screen = root.querySelector<HTMLElement>('.tutorial-screen')
		if (
			!screen?.matches(':popover-open') ||
			!screen.querySelector('.tutorial-wall')
		) {
			throw new Error('tutorial not shown yet')
		}
		return screen
	})
}

const part = (screen: HTMLElement, selector: string): HTMLElement => {
	const el = screen.querySelector<HTMLElement>(selector)
	if (!el) throw new Error(`${selector} missing`)
	return el
}

export const ButtonTarget: Story = {
	render: render(BUTTON_TARGET, 'discovery.swap'),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const target = canvas.getByTestId('target')
		const screen = await shownScreen(canvasElement)

		// @spec components/infrastructure/fan/web/global/guide-moment "Screen reader"
		expect(screen).toHaveRole('status')
		expect(part(screen, '.visually-hidden').textContent).toBe(
			'すぐに行けるライブも見てみよう！',
		)
		expect(document.activeElement).not.toBe(screen)

		// @spec components/infrastructure/fan/web/global/guide-moment "The page stays usable"
		// Only the wall takes taps; the dim layer does not.
		expect(getComputedStyle(screen).pointerEvents).toBe('none')
		expect(getComputedStyle(part(screen, '.tutorial-spot')).pointerEvents).toBe(
			'none',
		)

		// @spec components/infrastructure/fan/web/global/guide-moment "Tapping the target performs its action"
		await userEvent.click(target)
		expect(canvas.getByTestId('counts')).toHaveTextContent('target 1')
	},
}

export const FadesOut: Story = {
	tags: ['reduced-motion'],
	render: render(BUTTON_TARGET, 'discovery.swap'),
	play: async ({ canvasElement }) => {
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
		const canvas = within(canvasElement)
		const screen = await shownScreen(canvasElement)

		// @spec components/infrastructure/fan/web/global/guide-moment "The tutorial screen closes with a fade"
		const style = getComputedStyle(screen)
		if (reduce) {
			expect(style.transitionDuration).toBe('0s')
		} else {
			expect(style.transitionProperty).toContain('opacity')
			expect(style.transitionDuration.split(', ')[0]).toBe('0.2s')
		}

		await userEvent.click(canvas.getByTestId('elsewhere'))
		await waitFor(() => expect(screen.matches(':popover-open')).toBe(false))
		// It takes no tap while it goes, and is then no longer rendered.
		expect(screen.inert).toBe(true)
		await waitFor(() =>
			expect(screen.querySelector('tutorial-rig')).not.toBeInTheDocument(),
		)
	},
}

/** A target low on a 320 px phone: the wall stands above it. */
export const OnAPhone: Story = {
	globals: { viewport: { value: 'mobile1' } },
	render: render(BUTTON_TARGET, 'discovery.swap'),
	play: async ({ canvasElement }) => {
		const screen = await shownScreen(canvasElement)
		// @spec components/infrastructure/fan/web/global/guide-moment "The words do not cover the target"
		await waitFor(() =>
			expect(
				part(screen, '.tutorial-wall').getBoundingClientRect().bottom,
			).toBeLessThan(
				within(canvasElement).getByTestId('target').getBoundingClientRect().top,
			),
		)
	},
}

export const TapElsewhere: Story = {
	render: render(BUTTON_TARGET, 'discovery.swap'),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const target = canvas.getByTestId('target')
		const screen = await shownScreen(canvasElement)

		// @spec components/infrastructure/fan/web/global/guide-moment "Tap elsewhere"
		await userEvent.click(canvas.getByTestId('elsewhere'))
		expect(canvas.getByTestId('counts')).toHaveTextContent('elsewhere 1')
		await waitFor(() => expect(screen.matches(':popover-open')).toBe(false))
		expect(target).not.toHaveAttribute('data-guide-active')
		// The anchor stays, so the tutorial fades out where it was.
		expect(getComputedStyle(target).anchorName).toBe('--guide-target')
	},
}

export const Escape: Story = {
	render: render(BUTTON_TARGET, 'discovery.swap'),
	play: async ({ canvasElement }) => {
		const screen = await shownScreen(canvasElement)
		// @spec components/infrastructure/fan/web/global/guide-moment "Escape closes the guide"
		await userEvent.keyboard('{Escape}')
		await waitFor(() => expect(screen.matches(':popover-open')).toBe(false))
	},
}

/**
 * The bubble field fills the screen below the header and the search bar: the
 * wall hangs above it, over the header, and covers none of its bubbles.
 */
export const BubbleField: Story = {
	render: render(FIELD_TARGET, 'discovery.follow'),
	play: async ({ canvasElement }) => {
		const screen = await shownScreen(canvasElement)
		const field = within(canvasElement)
			.getByTestId('target')
			.getBoundingClientRect()
		const spot = part(screen, '.tutorial-spot')
		expect(spot.getBoundingClientRect().top).toBeCloseTo(field.top, 0)
		// @spec components/infrastructure/fan/web/global/guide-moment "The words do not cover the target"
		await waitFor(() =>
			expect(
				part(screen, '.tutorial-wall').getBoundingClientRect().bottom,
			).toBeLessThanOrEqual(field.top),
		)
	},
}
