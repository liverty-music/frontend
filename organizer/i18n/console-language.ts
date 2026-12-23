import { I18N, I18nConfiguration, Signals } from '@aurelia/i18n'
import {
	AppTask,
	DI,
	IContainer,
	IEventAggregator,
	type IRegistry,
	resolve,
} from 'aurelia'
import i18nextBrowserLanguageDetector from 'i18next-browser-languagedetector'

import en from '../locales/en/translation.json'
import ja from '../locales/ja/translation.json'
import {
	type CivilDate,
	type ConsoleLocale,
	type EventWhen,
	formatEventDay,
	formatEventWhen,
} from './format'

/**
 * localStorage key of the language chosen on this device. The console origin
 * has its own storage, and members have no User row to hold a preference,
 * so the choice is per device.
 */
export const LANGUAGE_STORAGE_KEY = 'organizer.language'

export const CONSOLE_LANGUAGES: readonly ConsoleLocale[] = ['ja', 'en']

/**
 * Saves the language for the next visit on this device. Best-effort: when
 * storage is unavailable the switch still applies to the open page.
 */
export function saveLanguage(language: ConsoleLocale): void {
	try {
		window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
	} catch {
		// Storage disabled: the choice lasts for this page only.
	}
}

/** The current language of the console and the switch the account menu uses. */
export class ConsoleLanguage {
	private readonly i18n = resolve(I18N)

	/**
	 * The language shown, as an observed property. A getter reading i18n
	 * would be cached by Aurelia's observation (i18next is not observed), so
	 * the account menu's mark kept the first language after a switch.
	 */
	public current: ConsoleLocale = 'en'

	public constructor() {
		void this.i18n.initPromise.then(() => {
			this.current = toConsoleLocale(this.i18n.getLocale())
		})
	}

	/**
	 * A catalog text in the language being shown, for text that leaves the
	 * page: the title handed to the share sheet, a default name the member
	 * saves. Text the page shows is translated in its template, so that it
	 * follows a language switch (design D17).
	 */
	public text(key: string, params?: Record<string, unknown>): string {
		return this.i18n.tr(key, params)
	}

	/** Changes every text on the page at once and saves the choice. */
	public async set(language: ConsoleLocale): Promise<void> {
		await this.i18n.setLocale(language)
		this.current = toConsoleLocale(this.i18n.getLocale())
		saveLanguage(language)
	}
}

export const IConsoleLanguage = DI.createInterface<IConsoleLanguage>(
	'IConsoleLanguage',
	(x) => x.singleton(ConsoleLanguage),
)
export interface IConsoleLanguage extends ConsoleLanguage {}

/**
 * Maps an i18next language (`ja-JP`, `en`) to a console language: Japanese
 * for Japanese, English for anything else, matching the hosted login's
 * default language.
 */
export function toConsoleLocale(language: string | undefined): ConsoleLocale {
	return language?.toLowerCase().startsWith('ja') ? 'ja' : 'en'
}

/** Keeps `<html lang>` equal to the language shown. */
async function syncDocumentLanguage(container: IContainer): Promise<void> {
	const i18n = container.get(I18N)
	const ea = container.get(IEventAggregator)
	const apply = () => {
		document.documentElement.lang = toConsoleLocale(i18n.getLocale())
	}
	await i18n.initPromise
	apply()
	ea.subscribe(Signals.I18N_EA_CHANNEL, apply)
}

/**
 * Catalog formats for dates and times in the zone they belong to and the
 * language being shown: `{{day, eventDay}}` → `11月3日(火)`, `{{at, eventWhen}}`
 * → `11月3日(火) 18:00 日本時間`. A view-model passes the date (a
 * {@link CivilDate}) or the {@link EventWhen} itself, so a language switch
 * re-formats it with the text around it.
 */
async function addCatalogFormats(container: IContainer): Promise<void> {
	const i18n = container.get(I18N)
	await i18n.initPromise
	const formats: Record<
		string,
		(value: unknown, locale: ConsoleLocale) => string
	> = {
		eventDay: (v, l) => formatEventDay(v as CivilDate, l),
		eventWhen: (v, l) => formatEventWhen(v as EventWhen, l),
	}
	for (const [name, format] of Object.entries(formats)) {
		i18n.i18next.services.formatter?.add(name, (value, lng) =>
			value && typeof value === 'object'
				? format(value, toConsoleLocale(lng))
				: String(value ?? ''),
		)
	}
}

/** The catalog formats, for an app that configures i18n itself (stories). */
export const ConsoleCatalogFormats = AppTask.activating(
	IContainer,
	addCatalogFormats,
)

/**
 * The console's i18n: Japanese and English catalogs; the language saved on
 * this device first, then the browser's language (Japanese when it is
 * Japanese, English otherwise).
 */
export const ConsoleI18nConfiguration: IRegistry = {
	register(container: IContainer): IContainer {
		return container.register(
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					// `@aurelia/i18n` injects `lng: 'en'`, and an explicit `lng` makes
					// i18next skip the detector. `undefined` re-enables detection.
					lng: undefined,
					resources: {
						ja: { translation: ja },
						en: { translation: en },
					},
					fallbackLng: 'en',
					supportedLngs: [...CONSOLE_LANGUAGES],
					// `en-US` counts as `en`; an unsupported language falls back to en.
					nonExplicitSupportedLngs: true,
					load: 'languageOnly',
					interpolation: { escapeValue: false },
					detection: {
						order: ['localStorage', 'navigator'],
						lookupLocalStorage: LANGUAGE_STORAGE_KEY,
						// Only an explicit switch saves a language (ConsoleLanguage.set).
						caches: [],
					},
					plugins: [i18nextBrowserLanguageDetector],
				}
			}),
			AppTask.activating(IContainer, syncDocumentLanguage),
			ConsoleCatalogFormats,
		)
	},
}
