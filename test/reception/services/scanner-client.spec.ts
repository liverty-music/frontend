import {
	AdmitRequestSchema,
	OpenRequestSchema,
	ScannerService,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/rpc/scanner/v1/scanner_service_pb.js'
import { toBinary } from '@bufbuild/protobuf'
import { Code, ConnectError, createRouterTransport } from '@connectrpc/connect'
import { DI, ILogger, Registration } from 'aurelia'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	IReceptionConfig,
	type ReceptionConfig,
} from '../../../reception/config/reception-config'
import {
	base64urlNoPad,
	buildScannerSignatureInput,
	SCANNER_SIGN_ALGORITHM,
} from '../../../reception/scanner-route/call-signature'
import {
	IndexedDbScannerKeyStore,
	IScannerKeyStore,
} from '../../../reception/services/scanner-key-store'
import { createMockLogger } from '../../helpers/mock-logger'

vi.mock('../../../reception/services/scanner-transport', () => ({
	createScannerTransport: vi.fn(),
}))

const { createScannerTransport } =
	await import('../../../reception/services/scanner-transport')
const { ScannerClient } =
	await import('../../../reception/services/scanner-client')

const TOKEN = 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG'
const EC = { name: 'ECDSA', namedCurve: 'P-256' } as const

function contains(haystack: Uint8Array, needle: Uint8Array): boolean {
	outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
		for (let j = 0; j < needle.length; j++) {
			if (haystack[i + j] !== needle[j]) continue outer
		}
		return true
	}
	return false
}

function base64urlToBytes(s: string): Uint8Array {
	const b64 = s.replace(/-/g, '+').replace(/_/g, '/')
	return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

interface Sent {
	procedure: string
	body: Uint8Array
	linkToken: string
	signTime: bigint
	signature: Uint8Array
	content: string
	publicKey?: Uint8Array
}

describe('ScannerClient', () => {
	let sent: Sent[]

	beforeEach(() => {
		sent = []
		vi.mocked(createScannerTransport).mockReturnValue(
			createRouterTransport(({ service }) => {
				service(ScannerService, {
					open: (req) => {
						const publicKey = req.publicKey?.value ?? new Uint8Array()
						sent.push({
							procedure: '/liverty_music.rpc.scanner.v1.ScannerService/Open',
							body: toBinary(OpenRequestSchema, req),
							linkToken: req.linkToken?.value ?? '',
							signTime: req.signTime?.seconds ?? 0n,
							signature: req.signature?.value ?? new Uint8Array(),
							content: base64urlNoPad(publicKey),
							publicKey,
						})
						return { scanner: { number: { value: 1 } } }
					},
					admit: (req) => {
						sent.push({
							procedure: '/liverty_music.rpc.scanner.v1.ScannerService/Admit',
							body: toBinary(AdmitRequestSchema, req),
							linkToken: req.linkToken?.value ?? '',
							signTime: req.signTime?.seconds ?? 0n,
							signature: req.signature?.value ?? new Uint8Array(),
							content: req.scannedText?.value ?? '',
						})
						return { admittedTicketCount: 1 }
					},
				})
			}),
		)
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	function build(store: IndexedDbScannerKeyStore) {
		const config: ReceptionConfig = {
			environment: 'prod',
			apiBaseUrl: 'https://api.reception.example',
			logLevel: 'info',
		}
		const container = DI.createContainer()
		container.register(
			Registration.instance(ILogger, createMockLogger()),
			Registration.instance(IReceptionConfig, config),
			Registration.instance(IScannerKeyStore, store),
		)
		container.register(Registration.singleton(ScannerClient, ScannerClient))
		return container.get(ScannerClient)
	}

	it('creates a non-extractable key and never sends private key material', async () => {
		// A key pair whose private scalar the test knows: made extractable here,
		// then re-imported non-extractable exactly as the device holds it.
		const known = await crypto.subtle.generateKey(EC, true, ['sign', 'verify'])
		const jwk = await crypto.subtle.exportKey('jwk', known.privateKey)
		const privateScalar = base64urlToBytes(jwk.d ?? '')
		expect(privateScalar).toHaveLength(32)
		const devicePrivate = await crypto.subtle.importKey('jwk', jwk, EC, false, [
			'sign',
		])
		const generateKey = vi
			.spyOn(crypto.subtle, 'generateKey')
			.mockResolvedValue({
				privateKey: devicePrivate,
				publicKey: known.publicKey,
			})
		const exportKey = vi.spyOn(crypto.subtle, 'exportKey')

		const store = new IndexedDbScannerKeyStore(new IDBFactory())
		const client = build(store)
		await client.open(TOKEN)
		await client.admit(TOKEN, 'SCANNED-1')
		await client.admit(TOKEN, 'SCANNED-2')

		// Created once, non-extractable, as an ECDSA P-256 signing key.
		expect(generateKey).toHaveBeenCalledTimes(1)
		expect(generateKey).toHaveBeenCalledWith(
			EC,
			false,
			expect.arrayContaining(['sign']),
		)
		// Only the public key is ever exported, and only raw.
		for (const [format, key] of exportKey.mock.calls) {
			expect(format).toBe('raw')
			expect((key as CryptoKey).type).toBe('public')
		}
		// No request carries the private scalar.
		expect(sent).toHaveLength(3)
		for (const s of sent) expect(contains(s.body, privateScalar)).toBe(false)
		// The stored private key is still non-extractable.
		const stored = await store.get(TOKEN)
		expect(stored?.privateKey.extractable).toBe(false)
	})

	it('binds the 65-byte public key and signs every call over the documented input', async () => {
		const client = build(new IndexedDbScannerKeyStore(new IDBFactory()))
		await client.open(TOKEN)
		await client.admit(TOKEN, 'SCANNED')

		const publicKey = sent[0].publicKey ?? new Uint8Array()
		expect(publicKey).toHaveLength(65)
		expect(publicKey[0]).toBe(0x04)
		const verifyKey = await crypto.subtle.importKey(
			'raw',
			publicKey as BufferSource,
			EC,
			false,
			['verify'],
		)
		for (const s of sent) {
			expect(s.linkToken).toBe(TOKEN)
			expect(s.signature).toHaveLength(64) // P1363 r || s, not DER
			const now = BigInt(Math.floor(Date.now() / 1000))
			expect(now - s.signTime).toBeLessThanOrEqual(2n)
			const data = buildScannerSignatureInput({
				procedure: s.procedure,
				linkToken: s.linkToken,
				signTime: Number(s.signTime),
				content: s.content,
			})
			expect(
				await crypto.subtle.verify(
					SCANNER_SIGN_ALGORITHM,
					verifyKey,
					s.signature as BufferSource,
					data as BufferSource,
				),
			).toBe(true)
		}
	})

	it('keeps one key per link across page loads', async () => {
		const factory = new IDBFactory()
		await build(new IndexedDbScannerKeyStore(factory)).open(TOKEN)
		await build(new IndexedDbScannerKeyStore(factory)).open(TOKEN)
		await build(new IndexedDbScannerKeyStore(factory)).open(`${TOKEN}x`)
		expect(sent[1].publicKey).toEqual(sent[0].publicKey)
		expect(sent[2].publicKey).not.toEqual(sent[0].publicKey)
	})

	it('does not overwrite a stored key it could not read', async () => {
		const store = new IndexedDbScannerKeyStore(new IDBFactory())
		vi.spyOn(store, 'get').mockRejectedValue(new Error('IDB broken'))
		const put = vi.spyOn(store, 'put')
		await build(store).open(TOKEN)
		expect(put).not.toHaveBeenCalled()
		expect(sent).toHaveLength(1)
	})

	it('opens a bound Scanner as in use on another device when its key database is missing', async () => {
		// The key database is named `scanner` (OpenSpec `referral-attribution`,
		// design D9). A device that held its key under an earlier name finds this
		// database empty, makes a new key, and the Scanner bound to the old key
		// refuses it; the reception page shows that as in use on another device.
		let bound: Uint8Array | null = null
		vi.mocked(createScannerTransport).mockReturnValue(
			createRouterTransport(({ service }) => {
				service(ScannerService, {
					open: (req) => {
						const key = req.publicKey?.value ?? new Uint8Array()
						if (bound === null) bound = key
						else if (base64urlNoPad(bound) !== base64urlNoPad(key)) {
							throw new ConnectError('bound', Code.FailedPrecondition)
						}
						return { scanner: { number: { value: 1 } } }
					},
					admit: () => ({ admittedTicketCount: 1 }),
				})
			}),
		)
		const before = new IDBFactory()
		await build(new IndexedDbScannerKeyStore(before)).open(TOKEN)
		expect((await before.databases()).map((d) => d.name)).toEqual(['scanner'])

		const renamed = new IDBFactory()
		const err = await build(new IndexedDbScannerKeyStore(renamed))
			.open(TOKEN)
			.then(
				() => null,
				(e: unknown) => e,
			)

		expect(err).toBeInstanceOf(ConnectError)
		expect((err as ConnectError).code).toBe(Code.FailedPrecondition)
	})
})
