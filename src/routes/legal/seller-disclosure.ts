/**
 * The seller's details the 特商法 表記 (`/legal/commercial-transactions`)
 * shows. They are the owner's to give (OpenSpec change
 * `cap-follows-with-fan-plans`, task 9.5) and are not known yet; every field
 * below is a placeholder until then.
 *
 * `null` for the address or the phone number shows 「請求があった場合、遅滞なく
 * 開示します」, which the Act allows for those two only (特定商取引法 第11条 and
 * its 施行規則, where the advertisement says they are disclosed on request).
 */
export interface SellerDisclosure {
	/** 販売業者: the legal name of the seller. */
	readonly sellerName: string
	/** 運営統括責任者: the person responsible for operations. */
	readonly personResponsible: string
	/** 所在地, or null to disclose on request. */
	readonly address: string | null
	/** 電話番号, or null to disclose on request. */
	readonly phone: string | null
	/** The contact email address. */
	readonly email: string
}

export const SELLER_DISCLOSURE: SellerDisclosure = {
	// TODO(9.5): the seller's legal name, from the owner. `pannpers.dev` is the
	// operator name the Terms of Service and the Privacy Policy use today.
	sellerName: 'pannpers.dev',
	// TODO(9.5): the person responsible for operations, from the owner.
	personResponsible: '',
	// TODO(9.5): the owner decides whether to state the address or disclose it
	// on request.
	address: null,
	// TODO(9.5): the owner decides whether to state the phone number or
	// disclose it on request.
	phone: null,
	// TODO(9.5): confirm with the owner; the contact address the Terms of
	// Service and the Privacy Policy give today.
	email: 'pannpers@pannpers.dev',
}
