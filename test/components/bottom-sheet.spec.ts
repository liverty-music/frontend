import { DI, INode, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BottomSheet } from '../../src/components/bottom-sheet/bottom-sheet'
import { IBottomSheetTracker } from '../../src/services/bottom-sheet-tracker'

function makePopover() {
	return {
		showPopover: vi.fn(),
		hidePopover: vi.fn(),
		setAttribute: vi.fn(),
		removeAttribute: vi.fn(),
		querySelectorAll: vi.fn(() => [] as unknown as NodeListOf<HTMLElement>),
	}
}

describe('BottomSheet', () => {
	let sut: BottomSheet
	let host: HTMLElement
	let popover: ReturnType<typeof makePopover>
	let scrollArea: HTMLDivElement
	let sheetBody: HTMLElement
	let container: ReturnType<typeof DI.createContainer>

	beforeEach(() => {
		host = document.createElement('div')
		host.dispatchEvent = vi.fn().mockReturnValue(true)

		popover = makePopover()
		scrollArea = document.createElement('div')
		scrollArea.className = 'scroll-area'
		scrollArea.scrollTo = vi.fn()
		sheetBody = document.createElement('section')
		sheetBody.className = 'sheet-body'

		container = DI.createContainer()
		container.register(Registration.instance(INode, host))
		sut = container.get(BottomSheet)

		Object.defineProperty(sut, 'popoverEl', { value: popover, writable: true })
		Object.defineProperty(sut, 'scrollArea', {
			value: scrollArea,
			writable: true,
		})
		Object.defineProperty(sut, 'sheetBody', {
			value: sheetBody,
			writable: true,
		})
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	// Drive the sheet to open+settled without a real IntersectionObserver,
	// including the user gesture a swipe-dismiss implies.
	function openAndSettle(): void {
		sut.openChanged(true)
		sut.updateVisibility(1)
		swipeStart()
	}

	/** Fire the first user gesture on the scroll area, as a real swipe would. */
	function swipeStart(): void {
		scrollArea.dispatchEvent(new Event('pointerdown'))
	}

	describe('close request (Android back)', () => {
		const watchers: FakeWatcher[] = []
		class FakeWatcher {
			public onclose: (() => void) | null = null
			public destroy = vi.fn()
			constructor() {
				watchers.push(this)
			}
		}

		beforeEach(() => {
			watchers.length = 0
			vi.stubGlobal('CloseWatcher', FakeWatcher)
		})
		afterEach(() => {
			vi.unstubAllGlobals()
		})

		it('closes a dismissable sheet', () => {
			openAndSettle()
			watchers[0].onclose?.()
			expect(scrollArea.scrollTo).toHaveBeenCalledWith({
				top: 0,
				behavior: 'smooth',
			})
		})

		it('keeps a sheet that must be answered, and goes on watching', () => {
			// @spec components/infrastructure/fan/web/global/bottom-sheet "Back on a sheet that must be answered"
			sut.dismissable = false
			openAndSettle()
			watchers[0].onclose?.()
			expect(scrollArea.scrollTo).not.toHaveBeenCalled()
			expect(watchers).toHaveLength(2)
		})

		it('does not watch when the consumer owns a history entry', () => {
			// @spec components/infrastructure/fan/web/global/bottom-sheet "Back on a sheet with its own address"
			sut.ownsHistory = true
			openAndSettle()
			expect(watchers).toHaveLength(0)
		})

		it('stops watching once the sheet closes', () => {
			openAndSettle()
			sut.updateVisibility(0)
			expect(watchers[0].destroy).toHaveBeenCalled()
		})

		// Two watchers made without a user gesture share a group, and one back
		// gesture would close both.
		// @spec components/infrastructure/fan/web/global/bottom-sheet "Back over two sheets"
		it('holds one watcher for stacked sheets, for the one on top', () => {
			const tracker = container.get(IBottomSheetTracker)
			const sheet = (takesCloseRequest: boolean) => ({
				takesCloseRequest,
				closeRequested: vi.fn(),
				inertBackground: vi.fn(),
				restoreBackground: vi.fn(),
			})
			const below = sheet(true)
			const above = sheet(true)
			const live = () => watchers.filter((w) => !w.destroy.mock.calls.length)

			tracker.takeScreen(below)
			tracker.takeScreen(above)
			expect(live()).toHaveLength(1)

			// A watcher that has fired is spent, as in the browser.
			const [watcher] = live()
			watcher.destroy()
			watcher.onclose?.()
			expect(above.closeRequested).toHaveBeenCalledOnce()
			expect(below.closeRequested).not.toHaveBeenCalled()

			// A sheet with its own history entry on top: nothing watches, so
			// going back reaches the history and not the sheet below.
			tracker.takeScreen(sheet(false))
			expect(live()).toHaveLength(0)
		})
	})

	describe('open-sheet tracking', () => {
		it('reports itself open while shown and closed after a dismiss or teardown', () => {
			const tracker = container.get(IBottomSheetTracker)
			openAndSettle()
			expect(tracker.anyOpen).toBe(true)

			// Swipe-dismiss completes once the body has left the viewport.
			sut.updateVisibility(0)
			expect(tracker.anyOpen).toBe(false)

			sut.openChanged(true)
			expect(tracker.anyOpen).toBe(true)
			sut.detaching()
			expect(tracker.anyOpen).toBe(false)
		})

		it('does not count a sheet whose popover could not be shown', () => {
			popover.showPopover.mockImplementation(() => {
				throw new Error('not connected')
			})
			sut.openChanged(true)
			expect(container.get(IBottomSheetTracker).anyOpen).toBe(false)
		})
	})

	describe('openChanged()', () => {
		it('calls showPopover on the host when opening', () => {
			sut.openChanged(true)

			expect(popover.showPopover).toHaveBeenCalledOnce()
		})

		it('scrolls to the dismiss zone (closed stop) when closing', () => {
			openAndSettle()

			sut.openChanged(false)

			expect(scrollArea.scrollTo).toHaveBeenCalledWith(
				expect.objectContaining({ top: 0 }),
			)
		})
	})

	describe('dismiss via IntersectionObserver', () => {
		it('hides and emits sheet-closed when the body leaves the viewport after settling', () => {
			openAndSettle()
			sut.open = true

			sut.updateVisibility(0)

			expect(popover.hidePopover).toHaveBeenCalledOnce()
			expect(sut.open).toBe(false)
			expect(host.dispatchEvent).toHaveBeenCalledWith(
				expect.objectContaining({ type: 'sheet-closed' }),
			)
		})

		it('does not dismiss before the sheet has settled (just-opened guard)', () => {
			sut.openChanged(true)
			// Transient off-screen ratio during the open re-snap, before settle.
			sut.updateVisibility(0)

			expect(popover.hidePopover).not.toHaveBeenCalled()
		})

		it('does not dismiss on an engine re-snap the user never triggered', () => {
			// Regression guard for the WebKit "flash then close" defect (#540).
			// The `initial-snap` keyframe suppresses the dismiss-zone snap point
			// for 0.01s so the browser lands on the body; when it ends the snap
			// point returns and WebKit re-snaps AWAY. The sheet has settled by
			// then, so `settled` alone let that engine scroll close it ~400ms
			// after opening, untouched.
			sut.openChanged(true)
			sut.updateVisibility(1) // settled
			sut.updateVisibility(0) // engine's scroll, NOT a gesture

			expect(popover.hidePopover).not.toHaveBeenCalled()
		})

		it('still dismisses once the user has touched the sheet', () => {
			// The guard must not make the sheet undismissable.
			sut.openChanged(true)
			sut.updateVisibility(1)
			sut.updateVisibility(0)
			expect(popover.hidePopover).not.toHaveBeenCalled()

			swipeStart()
			sut.updateVisibility(1)
			sut.updateVisibility(0)

			expect(popover.hidePopover).toHaveBeenCalledOnce()
		})

		it('stays open when the gesture reverses back to the body (no bounce-back)', () => {
			openAndSettle()

			sut.updateVisibility(0.5)
			sut.updateVisibility(1)

			expect(popover.hidePopover).not.toHaveBeenCalled()
			expect(host.dispatchEvent).not.toHaveBeenCalled()
		})
	})

	describe('tap-outside dismiss', () => {
		it('closes a dismissable sheet on dismiss-zone click', () => {
			openAndSettle()
			sut.dismissable = true

			sut.onDismissZoneClick()

			expect(scrollArea.scrollTo).toHaveBeenCalled()
		})

		it('does not close a non-dismissable sheet on dismiss-zone click', () => {
			openAndSettle()
			sut.dismissable = false
			;(scrollArea.scrollTo as ReturnType<typeof vi.fn>).mockClear()

			sut.onDismissZoneClick()

			expect(scrollArea.scrollTo).not.toHaveBeenCalled()
		})
	})

	describe('background inert', () => {
		// @spec components/infrastructure/fan/web/global/bottom-sheet "A snack or a confirmation over a sheet"
		it('inerts the rest of the page but keeps an element marked data-over-sheets interactive', () => {
			// body > shell > [main > dialog, snack-bar[data-over-sheets], aside]
			const shell = document.createElement('div')
			const main = document.createElement('main')
			const dialog = document.createElement('dialog')
			Object.assign(dialog, { showPopover: vi.fn(), hidePopover: vi.fn() })
			const snackBar = document.createElement('snack-bar')
			snackBar.setAttribute('data-over-sheets', '')
			const aside = document.createElement('aside')
			main.append(dialog)
			shell.append(main, snackBar, aside)
			document.body.append(shell)
			Object.defineProperty(sut, 'popoverEl', { value: dialog, writable: true })

			sut.openChanged(true)

			expect(aside.inert).toBe(true)
			expect(snackBar.inert).toBeFalsy()
			sut.detaching()
			expect(aside.inert).toBe(false)
			shell.remove()
		})
	})

	describe('detaching()', () => {
		it('hides the popover without emitting sheet-closed', () => {
			openAndSettle()

			sut.detaching()

			expect(popover.hidePopover).toHaveBeenCalledOnce()
			expect(host.dispatchEvent).not.toHaveBeenCalled()
		})
	})
})
