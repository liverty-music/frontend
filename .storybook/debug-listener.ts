// TEMPORARY: find which listener binding runs after it was unbound (nightly
// unhandled error "Cannot read properties of undefined (reading 'overrideContext')").
import { ListenerBinding } from '@aurelia/runtime-html'

type Dbg = ListenerBinding & {
	__adds?: number
	__removes?: number
	__unbound?: string
	__unboundAt?: number
	__probe?: boolean
	_scope?: unknown
}
const proto = ListenerBinding.prototype as unknown as {
	handleEvent: (e: Event) => void
	unbind: () => void
}
const handle = proto.handleEvent
const unbind = proto.unbind
proto.unbind = function (this: Dbg) {
	const was = this.isBound
	if (was) {
		this.__unbound = new Error().stack
		this.__unboundAt = performance.now()
	}
	const result = unbind.call(this)
	// Is the DOM listener really gone? Send the same event to the target once.
	if (was && (this.target as Element).className === 'snack-swipe') {
		this.__probe = true
		this.target.dispatchEvent(new Event(this.targetEvent))
		this.__probe = false
	}
	return result
}
proto.handleEvent = function (this: Dbg, e: Event) {
	if (this._scope === undefined) {
		const t = this.target as Element
		console.error(
			`LISTENERDBG ${JSON.stringify({
				probe: this.__probe === true,
				adds: this.__adds,
				removes: this.__removes,
				targetIsCurrent: e.target === e.currentTarget,
				eventTarget: (e.target as Element | null)?.className,
				event: e.type,
				trusted: e.isTrusted,
				phase: e.eventPhase,
				sinceUnbindMs: Math.round(performance.now() - (this.__unboundAt ?? 0)),
				eventAgeMs: Math.round(performance.now() - e.timeStamp),
				tag: t.nodeName,
				cls: String(t.className).slice(0, 80),
				connected: t.isConnected,
				stack: (this.__unbound ?? 'never unbound')
					.split('\n')
					.slice(1, 6)
					.join(' | '),
			})}`,
		)
	}
	return handle.call(this, e)
}

// Count how often each binding was registered and removed on the DOM.
const add = EventTarget.prototype.addEventListener
const remove = EventTarget.prototype.removeEventListener
EventTarget.prototype.addEventListener = function (
	this: EventTarget,
	type: string,
	callback: EventListenerOrEventListenerObject | null,
	options?: boolean | AddEventListenerOptions,
) {
	if (callback instanceof ListenerBinding) {
		const b = callback as Dbg
		b.__adds = (b.__adds ?? 0) + 1
	}
	return add.call(this, type, callback, options)
} as typeof add
EventTarget.prototype.removeEventListener = function (
	this: EventTarget,
	type: string,
	callback: EventListenerOrEventListenerObject | null,
	options?: boolean | EventListenerOptions,
) {
	if (callback instanceof ListenerBinding) {
		const b = callback as Dbg
		b.__removes = (b.__removes ?? 0) + 1
	}
	return remove.call(this, type, callback, options)
} as typeof remove
