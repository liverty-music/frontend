import type { Page } from './test'

/**
 * A stand-in for Stripe.js, so a card authorization flow runs without the
 * payment provider: `/config.json` gains a test publishable key, and the
 * Stripe.js script defines a `Stripe` whose Payment Element renders a
 * placeholder, whose card form reads as a VISA ending 4242 (`submit`,
 * `createConfirmationToken`, as the first-come checkout reads it) and whose
 * `confirmPayment` authorizes the card at once (`requires_capture`). Each Elements group's client secret is recorded on
 * `window.__stripeStub.clientSecrets`, in order. No traffic leaves the machine.
 *
 * With `authenticate`, `confirmPayment` first asks for the cardholder's 3D
 * Secure code in a window of its own, placed as Stripe.js places it (read in
 * js.stripe.com/endive on 2026-12-28): a modal dialog when the page has a
 * `dialog[open]`, otherwise a fixed element with the highest z-index. A payment
 * read by its secret always waits for that code, and `handleNextAction` asks it.
 */
export async function stubStripe(
	page: Page,
	{ authenticate = false }: { authenticate?: boolean } = {},
): Promise<void> {
	await page.route('**/config.json*', async (route) => {
		const response = await route.fetch()
		const config = (await response.json()) as Record<string, unknown>
		await route.fulfill({
			response,
			json: { ...config, stripePublishableKey: 'pk_test_e2e' },
		})
	})
	await page.route('https://js.stripe.com/**', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/javascript',
			body: `window.__stripeAuthenticate = ${authenticate};${STRIPE_JS}`,
		}),
	)
}

/** The client secrets the page created Elements groups with, in order. */
export async function stripeClientSecrets(page: Page): Promise<string[]> {
	return page.evaluate(
		() =>
			(window as unknown as { __stripeStub?: { clientSecrets: string[] } })
				.__stripeStub?.clientSecrets ?? [],
	)
}

const STRIPE_JS = `
(() => {
	const stub = { clientSecrets: [] }
	window.__stripeStub = stub
	const authenticate = () =>
		new Promise((resolve) => {
			const modal = document.querySelector('dialog[open]') !== null
			const win = document.createElement(modal ? 'dialog' : 'div')
			win.style.cssText =
				'position:fixed;inset:0;z-index:2147483647;background:#fff'
			const done = document.createElement('button')
			done.textContent = 'Submit code (stub)'
			done.onclick = () => {
				win.remove()
				resolve()
			}
			win.appendChild(done)
			document.body.prepend(win)
			if (modal) win.showModal()
		})
	function Stripe() {
		let clientSecret = ''
		return {
			elements(options) {
				clientSecret = (options && options.clientSecret) || ''
				stub.clientSecrets.push(clientSecret)
				return {
					deferred: Boolean(options && options.mode),
					async submit() {
						return {}
					},
					create() {
						let host = null
						return {
							mount(el) {
								host = el
								const card = document.createElement('p')
								card.textContent = 'Card form (stub)'
								card.dataset.testid = 'stripe-stub-card'
								el.appendChild(card)
							},
							destroy() {
								if (host) host.textContent = ''
							},
						}
					},
				}
			},
			async createConfirmationToken() {
				return {
					confirmationToken: {
						id: 'ctoken_e2e',
						payment_method_preview: {
							card: { brand: 'visa', last4: '4242' },
						},
					},
				}
			},
			async retrievePaymentIntent(secret) {
				return {
					paymentIntent: {
						id: secret.split('_secret_')[0],
						status: 'requires_action',
					},
				}
			},
			async handleNextAction({ clientSecret }) {
				await authenticate()
				return {
					paymentIntent: {
						id: clientSecret.split('_secret_')[0],
						status: 'succeeded',
					},
				}
			},
			async confirmPayment(options) {
				// As the real Stripe.js does (read in v3 on 2026-12-28).
				if (
					options.elements &&
					options.elements.deferred &&
					!(options.confirmParams && options.confirmParams.return_url)
				) {
					throw new Error(
						'confirmParams.return_url is required when using automatic payment methods',
					)
				}
				if (window.__stripeAuthenticate) await authenticate()
				const secret = (options && options.clientSecret) || clientSecret
				return {
					paymentIntent: {
						id: secret.split('_secret_')[0],
						status: window.__stripeAuthenticate
							? 'succeeded'
							: 'requires_capture',
					},
				}
			},
		}
	}
	Stripe.version = 'endive'
	window.Stripe = Stripe
})()
`
