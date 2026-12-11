// Temporary: finds which way of leaving an in-app browser works on a real
// phone, and whether the page can tell that it did not.
;(() => {
	const here = `${location.host}${location.pathname}`
	const target = (way) => `https://${here}?opened=${way}`
	const intent = (way, extra = '') =>
		`intent://${here}?opened=${way}#Intent;scheme=https;action=android.intent.action.VIEW;${extra}end`
	// A switch, so that nothing read from the query is ever called.
	const addressOf = (way, label) => {
		switch (way) {
			case '1':
				return intent(label)
			case '2':
				return intent(label, 'package=com.android.chrome;')
			case '3':
				return `googlechrome://navigate?url=${encodeURIComponent(target(label))}`
			case '4':
				return target(label)
			default:
				return null
		}
	}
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
		link.href = addressOf(link.dataset.way, way)
		link.addEventListener('click', () => watch(way))
	}

	const params = new URLSearchParams(location.search)
	const opened = params.get('opened')
	if (opened) {
		document.getElementById('opened').textContent =
			`${opened} でこの画面が開きました。`
	}
	const auto = params.get('auto')
	const address = addressOf(auto, `B${auto}`)
	if (address) {
		watch(`B${auto}`)
		location.href = address
	}
	document.getElementById('ua').textContent = navigator.userAgent
})()
