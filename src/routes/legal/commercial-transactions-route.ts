import { I18N } from '@aurelia/i18n'
import { resolve } from 'aurelia'
import { SELLER_DISCLOSURE } from './seller-disclosure'

/** One row of the disclosure: what is disclosed and its value. */
export interface DisclosureRow {
	readonly key: string
	readonly label: string
	readonly value: string
}

const SELLER_ROWS = [
	'seller',
	'responsible',
	'address',
	'phone',
	'email',
] as const
const TERM_ROWS = [
	'price',
	'otherCharges',
	'payment',
	'paymentTiming',
	'delivery',
	'cancel',
	'refund',
] as const

/**
 * The 特商法 表記 of the follow plans (`/legal/commercial-transactions`,
 * OpenSpec `components/infrastructure/fan/web/global/legal-document`). Public
 * (`data: { auth: false }`). The plan terms come from the `legal.
 * commercialTransactions.*` i18n namespace; the seller's details from
 * {@link SELLER_DISCLOSURE}, the same in every language.
 */
export class CommercialTransactionsRoute {
	private readonly i18n = resolve(I18N)

	/** Read again on the i18n signal (the template's `& signal`). */
	public get rows(): DisclosureRow[] {
		const t = (key: string) =>
			this.i18n.tr(`legal.commercialTransactions.${key}`)
		const onRequest = t('disclosedOnRequest')
		const seller: Record<(typeof SELLER_ROWS)[number], string> = {
			seller: SELLER_DISCLOSURE.sellerName,
			responsible: SELLER_DISCLOSURE.personResponsible,
			address: SELLER_DISCLOSURE.address ?? onRequest,
			phone: SELLER_DISCLOSURE.phone ?? onRequest,
			email: SELLER_DISCLOSURE.email,
		}
		return [
			...SELLER_ROWS.map((key) => ({
				key,
				label: t(`rows.${key}`),
				value: seller[key],
			})),
			...TERM_ROWS.map((key) => ({
				key,
				label: t(`rows.${key}`),
				value: t(`rows.${key}Value`),
			})),
		]
	}
}
