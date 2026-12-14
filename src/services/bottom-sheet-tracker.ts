import { DI } from 'aurelia'

export const IBottomSheetTracker = DI.createInterface<IBottomSheetTracker>(
	'IBottomSheetTracker',
	(x) => x.singleton(BottomSheetTracker),
)

export interface IBottomSheetTracker extends BottomSheetTracker {}

/** A sheet that can take the whole screen's interaction for itself. */
export interface ModalSheet {
	/** Make everything outside the sheet inert. */
	inertBackground(): void
	/** Undo `inertBackground()`. */
	restoreBackground(): void
	/** False when the consumer keeps a history entry that going back closes. */
	readonly takesCloseRequest: boolean
	/** Android's back gesture, or another close request, arrived. */
	closeRequested(): void
}

/**
 * Which bottom sheets are open, app-wide. Every `<bottom-sheet>` reports its
 * own open and close here, so shell chrome that would cover a sheet (the FAB,
 * a top-layer popover like the sheet itself) can step aside while any sheet
 * is open, whichever screen or component opened it.
 *
 * Sheets stack: one can open over another (the follow limit sheet over a
 * concert sheet). Only the one on top is modal, so it alone decides what is
 * inert; if each sheet inerted its own background, two open sheets would
 * inert each other.
 *
 * The one on top also takes the close request, which would otherwise leave the
 * page. There is one `CloseWatcher` for the whole stack: watchers made without
 * a user gesture (an error sheet) join the group of the one before, and a
 * single back gesture would then close them all.
 */
export class BottomSheetTracker {
	private readonly sheets = new Set<object>()
	private readonly listeners = new Set<() => void>()
	// The sheets that hold the screen, the one on top last. A closing sheet
	// has already left it while it still counts as open.
	private readonly stack: ModalSheet[] = []
	private closeWatcher: CloseWatcher | null = null

	/** Number of open sheets; observable, so bindings re-evaluate. */
	public openCount = 0

	public get anyOpen(): boolean {
		return this.openCount > 0
	}

	public opened(sheet: object): void {
		this.sheets.add(sheet)
		this.update()
	}

	/** Idempotent: a sheet may report closing more than once. */
	public closed(sheet: object): void {
		this.sheets.delete(sheet)
		this.update()
	}

	/** `sheet` is now on top: it alone stays interactive. */
	public takeScreen(sheet: ModalSheet): void {
		this.releaseScreen(sheet)
		this.stack.at(-1)?.restoreBackground()
		this.stack.push(sheet)
		sheet.inertBackground()
		this.watchCloseRequest()
	}

	/**
	 * `sheet` gives the screen back, to the sheet below it or to the page.
	 * Idempotent.
	 */
	public releaseScreen(sheet: ModalSheet): void {
		const at = this.stack.indexOf(sheet)
		if (at < 0) return
		const wasOnTop = at === this.stack.length - 1
		this.stack.splice(at, 1)
		if (!wasOnTop) return
		sheet.restoreBackground()
		this.stack.at(-1)?.inertBackground()
		this.watchCloseRequest()
	}

	public isOnTop(sheet: ModalSheet): boolean {
		return this.stack.at(-1) === sheet
	}

	/**
	 * Call `listener` whenever the number of open sheets changes (the guide
	 * moments wait while any sheet is open). Returns the unsubscribe function.
	 */
	public onChange(listener: () => void): () => void {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	/**
	 * Watch on behalf of the sheet on top. Escape does not come this way: the
	 * sheet cancels its keydown, which stops the close request. Safari 27.2 has
	 * no `CloseWatcher`, and iOS has no back gesture that closes.
	 */
	private watchCloseRequest(): void {
		this.closeWatcher?.destroy()
		this.closeWatcher = null
		if (!this.stack.at(-1)?.takesCloseRequest) return
		if (!('CloseWatcher' in globalThis)) return
		const watcher = new CloseWatcher()
		watcher.onclose = () => {
			this.closeWatcher = null
			this.stack.at(-1)?.closeRequested()
			// A sheet that must be answered stays on top: go on watching.
			if (!this.closeWatcher) this.watchCloseRequest()
		}
		this.closeWatcher = watcher
	}

	private update(): void {
		if (this.openCount === this.sheets.size) return
		this.openCount = this.sheets.size
		for (const listener of this.listeners) listener()
	}
}
