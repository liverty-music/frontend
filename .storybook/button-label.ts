/** The label size and weight of a default text button, measured beside `near`. */
export function defaultButtonLabel(near: Element): {
	size: number
	weight: string
} {
	const probe = document.createElement('button')
	probe.className = 'button'
	probe.textContent = 'OK'
	near.append(probe)
	const style = getComputedStyle(probe)
	const label = {
		size: Number.parseFloat(style.fontSize),
		weight: style.fontWeight,
	}
	probe.remove()
	return label
}
