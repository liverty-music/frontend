import type { Plugin } from 'vite'

/**
 * Keeps the descriptor of `buf/validate/validate.proto` out of the start-up
 * JavaScript.
 *
 * Every generated file of the schema package imports that descriptor (about
 * 15 kB with brotli) only to list it among its dependencies:
 *
 *   fileDesc("...", [file_buf_validate_validate, ...])
 *
 * The messages never refer to its types, which are rule options read by the
 * validator. The validator (`@bufbuild/protovalidate`) is loaded on the first
 * RPC and brings the real descriptor with it, so the first screen has no use
 * for it.
 *
 * In a production build this plugin hands the schema files a descriptor with
 * the file's name and no content instead. `fileDesc` and the file registry
 * read only its name and its dependencies, so a descriptor of that shape
 * satisfies them; the validator reads rules from the options of the
 * descriptors it is given, with its own copy of the real one.
 *
 * If a protobuf-es release reads more of a dependency, the schema files fail
 * when they are loaded (not silently), and `vite-plugin-validate-descriptor.spec.ts`
 * fails first. Remove this plugin when the generated code stops importing the
 * descriptor.
 */

const SOURCE = /buf\/validate\/validate_pb\.js$/
const IMPORTER = /liverty-music_schema/
const RESOLVED_ID = '\0validate-descriptor-stub'

/** What `fileDesc` and the file registry read of a dependency. */
export const STUB_SOURCE = `export const file_buf_validate_validate = {
	kind: 'file',
	name: 'buf/validate/validate',
	proto: { name: 'buf/validate/validate.proto', dependency: [] },
	dependencies: [],
	enums: [],
	messages: [],
	extensions: [],
	services: [],
}
`

export function validateDescriptorStub(): Plugin {
	return {
		name: 'validate-descriptor-stub',
		apply: 'build',
		enforce: 'pre',
		resolveId(source, importer) {
			if (importer && IMPORTER.test(importer) && SOURCE.test(source)) {
				return RESOLVED_ID
			}
			return null
		},
		load(id) {
			return id === RESOLVED_ID ? STUB_SOURCE : null
		},
	}
}
