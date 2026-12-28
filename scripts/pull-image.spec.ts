import { describe, expect, it } from 'vitest'

import { pullImage } from './pull-image.lib'

/** A `docker` that holds no image and fails its first `failures` pulls. */
function fakeDocker(failures: number) {
	const pulls: string[] = []
	const docker = ([command, image]: string[]) => {
		if (command === 'image') throw new Error('no such image')
		pulls.push(image)
		if (pulls.length <= failures) throw new Error(`pull ${pulls.length}`)
	}
	return { docker, pulls }
}

const waitsMs = [1, 1]

describe('pullImage', () => {
	it('pulls again after a failed pull', async () => {
		const { docker, pulls } = fakeDocker(1)

		await pullImage('caddy:2', { docker, waitsMs })

		expect(pulls).toEqual(['caddy:2', 'caddy:2'])
	})

	it('fails with the last error after the third pull', async () => {
		const { docker, pulls } = fakeDocker(Infinity)

		await expect(pullImage('caddy:2', { docker, waitsMs })).rejects.toThrow(
			'pull 3',
		)
		expect(pulls).toHaveLength(3)
	})

	it('does not pull an image the machine holds', async () => {
		const commands: string[] = []

		await pullImage('caddy:2', {
			docker: ([command]) => void commands.push(command),
		})

		expect(commands).toEqual(['image'])
	})
})
