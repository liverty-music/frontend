// Load the app's global style layer (reset/tokens/global/composition/utility
// via the @layer chain in main.css) so stories render with the SAME M3 tokens
// and global utilities as the real app. Without this, only component-scoped CSS
// is present and the global M3 primitives (skeleton shimmer, press state layer,
// selection-morph, state layers) plus every `--md-*` token are undefined —
// making visual baselines unrepresentative. Imported first so the cascade layer
// order is established before any story styles.
import '../src/styles/main.css'
import { I18nConfiguration } from '@aurelia/i18n'
import { definePreview } from '@aurelia/storybook'
import addonA11y from '@storybook/addon-a11y'
import { configure } from 'storybook/test'

import { BottomSheet } from '../src/components/bottom-sheet/bottom-sheet'
import { SvgIcon } from '../src/components/svg-icon/svg-icon'
import { RovingFocusCustomAttribute } from '../src/custom-attributes/roving-focus'
import en from '../src/locales/en/translation.json'
import ja from '../src/locales/ja/translation.json'
import { expectFitsScreen } from './fits-screen'
import { loadStoryFonts } from './fonts'
import { releaseFocus } from './release-focus'
import { applyStoryLanguage } from './story-language'

// How long `waitFor` and `findBy*` wait before they fail. Testing Library's
// default is 1 s, which a busy CI runner exceeds on a 400 ms motion, so a
// story that passed locally failed there. The bound only decides how long a
// real failure takes to report: a wait that succeeds returns at once. A story
// does not pass a shorter one.
configure({ asyncUtilTimeout: 10_000 })

// Project annotations for the Storybook UI and for the Vitest storybook
// projects alike: `@storybook/addon-vitest` applies this file (with the
// framework's and the addons' previews) to every story it runs, so nothing in
// a Vitest setup file may call `setProjectAnnotations` again. i18next
// initializes synchronously here (inline `resources`, no async
// backend/detector), so `t`-bound templates resolve on first render.
export default definePreview({
	addons: [addonA11y()],
	tags: ['autodocs'],
	// The pinned typefaces are there before the story renders (`./fonts.ts`).
	loaders: [loadStoryFonts],
	// A story may leave a modal dialog or an open popover behind. The next story
	// then starts under an inert page, and a viewport change on top of it once
	// closed the browser connection mid-run. The callback `beforeEach` returns
	// runs when the story is torn down (not when its play function ends, so
	// stories shown in the Storybook UI keep what they opened).
	//
	// The `storybook-ja` project runs every story with the `language` global set
	// to `ja` (`.storybook/story-language.ts`); the other projects leave it unset.
	beforeEach: ({ globals, tags }) => {
		// The story files share one origin, so a story starts from empty storage:
		// what another file's story kept (the My Artists view, say) is not there.
		// A story that needs a stored value sets it in its own `beforeEach`.
		localStorage.clear()
		sessionStorage.clear()
		const restoreLanguage = applyStoryLanguage(globals?.language, tags)
		return () => {
			restoreLanguage()
			for (const dialog of document.querySelectorAll('dialog[open]')) {
				;(dialog as HTMLDialogElement).close()
			}
			for (const popover of document.querySelectorAll(':popover-open')) {
				;(popover as HTMLElement).hidePopover()
			}
		}
	},
	// Every story, once it has run: it lets go of the focus, which must happen
	// before the accessibility check or Chromium can crash
	// (`.storybook/release-focus.ts`; this hook runs before the a11y addon's),
	// and nothing of it is cut off or past the screen's edge
	// (`.storybook/fits-screen.ts`). Only while Vitest runs it.
	afterEach: ({ parameters }) => {
		releaseFocus()
		expectFitsScreen(parameters)
	},
	parameters: {
		// Fail the run on any axe violation (design D3 / spec: "Accessibility checks
		// run on component stories").
		a11y: {
			test: 'error',
		},
		controls: {
			matchers: {
				color: /(background|color)$/i,
				date: /Date$/i,
			},
		},
		// Aurelia app configuration applied to every story's mounted mini-app:
		// globally register the shared child custom elements used inside other
		// components' slots (svg-icon, bottom-sheet) and wire i18n so `t`-bound
		// templates (e.g. page-header) resolve translations.
		aurelia: {
			register: [SvgIcon, BottomSheet, RovingFocusCustomAttribute],
			configure: (au: { register: (...items: unknown[]) => unknown }) => {
				au.register(
					I18nConfiguration.customize((options) => {
						options.initOptions = {
							lng: 'ja',
							fallbackLng: 'ja',
							resources: {
								ja: { translation: ja },
								en: { translation: en },
							},
							interpolation: { escapeValue: false },
						}
					}),
				)
			},
		},
	},
})
