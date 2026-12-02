// TEMPORARY: find which listener binding runs after it was unbound (nightly
// unhandled error "Cannot read properties of undefined (reading 'overrideContext')").
import { ListenerBinding } from '@aurelia/runtime-html'

type Dbg = ListenerBinding & {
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
