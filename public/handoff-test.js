// Temporary: finds which way of leaving an in-app browser works on a real
// phone, and whether the page can tell that it did not.
;(() => {
	const here = `${location.host}${location.pathname}`
	const target = (way) => `https://${here}?opened=${way}`
	const intent = (way, extra = '') =>
		`intent://${here}?opened=${way}#Intent;scheme=https;action=android.intent.action.VIEW;${extra}end`
	// A Map, so that a value from the query picks only one of these.
	const addresses = new Map([
		['1', (way) => intent(way)],
		['2', (way) => intent(way, 'package=com.android.chrome;')],
		[
			'3',
			(way) => `googlechrome://navigate?url=${encodeURIComponent(target(way))}`,
		],
		['4', (way) => target(way)],
	])
	const log = document.getElementById('log')

	// A page that was left for another app turns hidden.
	const watch = (way) => {
		let left = false
		const onChange = () => {
			if (document.visibilityState === 'hidden') left = true
		}
		document.addEventListener('visibilitychange', onChange)
		log.textContent = `${way}: 試しています…`
		setTimeout(() => {
			document.removeEventListener('visibilitychange', onChange)
			log.textContent = left
				? `${way}: このページから離れたことを検出しました。`
				: `${way}: 2 秒たってもこのページのままです。`
		}, 2000)
	}

	for (const link of document.querySelectorAll('a[data-way]')) {
		const way = `A${link.dataset.way}`
		link.href = addresses.get(link.dataset.way)(way)
		link.addEventListener('click', () => watch(way))
	}

	const params = new URLSearchParams(location.search)
	const opened = params.get('opened')
	if (opened) {
		document.getElementById('opened').textContent =
			`${opened} でこの画面が開きました。`
	}
	const auto = params.get('auto')
	const address = addresses.get(auto)
	if (address) {
		watch(`B${auto}`)
		location.href = address(`B${auto}`)
	}
	document.getElementById('ua').textContent = navigator.userAgent
})()
