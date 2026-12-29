import { DI } from 'aurelia'

import { pageClock, type TimerClock } from './display-timer'

/**
 * The clock a shown snack's display time runs on: the page's, unless a story
 * registers its own, so a story can move the time itself instead of waiting
 * for it on a runner of unknown speed.
 *
 * It has a module of its own, which no template imports. An interface with a
 * default carries a `register` method, so a `<import>` of a module that
 * exports it registers the default in the importing element's container, where
 * it would hide the story's clock.
 */
export const ISnackClock = DI.createInterface<TimerClock>('ISnackClock', (x) =>
	x.instance(pageClock),
)
