import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { Plugin } from 'vite'

/**
 * `virtual:oss-licenses`: the open-source licence list of the Licenses and
 * Credits page, generated from the *production* dependency tree
 * (`npm ls --omit=dev`) whenever the code that imports it
 * is built or served. Nothing is committed: the list is read from the installed packages each
 * time, so it cannot fall behind a dependency update (Renovate's hosted app
 * cannot run a generator after it bumps a package). Running over the prod tree
 * (not all of node_modules) keeps the list aligned with what is actually
 * distributed in the bundle.
 *
 * Output is deterministic (sorted by package name and version).
 */

const MODULE_ID = 'virtual:oss-licenses'
const RESOLVED_ID = `\0${MODULE_ID}`

const frontendRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))

/** One bundled third-party package and its attribution metadata. */
interface LicenseEntry {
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

// Cap embedded license text so a pathological LICENSE file cannot bloat the
// bundle; the full text is always linkable via the package repository.
const MAX_LICENSE_TEXT = 20_000

function listProductionPackageDirs(): string[] {
	let stdout: string
	try {
		stdout = execFileSync('npm', ['ls', '--omit=dev', '--all', '--parseable'], {
			cwd: frontendRoot,
			encoding: 'utf8',
			maxBuffer: 64 * 1024 * 1024,
		})
	} catch (err) {
		// `npm ls` exits non-zero on peer-dependency warnings but still prints
		// the tree to stdout; recover it rather than aborting the build.
		const e = err as { stdout?: string }
		stdout = e.stdout ?? ''
		if (!stdout) throw err
	}

	const dirs = stdout
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line.length > 0)
		// The first line is the project root itself — exclude it.
		.filter((dir) => dir !== frontendRoot)

	return [...new Set(dirs)]
}

function normalizeLicense(pkg: Record<string, unknown>): string {
	const { license, licenses } = pkg
	if (typeof license === 'string') return license
	if (license && typeof license === 'object') {
		const type = (license as { type?: string }).type
		if (type) return type
	}
	if (Array.isArray(licenses)) {
		const types = licenses
			.map((l) => (l as { type?: string }).type)
			.filter((t): t is string => typeof t === 'string')
		if (types.length > 0) return types.join(', ')
	}
	return 'UNKNOWN'
}

function normalizePublisher(pkg: Record<string, unknown>): string | null {
	const { author } = pkg
	if (typeof author === 'string') return author
	if (author && typeof author === 'object') {
		const name = (author as { name?: string }).name
		if (name) return name
	}
	return null
}

function normalizeRepository(pkg: Record<string, unknown>): string | null {
	const { repository } = pkg
	if (typeof repository === 'string') return repository
	if (repository && typeof repository === 'object') {
		const url = (repository as { url?: string }).url
		if (url) return url.replace(/^git\+/, '').replace(/\.git$/, '')
	}
	return null
}

function readLicenseText(pkgDir: string): string | null {
	let names: string[]
	try {
		names = readdirSync(pkgDir)
	} catch {
		return null
	}
	const match = names.find((n) => /^(licen[sc]e|copying)/i.test(n))
	if (!match) return null
	try {
		const text = readFileSync(join(pkgDir, match), 'utf8').trim()
		return text.length > MAX_LICENSE_TEXT
			? `${text.slice(0, MAX_LICENSE_TEXT)}\n…(truncated)`
			: text
	} catch {
		return null
	}
}

function buildEntry(pkgDir: string): LicenseEntry | null {
	const manifestPath = join(pkgDir, 'package.json')
	if (!existsSync(manifestPath)) return null
	let pkg: Record<string, unknown>
	try {
		pkg = JSON.parse(readFileSync(manifestPath, 'utf8'))
	} catch {
		return null
	}
	const name = pkg.name as string | undefined
	const version = pkg.version as string | undefined
	if (!name || !version) return null

	return {
		name,
		version,
		license: normalizeLicense(pkg),
		publisher: normalizePublisher(pkg),
		repository: normalizeRepository(pkg),
		licenseText: readLicenseText(pkgDir),
	}
}

/** Every bundled third-party package, sorted by name and version. */
function productionPackages(): LicenseEntry[] {
	const byName = new Map<string, LicenseEntry>()
	for (const dir of listProductionPackageDirs()) {
		const entry = buildEntry(dir)
		if (entry) byName.set(`${entry.name}@${entry.version}`, entry)
	}
	return [...byName.values()].sort((a, b) =>
		a.name === b.name
			? a.version.localeCompare(b.version)
			: a.name.localeCompare(b.name),
	)
}

export function ossLicenses(): Plugin {
	return {
		name: 'oss-licenses',
		resolveId: (id) => (id === MODULE_ID ? RESOLVED_ID : undefined),
		load(id) {
			if (id !== RESOLVED_ID) return undefined
			return `export const OSS_LICENSE_PACKAGES = ${JSON.stringify(productionPackages())}`
		},
	}
}
