import {
	OSS_LICENSE_PACKAGES,
	type OssLicensePackage,
} from 'virtual:oss-licenses'

/**
 * Licenses and Credits page: the open-source licence list and the image credit. Public route (`data: { auth: false }`). The package list
 * is NOT hand-authored: it is the `virtual:oss-licenses` module, which
 * `scripts/vite-plugin-oss-licenses.ts` generates from the production
 * dependency tree whenever Vite builds or serves the app. The page therefore
 * reflects exactly what is distributed in the bundle and follows every change
 * of the dependency set — no manual upkeep, and it doubles as a license audit.
 * The surrounding labels are localized via i18n; the package data is
 * locale-independent.
 */
export class LicensesRoute {
	public readonly packages: readonly OssLicensePackage[] = OSS_LICENSE_PACKAGES
}
