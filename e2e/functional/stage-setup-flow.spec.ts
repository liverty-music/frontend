import { fakeId } from '../support/fake-id'
import { seedSignedInFan } from '../support/fan-shell'
import { flowShot } from '../support/flow-shot'
import { expect, test } from '../support/test'

/**
 * The iPhone flow into the 開演準備 guide: a hype change shows the snack, its
 * 「ホーム画面に追加」 action opens the guide, and 「次へ」 walks it to 3/3.
 * Safari on iOS, outside the home screen, has no PushManager, which is what
 * turns the snack's push action into the install action, so this runs on the
 * real WebKit engine (`webkit-shell`) and is skipped elsewhere.
 */

test.describe.configure({ timeout: 90_000 })

const INSTALL = 'components/infrastructure/fan/web/global/home-screen-install'

const A = { id: fakeId('stage-artist-a'), name: 'Artist A' }

test(`@webkit @flow @spec ${INSTALL} "Push offer on iPhone"`, async ({
	page,
	browserName,
}) => {
	test.skip(browserName !== 'webkit', 'The iPhone flow needs the WebKit engine')

	await page.addInitScript(() => {
		// Safari on iOS offers no push outside the home screen.
		Reflect.deleteProperty(window, 'PushManager')
		localStorage.setItem('language', 'ja')
		localStorage.setItem('onboarding.helpSeen:my-artists', '1')
	})
	await seedSignedInFan(
		page,
		{ installOffer: true },
		{
			'FollowService/List': {
				artists: [
					{
						artist: { id: { value: A.id }, name: { value: A.name } },
						hype: 'HYPE_TYPE_NEARBY',
					},
				],
			},
		},
	)
	await page.goto('/my-artists')
	await expect(page.locator('[data-artist-rows] .artist-row')).toHaveCount(1, {
		timeout: 30_000,
	})

	await page.evaluate(() => {
		const row = document.querySelector('[data-artist-rows] .artist-row')
		const dots = [...(row?.querySelectorAll<HTMLElement>('.hype-dot') ?? [])]
		const index = dots.findIndex((d) => d.dataset.level === 'home')
		const radios = row?.querySelectorAll<HTMLInputElement>(
			'input[type="radio"]',
		)
		radios?.[index].dispatchEvent(new Event('change', { bubbles: true }))
	})
	const action = page.locator('.snack-action-btn')
	await expect(action).toHaveText('ホーム画面に追加', { timeout: 20_000 })
	await flowShot(page, 'The hype snack offers Add to home screen')

	await action.click()
	const counter = page.getByTestId('stage-setup-counter')
	await expect(counter).toHaveText('1/3')
	await flowShot(page, 'The guide, step 1')

	await page.getByTestId('stage-setup-next').click()
	await expect(counter).toHaveText('2/3')
	await flowShot(page, 'The guide, step 2')

	await page.getByTestId('stage-setup-next').click()
	await expect(counter).toHaveText('3/3')
	await expect(page.getByTestId('stage-setup-done')).toBeVisible()
	await flowShot(page, 'The guide, step 3')
})
