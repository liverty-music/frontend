// TEMPORARY: find which listener binding runs after it was unbound (nightly
// unhandled error "Cannot read properties of undefined (reading 'overrideContext')").
import { ListenerBinding } from '@aurelia/runtime-html'

type Dbg = ListenerBinding & { __unbound?: string; _scope?: unknown }
const proto = ListenerBinding.prototype as unknown as {
	handleEvent: (e: Event) => void
	unbind: () => void
}
const handle = proto.handleEvent
const unbind = proto.unbind
proto.unbind = function (this: Dbg) {
	if (this.isBound) this.__unbound = new Error().stack
	return unbind.call(this)
}
proto.handleEvent = function (this: Dbg, e: Event) {
	if (this._scope === undefined) {
		const t = this.target as Element
		console.error(
			`LISTENERDBG ${JSON.stringify({
				event: e.type,
				bound: this.isBound,
				tag: t.nodeName,
				cls: String(t.className).slice(0, 80),
				connected: t.isConnected,
				stack: (this.__unbound ?? 'never unbound')
					.split('\n')
					.slice(1, 14)
					.join(' | '),
			})}`,
		)
	}
	return handle.call(this, e)
}
