import { vi } from 'vitest'

/**
 * A stand-in for the API behind `fetch`, so a spec counts the calls that leave
 * the whole transport, its interceptors included.
 */

export interface SentCall {
	/** `FollowService/List` and the like. */
	method: string
	body: Record<string, unknown>
	/** `Date.now()` when it was sent; faked under fake timers. */
	at: number
}

/** A promise holds the answer back until the spec gives it. */
export type Answer = (signal?: AbortSignal) => Response | Promise<Response>

const json = (body: unknown, status: number): Response =>
	new Response(JSON.stringify(body), {
		status,
		headers: { 'content-type': 'application/json' },
	})

export const ok =
	(body: object = {}): Answer =>
	() =>
		json(body, 200)

/** What the API answers when no database connection becomes free. */
export const unavailable: Answer = () => json({ code: 'unavailable' }, 503)

/** What the API answers a caller who made too many calls. */
export const tooMany: Answer = () => json({ code: 'resource_exhausted' }, 429)

/** Answers nothing: the request ends when the app gives it up. */
export const noAnswer: Answer = (signal) =>
	new Promise((_, reject) => {
		signal?.addEventListener('abort', () => reject(signal.reason))
	})

/**
 * Replaces `fetch`. Each method answers with its queued answers in order, then
 * with the last one again; a method with none succeeds with an empty message.
 * Undo with `vi.unstubAllGlobals()`.
 */
export function stubRpcServer(answers: Record<string, Answer[]> = {}) {
	const calls: SentCall[] = []
	vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
		const [service, name] = url.split('/').slice(-2)
		const method = `${service.split('.').at(-1)}/${name}`
		calls.push({
			method,
			body: JSON.parse(new TextDecoder().decode(init.body as Uint8Array)),
			at: Date.now(),
		})
		const queue = answers[method] ?? []
		const answer = queue.length > 1 ? queue.shift() : queue[0]
		return (answer ?? ok())(init.signal ?? undefined)
	})
	return {
		calls,
		to: (method: string): SentCall[] =>
			calls.filter((call) => call.method === method),
	}
}
