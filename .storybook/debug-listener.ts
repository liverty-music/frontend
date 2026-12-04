// Throwaway diagnostic for the snack-bar `overrideContext` error: reports a
// ListenerBinding that handles an event after it was unbound, with the history
// of its addEventListener and removeEventListener calls. Not to be merged.
import { ListenerBinding } from '@aurelia/runtime-html'

type Removal = {
	t: number
	type: string
	connected: boolean
	inDispatch: string | null
	probeHit: boolean
	stack: string
}
type Dbg = ListenerBinding & {
	__adds?: { t: number; type: string; el: string }[]
	__removes?: Removal[]
	__dispatchAtRemoval?: Event
	isBound: boolean
	target: Element
	targetEvent: string
}
// Synthetic events the probe dispatches; the wrapper records them and does not
// run the binding.
const probes = new WeakSet<Event>()
// The bindings the current probe reached.
const probeHits = new Set<unknown>()
// When each trusted scroll's dispatch began, and whether its target was in
// the document then: the first listener on the path (window, capture) sees it.
const started = new WeakMap<Event, { at: number; connected: boolean }>()
window.addEventListener(
	'scroll',
	(e) => {
		if (!e.isTrusted || started.has(e)) return
		started.set(e, {
			at: Math.round(performance.now()),
			connected: (e.target as Node | null)?.isConnected ?? false,
		})
	},
	{ capture: true },
)
const add = EventTarget.prototype.addEventListener
const remove = EventTarget.prototype.removeEventListener
EventTarget.prototype.addEventListener = function (
	this: EventTarget,
	type: string,
	cb: EventListenerOrEventListenerObject | null,
	o?: boolean | AddEventListenerOptions,
) {
	if (cb instanceof ListenerBinding) {
		const b = cb as unknown as Dbg
		;(b.__adds ??= []).push({
			t: Math.round(performance.now()),
			type,
			el: (this as Element).className,
		})
	}
	return add.call(this, type, cb, o)
} as typeof add
EventTarget.prototype.removeEventListener = function (
	this: EventTarget,
	type: string,
	cb: EventListenerOrEventListenerObject | null,
	o?: boolean | EventListenerOptions,
) {
	const result = remove.call(this, type, cb, o)
	if (cb instanceof ListenerBinding && type === 'scroll') {
		const b = cb as unknown as Dbg
		const current = (window as unknown as { event?: Event }).event
		b.__dispatchAtRemoval = current
		// Did the removal match? A synthetic scroll on the same target reaches the
		// binding only if it is still registered.
		probeHits.clear()
		const probe = new Event('scroll')
		probes.add(probe)
		this.dispatchEvent(probe)
		;(b.__removes ??= []).push({
			t: Math.round(performance.now()),
			type,
			connected: (this as Element).isConnected,
			inDispatch: current
				? `${current.type} trusted=${current.isTrusted} ts=${Math.round(current.timeStamp)} phase=${current.eventPhase} target=${(current.target as Element | null)?.className ?? String(current.target)}`
				: null,
			probeHit: probeHits.has(b),
			stack: String(new Error().stack).split('\n').slice(2, 9).join(' | '),
		})
	}
	return result
} as typeof remove
const handle = ListenerBinding.prototype.handleEvent
ListenerBinding.prototype.handleEvent = function (this: Dbg, e: Event) {
	if (probes.has(e)) {
		probeHits.add(this)
		return
	}
	if (!this.isBound) {
		console.error(
			`LATE-LISTENER ${JSON.stringify({
				now: Math.round(performance.now()),
				type: e.type,
				trusted: e.isTrusted,
				evTs: Math.round(e.timeStamp),
				connected: this.target.isConnected,
				cls: this.target.className,
				adds: this.__adds,
				removes: this.__removes,
				sameEventAsRemoval: e === this.__dispatchAtRemoval,
				sameTarget: e.target === this.target,
				currentTargetIsTarget: e.currentTarget === this.target,
				phase: e.eventPhase,
				dispatchStart: started.get(e) ?? null,
				path: e
					.composedPath()
					.map((n) =>
						n instanceof Element
							? `${n.localName}${n.className ? `.${String(n.className).split(' ')[0]}` : ''}`
							: n instanceof Document
								? 'document'
								: n === window
									? 'window'
									: String(n),
					)
					.join('>'),
			})}`,
		)
	}
	return handle.call(this, e)
}
