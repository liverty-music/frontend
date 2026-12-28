import { expect, test } from '../support/test'

const TOKENS = 'components/infrastructure/fan/web/global/design-tokens'

test.use({ viewport: { width: 390, height: 844 } })

// @spec components/infrastructure/fan/web/global/design-tokens "A decorative loop under reduced motion"
test(`@spec ${TOKENS} "A decorative loop under reduced motion"`, async ({
	page,
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await page.addInitScript(() => {
		localStorage.setItem('onboardingComplete', 'false')
		localStorage.setItem('guest.home', 'JP-13')
	})
	await page.goto('/discovery')
	await expect(page.locator('onboarding-progress')).toBeVisible({
		timeout: 30_000,
	})
	// The water stands still, and the progress spark does not flare.
	const water = page.locator('discovery-water canvas')
	await expect(page.locator('.onboarding-progress-spark')).toBeAttached()
	// The water's worker has drawn its picture and draws no further frame.
	await expect(water).toHaveAttribute('data-drawn', 'true')
	await expect(water).toHaveAttribute('data-running', 'false')
	// The spark's flare runs on its ::before (the dot on the ring).
	const spark = await page
		.locator('.onboarding-progress-spark')
		.evaluate((el) => getComputedStyle(el, '::before').animationName)
	expect(spark).toBe('none')
})
