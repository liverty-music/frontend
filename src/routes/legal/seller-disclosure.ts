import { SUPPORT_EMAIL_ADDRESS } from '../../constants/support'

/**
 * What the 特商法 表記 (`/legal/commercial-transactions`) prints about the
 * seller.
 *
 * The seller is an individual. The name, address and phone number are not
 * here: the page says they are disclosed without delay on request, which the
 * Consumer Affairs Agency allows when they are really given on request
 * (https://www.no-trouble.caa.go.jp/qa/advertising.html, Q15 and Q17). A
 * trade name does not stand in for the seller's name (Q16), so it has a row of
 * its own. Only a company has to name a person responsible for operations, so
 * there is no such row.
 */
export const SELLER_DISCLOSURE = {
	/** 屋号. */
	tradeName: 'pannpers.dev',
	/** Where a fan writes, also to ask for the details above. */
	email: SUPPORT_EMAIL_ADDRESS,
} as const
