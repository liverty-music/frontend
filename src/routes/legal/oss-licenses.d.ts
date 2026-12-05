/** Generated at build time by `scripts/vite-plugin-oss-licenses.ts`. */
declare module 'virtual:oss-licenses' {
	/** One bundled third-party package and its attribution metadata. */
	export interface OssLicensePackage {
		readonly name: string
		readonly version: string
		/** SPDX license identifier, or `UNKNOWN` if the package declared none. */
		readonly license: string
		/** Copyright owner / author, when declared. */
		readonly publisher: string | null
		readonly repository: string | null
		/** Verbatim LICENSE-file text for attribution, when present in the package. */
		readonly licenseText: string | null
	}

	/** Every package of the production dependency tree, sorted by name and version. */
	export const OSS_LICENSE_PACKAGES: readonly OssLicensePackage[]
}
