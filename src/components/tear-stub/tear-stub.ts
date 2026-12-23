import { bindable } from 'aurelia'

import type { TearTicketFace } from '../tear-ticket/tear-ticket'

/** A torn stub the fan holds: the ticket's preset, the artist and the date. */
export class TearStub {
	@bindable public face!: TearTicketFace
}
