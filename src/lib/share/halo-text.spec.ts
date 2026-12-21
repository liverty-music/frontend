import { describe, expect, it } from 'vitest'
import { drawHaloText } from './halo-text'

interface Pass {
	text: string
	shadowColor: string
	shadowBlur: number
	fillStyle: string
}

function recorder() {
	const passes: Pass[] = []
	const state = {
		shadowColor: '',
		shadowBlur: 0,
		shadowOffsetX: 1,
		shadowOffsetY: 1,
		fillStyle: '',
	}
	const ctx = {
		...state,
		save() {},
		restore() {},
		fillText(text: string) {
			passes.push({
				text,
				shadowColor: this.shadowColor,
				shadowBlur: this.shadowBlur,
				fillStyle: this.fillStyle,
			})
		},
	}
	return { ctx: ctx as unknown as CanvasRenderingContext2D, passes }
}

describe('drawHaloText', () => {
	// @spec components/infrastructure/fan/web/global/design-tokens "Images use the same colours"
	it('draws two tight passes, one soft pass, then the plain white fill', () => {
		const { ctx, passes } = recorder()
		drawHaloText(ctx, 'Ado', 10, 20, 20, 210)

		expect(passes).toHaveLength(4)
		expect(passes.map((p) => p.shadowBlur)).toEqual([3.2, 3.2, 16, 0])
		expect(passes[0].shadowColor).toBe('oklch(15% 0.04 210)')
		expect(passes[1].shadowColor).toBe('oklch(15% 0.04 210)')
		expect(passes[2].shadowColor).toBe('oklch(15% 0.04 210 / 60%)')
		expect(passes[3].shadowColor).toBe('transparent')
		for (const pass of passes) {
			expect(pass.fillStyle).toBe('white')
			expect(pass.text).toBe('Ado')
		}
	})
})
