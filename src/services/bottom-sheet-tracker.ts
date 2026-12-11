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
 */
export class BottomSheetTracker {
	private readonly sheets = new Set<object>()
	private readonly listeners = new Set<() => void>()
	// The sheets that hold the screen, the one on top last. A closing sheet
	// has already left it while it still counts as open.
	private readonly stack: ModalSheet[] = []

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

	private update(): void {
		if (this.openCount === this.sheets.size) return
		this.openCount = this.sheets.size
		for (const listener of this.listeners) listener()
	}
}
