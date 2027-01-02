import type { AccountCause, FailureCause } from '../../failure/failure-cause'

/**
 * The picture of each cause, 144 × 112, as SVG markup in the app itself: the
 * failure it explains may be that no file can be fetched. The line takes the
 * text colour; `go`, `wait`, `stop` and `gap` are the accents of
 * `failure-illustration.css`.
 */
const LINE =
	'fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"'

/** A cable pulled out of its socket. */
const unplugged = `<g ${LINE}><rect x="14" y="26" width="36" height="60" rx="8"/><circle cx="32" cy="56" r="10"/><circle cx="32" cy="56" r="3" fill="currentColor"/><path d="M70 56h16M86 50v12M86 50h8v12h-8"/><rect x="94" y="45" width="24" height="22" rx="5"/><path d="M118 56c16 0 14 22 2 26s-34 0-38 16"/></g><path class="go" ${LINE} d="M60 38l-3-8M70 36l4-8M60 74l-3 8M70 76l4 8"/>`

/** A level meter in its last range. */
const meter = `<g ${LINE}><rect x="18" y="18" width="108" height="76" rx="12"/><path d="M36 70a38 38 0 0 1 50-34"/></g><path class="wait" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" d="M93 39a38 38 0 0 1 15 31"/><path class="wait" ${LINE} d="M72 78L97 49"/><circle cx="72" cy="78" r="6" fill="currentColor"/>`

/** Signal bars, one of four lit. */
const signal = `<g ${LINE}><rect x="56" y="54" width="16" height="36" rx="5"/><rect x="82" y="38" width="16" height="52" rx="5" stroke-dasharray="7 6"/><rect x="108" y="20" width="16" height="70" rx="5" stroke-dasharray="7 6"/></g><rect class="go" fill="currentColor" x="28" y="68" width="20" height="24" rx="6"/>`

/** A stage light that is out. */
const stageLight = `<g ${LINE}><path d="M16 14h112M16 24h112M28 14l10 10 10-10 10 10 10-10 10 10 10-10 10 10 10-10 10 10"/><path d="M72 24v10"/><path d="M58 34h28l5 26H53z"/></g><ellipse class="lamp" cx="72" cy="60" rx="19" ry="5" stroke="currentColor" stroke-width="3.5"/><path ${LINE} stroke-dasharray="1 9" opacity=".75" d="M54 72L40 102M90 72l14 30M72 74v28"/>`

/** A staff pass with a cross. */
const pass = `<g ${LINE}><path d="M50 6l18 24M94 6L76 30"/><rect x="44" y="30" width="56" height="70" rx="9"/><path d="M64 40h16"/><circle cx="72" cy="60" r="9"/><path d="M56 88c1-12 31-12 32 0"/></g><circle class="gap" cx="102" cy="90" r="14"/><circle class="stop" cx="102" cy="90" r="11"/><path class="cross" fill="none" stroke-width="3" stroke-linecap="round" d="M98 86l8 8M106 86l-8 8"/>`

export const ILLUSTRATIONS: Readonly<
	Record<FailureCause | AccountCause, string>
> = {
	offline: unplugged,
	tooMany: meter,
	noAnswer: signal,
	service: stageLight,
	accountTaken: pass,
	accountRemoved: pass,
}
