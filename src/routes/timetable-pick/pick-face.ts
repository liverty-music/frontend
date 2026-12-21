/** What a ticket prints for a concert offered or marked on this screen. */
import { artistHue } from '../../adapter/view/artist-colors'
import type { TearTicketFace } from '../../components/tear-ticket/tear-ticket'
import type { TicketPreset } from '../tickets/virtual-ticket/ticket-presets'
import type { PickCandidate } from '../timetable/share/live-lineup'
import classic from './art/classic.jpg'
import standard from './art/default.jpg'
import electronic from './art/electronic.jpg'
import jazz from './art/jazz.jpg'
import pop from './art/pop.jpg'
import rock from './art/rock.jpg'

/** The virtual ticket's design presets, with the art each is drawn with. */
const ART: Record<TicketPreset, string> = {
	default: standard,
	rock,
	pop,
	jazz,
	classic,
	electronic,
}
const PRESETS = Object.keys(ART) as TicketPreset[]

export interface PickFace extends TearTicketFace {
	concertId: string
}

export function pickFace(
	{ concert, artist }: PickCandidate,
	language: string,
): PickFace {
	// A concert keeps one preset, whenever it is shown.
	let hash = 0
	for (const char of concert.id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
	const preset = PRESETS[hash % PRESETS.length]
	return {
		concertId: concert.id,
		artist,
		title: concert.title,
		venue: concert.venueName,
		year: concert.date.getFullYear(),
		month: concert.date.getMonth() + 1,
		day: concert.date.getDate(),
		weekday: new Intl.DateTimeFormat(language, { weekday: 'short' }).format(
			concert.date,
		),
		hue: artistHue(artist),
		preset,
		artUrl: ART[preset],
	}
}
