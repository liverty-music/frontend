import { tasksSettled } from '@aurelia/runtime'
import { DI } from 'aurelia'

export const IViewTransitionService =
	DI.createInterface<IViewTransitionService>('IViewTransitionService', (x) =>
		x.singleton(ViewTransitionService),
	)

export interface IViewTransitionService extends ViewTransitionService {}

/** State that names, or styles, what a transition is about to move. */
export interface TransitionMarks {
	/** Applied before the old snapshot is taken. */
	set(): void
	/** Applied when the transition ends, also when a later one skips it. */
	clear(): void
}

/**
 * Runs an edit of the screen in place (a row removed or restored, a mode
 * switched, a view turned over) as a View Transition. What has a
 * `view-transition-name` animates on its own. The default `root` cross-fade, a
 * route-level effect, is suppressed meanwhile (`vt-suppress-root`,
 * global.css): otherwise the header and the bottom navigation, unnamed and
 * captured in `root`, dip in opacity and read as disappearing. A change of
 * screen is ScreenTransition's job.
 */
export class ViewTransitionService {
	private latest: ViewTransition | null = null

	/**
	 * Where the browser has no View Transitions the edit is made at once, and
	 * under reduced motion a global rule stops the animation. Resolves once the
	 * edit has been made.
	 */
	public run(change: () => void, marks?: TransitionMarks): Promise<void> {
		if (typeof document.startViewTransition !== 'function') {
			change()
			return Promise.resolve()
		}
		const root = document.documentElement
		root.classList.add('vt-suppress-root')
		// The browser takes the old snapshot at its next frame; marks bound in
		// templates are written before that, in a microtask.
		marks?.set()
		// The new snapshot waits for Aurelia's queued writes (attribute bindings
		// such as `data-editing.bind`). `runTasks()` would make them at once, but
		// it throws when they take over 100 ms, as on a slow phone, and drops the
		// rest of them. The queue needs no frame, which the browser holds back
		// while it snapshots.
		const transition = document.startViewTransition(async () => {
			change()
			await tasksSettled()
		})
		this.latest = transition
		// The browser can skip the transition and reject `ready`; the edit is
		// still made, without the animation.
		void transition.ready.catch(() => {})
		void transition.finished.finally(() => {
			marks?.clear()
			// A newer transition skips this one; it keeps the class until it ends.
			if (this.latest !== transition) return
			this.latest = null
			root.classList.remove('vt-suppress-root')
		})
		return Promise.resolve(transition.updateCallbackDone)
	}
}
