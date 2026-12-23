import { createServer } from 'vite'
import { describe, expect, it } from 'vitest'

import {
	STUB_SOURCE,
	validateDescriptorStub,
} from './vite-plugin-validate-descriptor'

const SCHEMA = '@buf/liverty-music_schema.bufbuild_es'
const SPEC = 'components/infrastructure/fan/web/global/page-delivery'

describe('validateDescriptorStub', () => {
	const plugin = validateDescriptorStub() as {
		resolveId: (s: string, i?: string) => string | null
		load: (id: string) => string | null
	}
	const validate =
		'@buf/bufbuild_protovalidate.bufbuild_es/buf/validate/validate_pb.js'

	it('replaces the descriptor for the schema files only', () => {
		const id = plugin.resolveId(
			validate,
			`/node_modules/${SCHEMA}/liverty_music/entity/v1/order_pb.js`,
		)
		expect(id).not.toBeNull()
		expect(plugin.load(id as string)).toBe(STUB_SOURCE)
		// The validator imports the real one, and so does any other file.
		expect(
			plugin.resolveId(
				validate,
				'/node_modules/@bufbuild/protovalidate/dist/esm/index.js',
			),
		).toBeNull()
		expect(plugin.resolveId(validate, '/src/main.ts')).toBeNull()
		expect(plugin.load('/src/main.ts')).toBeNull()
	})

	// The schema files must still load, and the validator must still reject a
	// bad request, with the stub in place of the descriptor.
	it(`@spec ${SPEC} "The validate descriptor is not in the start-up code"`, async () => {
		const server = await createServer({
			configFile: false,
			logLevel: 'silent',
			appType: 'custom',
			server: { middlewareMode: true, hmr: false, watch: null },
			ssr: { noExternal: [/@buf\//] },
			plugins: [{ ...validateDescriptorStub(), apply: 'serve' }],
		})
		try {
			const loaded = await server.ssrLoadModule(
				'/scripts/validate-descriptor.fixture.ts',
			)
			expect(loaded.stubUsed).toBe(true)
			expect(loaded.badRequest).toBe('invalid')
			expect(loaded.goodRequest).toBe('valid')
		} finally {
			await server.close()
		}
	})
})
