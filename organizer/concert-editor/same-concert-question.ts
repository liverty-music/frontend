import { bindable, BindingMode, ILogger, resolve, watch } from 'aurelia'

import { timeKey } from '../../shared/lib/zoned-time/zoned-time'
import { IConcertClient } from '../services/concert-client'
import { parseIsoDate } from './concert-form'

/** A discovered concert as the question shows it. */
export interface FoundConcert {
	readonly eventId: string
	readonly title: string
	readonly performers: string
	/** `HH:mm`; '' when the concert has no start time. */
	readonly startTime: string
	/** `HH:mm`; '' when the concert has no open time. */
	readonly openTime: string
}

/**
 * この公演ですか？ — asks whether a date being prepared is a concert fans
 * already see at the picked place on that date. It reads them when the place or
 * the date changes, while `active`, and writes the member's answer to
 * `answer`: the discovered Event's id, or '' for none.
 *
 * It tells its row with `concerts-found` (there is a question to ask) and
 * `concert-confirmed` (detail: the {@link FoundConcert} the member chose).
 */
export class SameConcertQuestion {
	private static instances = 0

	@bindable public placeId: string | undefined = ''
	/** ISO `YYYY-MM-DD`. */
	@bindable public date = ''
	/** Whether this date may be asked about now. */
	@bindable public active = true
	/** The date's own start time, `HH:mm` or ''. */
	@bindable public startTime = ''
	/** True for a published date, which fans already see. */
	@bindable public published = false
	/** True once a save was attempted. */
	@bindable public submitted = false
	@bindable({ mode: BindingMode.twoWay }) public answer = ''

	public concerts: FoundConcert[] = []
	public failed = false
	/** The member said it is another concert. */
	public separate = false
	public readonly name = `same-concert-${++SameConcertQuestion.instances}`
	/** The model of the 別の公演です radio; no Event has this id. */
	public readonly SEPARATE = 'separate'
	public group!: HTMLFieldSetElement

	private readonly client = resolve(IConcertClient)
	private readonly logger = resolve(ILogger).scopeTo('SameConcertQuestion')
	private readonly host = resolve(Element) as HTMLElement
	private abort = new AbortController()
	private reading: Promise<void> = Promise.resolve()

	public get choice(): string {
		if (this.answer) return this.answer
		return this.separate && this.separatePossible ? this.SEPARATE : ''
	}

	public get key(): string {
		return this.active && this.placeId && parseIsoDate(this.date)
			? `${this.placeId} ${this.date}`
			: ''
	}

	/**
	 * Another concert beside these needs a start time of its own: one that each
	 * of them has too, and that differs from all of theirs.
	 */
	public get separatePossible(): boolean {
		return (
			this.startTime !== '' &&
			this.concerts.every(
				(c) => c.startTime !== '' && c.startTime !== this.startTime,
			)
		)
	}

	/** True while the date cannot be saved until the member answers. */
	public get blocking(): boolean {
		return (
			this.concerts.length > 0 && this.answer === '' && !this.separatePossible
		)
	}

	public attached(): void {
		this.refresh()
	}

	public detaching(): void {
		this.abort.abort()
	}

	@watch((q: SameConcertQuestion) => q.key)
	public keyChanged(): void {
		this.withdraw()
		this.separate = false
		this.answer = ''
		this.refresh()
	}

	/** Resolves once the read in flight is shown. */
	public settled(): Promise<void> {
		return this.reading
	}

	/**
	 * Reads the concerts again; true when one that was not shown before is
	 * there, or the member still has to answer.
	 */
	public async reload(): Promise<boolean> {
		const shown = new Set(this.concerts.map((c) => c.eventId))
		// What was entered stays, so this read is not announced.
		await this.refresh(false)
		return this.blocking || this.concerts.some((c) => !shown.has(c.eventId))
	}

	public refresh(announce = true): Promise<void> {
		this.abort.abort()
		this.abort = new AbortController()
		this.reading = this.read(this.key, announce, this.abort.signal)
		return this.reading
	}

	private async read(
		key: string,
		announce: boolean,
		signal: AbortSignal,
	): Promise<void> {
		this.failed = false
		const date = parseIsoDate(this.date)
		if (!key || !this.placeId || !date) {
			this.concerts = []
			return
		}
		try {
			const found = await this.client.listByPlace(this.placeId, date, signal)
			if (signal.aborted) return
			this.concerts = found.map(({ event, series, artists }) => ({
				eventId: event.id?.value ?? '',
				title: series?.title?.value ?? '',
				performers: artists.map((a) => a.name?.value ?? '').join(', '),
				startTime: wallTime(event.startTime?.value),
				openTime: wallTime(event.openTime?.value),
			}))
			if (!this.concerts.some((c) => c.eventId === this.answer)) {
				if (this.answer) this.withdraw()
				this.answer = ''
			}
			if (announce && this.concerts.length > 0) {
				this.host.dispatchEvent(new CustomEvent('concerts-found'))
			}
		} catch (err) {
			if (signal.aborted) return
			this.logger.warn('Reading the concerts at the venue failed', err)
			this.concerts = []
			this.failed = true
		}
	}

	public choose(concert: FoundConcert): void {
		this.separate = false
		this.answer = concert.eventId
		this.host.dispatchEvent(
			new CustomEvent('concert-confirmed', { detail: concert }),
		)
	}

	public chooseSeparate(): void {
		this.separate = true
		this.answer = ''
		this.withdraw()
	}

	/** A concert's times filled into the date no longer hold for it. */
	private withdraw(): void {
		this.host.dispatchEvent(new CustomEvent('concert-withdrawn'))
	}

	public focus(): void {
		this.group?.querySelector<HTMLInputElement>('input:enabled')?.focus()
	}
}

function wallTime(t: { hours: number; minutes: number } | undefined): string {
	return t ? timeKey({ hour: t.hours, minute: t.minutes }) : ''
}
