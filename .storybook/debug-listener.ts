// Throwaway diagnostic for the snack-bar `overrideContext` error: reports a
// ListenerBinding that handles an event after it was unbound, with the history
// of its addEventListener and removeEventListener calls. Not to be merged.
import { ListenerBinding } from '@aurelia/runtime-html'

type Dbg = ListenerBinding & {
	__adds?: { t: number; type: string; el: string }[]
	__removes?: { t: number; type: string; stack: string }[]
	isBound: boolean
	target: Element
	targetEvent: string
}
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
	if (cb instanceof ListenerBinding) {
		const b = cb as unknown as Dbg
		;(b.__removes ??= []).push({
			t: Math.round(performance.now()),
			type,
			stack: String(new Error().stack).split('\n').slice(2, 6).join(' | '),
		})
	}
	return remove.call(this, type, cb, o)
} as typeof remove
const handle = ListenerBinding.prototype.handleEvent
ListenerBinding.prototype.handleEvent = function (this: Dbg, e: Event) {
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
				sameTarget: e.target === this.target,
				phase: e.eventPhase,
			})}`,
		)
	}
	return handle.call(this, e)
}
