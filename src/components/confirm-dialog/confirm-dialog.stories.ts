import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { CustomElement } from 'aurelia'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { typefaceOf } from '../../../.storybook/typeface'
import { ConfirmDialog } from './confirm-dialog'

const meta = {
	title: 'Components/ConfirmDialog',
	component: ConfirmDialog,
	argTypes: {
		heading: { control: 'text', description: 'The question asked.' },
		body: {
			control: 'text',
			description: 'What happens on confirm; a newline starts a new line.',
		},
		confirmLabel: { control: 'text', description: 'The confirm control.' },
		cancelLabel: {
			control: 'text',
			description: 'The safe choice; empty reads 「キャンセル」.',
		},
		tone: {
			control: 'inline-radio',
			options: ['default', 'danger'],
			description: '`danger` for an action that cannot be undone.',
		},
	},
	args: {
		heading: 'サインアウトしますか？',
		body: '次に使うときは、パスキーでもう一度ログインします。',
		confirmLabel: 'サインアウト',
		cancelLabel: '',
		tone: 'default',
	},
} satisfies Meta<typeof ConfirmDialog>

export default meta
type Story = StoryObj<typeof meta>

const template = `
	<confirm-dialog
		heading.bind="heading"
		body.bind="body"
		confirm-label.bind="confirmLabel"
		cancel-label.bind="cancelLabel"
		tone.bind="tone"
	></confirm-dialog>
`

const render: Story['render'] = (args) =>
	defineAureliaStory({ template, props: args, register: [ConfirmDialog] })

/** Open the dialog of the story and return its answer. */
function ask(canvasElement: HTMLElement): Promise<boolean> {
	const host = canvasElement.querySelector('confirm-dialog') as HTMLElement
	return CustomElement.for<ConfirmDialog>(host).viewModel.ask()
}

// Open with Cancel focused (the safe choice first); the confirm control
// answers true. Each story closes the dialog again so the modal does not
// inert the test harness for the next story.
export const Default = {
	render,
	play: async ({ canvasElement }) => {
		const answer = ask(canvasElement)
		const dialog = within(canvasElement).getByRole('alertdialog', {
			name: 'サインアウトしますか？',
		})
		// It fades in from transparent (the open transition).
		await waitFor(() => expect(dialog).toBeVisible())
		// @spec components/infrastructure/fan/web/global/design-tokens "Confirm dialog and event title of the same size"
		// The event title is in typefaces.spec.ts (the concert page).
		const heading = within(dialog).getByRole('heading')
		await expect(typefaceOf(heading)).toBe('Noto Sans JP')
		await expect(getComputedStyle(heading).fontSize).toBe('24px')
		const cancel = within(dialog).getByRole('button', { name: 'キャンセル' })
		await expect(cancel).toHaveFocus()

		await userEvent.click(
			within(dialog).getByRole('button', { name: 'サインアウト' }),
		)
		await expect(await answer).toBe(true)
		// It fades out first (the close transition).
		await waitFor(() => expect(dialog).not.toBeVisible())
	},
} satisfies Story

// The confirm control of an action that cannot be undone is coloured danger.
export const Danger = {
	render,
	args: {
		heading: 'アカウントを削除しますか？',
		body: '本人であることを確かめるため、もう一度パスキーでログインしていただきます。',
		confirmLabel: 'ログインして削除',
		tone: 'danger',
	},
	play: async ({ canvasElement }) => {
		const answer = ask(canvasElement)
		const dialog = within(canvasElement).getByRole('alertdialog')
		const confirm = within(dialog).getByRole('button', {
			name: 'ログインして削除',
		})
		await expect(confirm.getAttribute('data-variant')).toBe('danger')
		await userEvent.click(
			within(dialog).getByRole('button', { name: 'キャンセル' }),
		)
		await expect(await answer).toBe(false)
	},
} satisfies Story

// The guest's sign-up dialog of the concert sheet's notification button: the
// safe choice reads 「あとで」 and still takes focus first.
export const CustomCancelLabel = {
	render,
	args: {
		heading: 'おっと、まだアカウントを持っていないね？',
		body: '通知に必要なアカウントは無料ですぐに作成できるよ！',
		confirmLabel: 'Sign Up',
		cancelLabel: 'あとで',
	},
	play: async ({ canvasElement }) => {
		const answer = ask(canvasElement)
		const dialog = within(canvasElement).getByRole('alertdialog', {
			name: 'おっと、まだアカウントを持っていないね？',
		})
		await waitFor(() => expect(dialog).toBeVisible())
		const later = within(dialog).getByRole('button', { name: 'あとで' })
		await expect(later).toHaveFocus()
		await expect(
			within(dialog).queryByRole('button', { name: 'キャンセル' }),
		).toBeNull()
		await userEvent.click(later)
		await expect(await answer).toBe(false)
	},
} satisfies Story

// Escape closes the modal dialog natively and answers false. The story sends
// the close request Escape makes (`requestClose()`): a synthetic key event is
// untrusted and the browser does not act on it. The real key is pressed in the
// Settings e2e tests.
export const EscapeCancels = {
	render,
	play: async ({ canvasElement }) => {
		const answer = ask(canvasElement)
		const dialog = within(canvasElement).getByRole('alertdialog')
		await expect(
			within(dialog).getByRole('button', { name: 'キャンセル' }),
		).toHaveFocus()
		;(dialog as HTMLDialogElement & { requestClose(): void }).requestClose()
		await expect(await answer).toBe(false)
		// It fades out first (the close transition).
		await waitFor(() => expect(dialog).not.toBeVisible())
	},
} satisfies Story

// The ticket-name confirmation: the new values on a line of their own, then
// what changes. The dialog is the top-most element at its centre even when a
// non-modal popover (a bottom sheet) is open under it.
export const OverAnOpenSheet = {
	render: (args) =>
		defineAureliaStory({
			template: `
				<dialog popover="manual" class="story-sheet" ref="sheet">
					<p>Sheet content</p>
					${template}
				</dialog>
			`,
			props: args,
			register: [ConfirmDialog],
		}),
	args: {
		heading: '名義を変更しますか？',
		body: '鈴木 一郎 / 080-1111-2222\n保有中のチケットの券面もこの名義に変わります。',
		confirmLabel: '変更する',
	},
	play: async ({ canvasElement }) => {
		const sheet = canvasElement.querySelector<HTMLDialogElement>('.story-sheet')
		sheet?.showPopover()
		const answer = ask(canvasElement)
		const dialog = within(canvasElement).getByRole('alertdialog', {
			name: '名義を変更しますか？',
		})
		const box = dialog.getBoundingClientRect()
		const top = document.elementFromPoint(
			box.left + box.width / 2,
			box.top + box.height / 2,
		)
		await expect(dialog.contains(top)).toBe(true)

		await userEvent.click(
			within(dialog).getByRole('button', { name: 'キャンセル' }),
		)
		await expect(await answer).toBe(false)
		sheet?.hidePopover()
	},
} satisfies Story

/**
 * The close: the dialog fades out over the short motion duration and stays in
 * the top layer, above the page, until it is transparent. Runs in both
 * storybook projects; under reduced motion the duration is 0 and the dialog
 * disappears at once.
 */
export const FadesOnClose = {
	tags: ['reduced-motion'],
	render,
	play: async ({ canvasElement, globals }) => {
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
		if (import.meta.env.MODE === 'test') {
			await expect(reduce).toBe(globals.reducedMotion)
		}
		const answer = ask(canvasElement)
		const dialog = within(canvasElement).getByRole('alertdialog')
		await transitionsEnded(dialog)
		await expect(getComputedStyle(dialog).opacity).toBe('1')
		const durations = getComputedStyle(dialog).transitionDuration

		await userEvent.click(
			within(dialog).getByRole('button', { name: 'サインアウト' }),
		)
		await expect(await answer).toBe(true)

		if (reduce) {
			// @spec components/infrastructure/fan/web/global/ui-primitives "Reduced motion"
			// A fade of 100 ms, then it is gone.
			await expect(durations).toBe('0.1s')
			await waitFor(() => expect(getComputedStyle(dialog).display).toBe('none'))
			return
		}

		// @spec components/infrastructure/fan/web/global/ui-primitives "Confirmation dialog closes"
		await expect(durations).toBe('0.2s, 0.2s, 0.2s')
		// Answered and closed, yet still drawn in the top layer while it fades.
		await expect(dialog.hasAttribute('open')).toBe(false)
		await expect(getComputedStyle(dialog).display).not.toBe('none')
		await expect(dialog.matches(':modal')).toBe(false)
		const fade = dialog
			.getAnimations()
			.find((a) => (a as CSSTransition).transitionProperty === 'opacity')
		await expect(fade?.playState).toBe('running')
		// Every transition of the close, `display`'s included.
		await transitionsEnded(dialog)
		await expect(getComputedStyle(dialog).display).toBe('none')
	},
} satisfies Story
