import type { ArtistRpcClient } from './client/artist-client'
import type { CatalogArtistRpcClient } from './client/catalog-artist-client'
import type { CheckoutRpcClient } from './client/checkout-client'
import type { ConcertRpcClient } from './client/concert-client'
import type { EmailVerificationRpcClient } from './client/email-verification-client'
import type { FollowRpcClient } from './client/follow-client'
import type { FollowPlanRpcClient } from './client/follow-plan-client'
import type { IdentityVerificationRpcClient } from './client/identity-verification-client'
import type { LotteryEntryRpcClient } from './client/lottery-entry-client'
import type { NotificationRpcClient } from './client/notification-client'
import type { OrderRpcClient } from './client/order-client'
import type { PasskeyRpcClient } from './client/passkey-client'
import type { PushSubscriptionRpcClient } from './client/push-subscription-client'
import type { ResaleEntryRpcClient } from './client/resale-entry-client'
import type { ResaleListingRpcClient } from './client/resale-listing-client'
import type { TicketRpcClient } from './client/ticket-client'
import type { TicketJourneyRpcClient } from './client/ticket-journey-client'
import type { TicketSaleRpcClient } from './client/ticket-sale-client'
import type { UserRpcClient } from './client/user-client'
import type { WalletPublicKeyRpcClient } from './client/wallet-public-key-client'
import { lazyRpcClient } from './lazy-rpc-client'

/**
 * The clients of the backend's services, one per service. Resolve them from
 * here: a client's own module holds the service's generated code, which takes a
 * slow phone long to run, so it is loaded at the client's first call and never
 * imported by a screen or a service (only its types are).
 */

export interface IArtistRpcClient extends ArtistRpcClient {}
export const IArtistRpcClient = lazyRpcClient<IArtistRpcClient>(
	'IArtistRpcClient',
	() => import('./client/artist-client').then((m) => m.ArtistRpcClient),
)

export interface ICatalogArtistRpcClient extends CatalogArtistRpcClient {}
export const ICatalogArtistRpcClient = lazyRpcClient<ICatalogArtistRpcClient>(
	'ICatalogArtistRpcClient',
	() =>
		import('./client/catalog-artist-client').then(
			(m) => m.CatalogArtistRpcClient,
		),
)

export interface ICheckoutRpcClient extends CheckoutRpcClient {}
export const ICheckoutRpcClient = lazyRpcClient<ICheckoutRpcClient>(
	'ICheckoutRpcClient',
	() => import('./client/checkout-client').then((m) => m.CheckoutRpcClient),
)

export interface IConcertRpcClient extends ConcertRpcClient {}
export const IConcertRpcClient = lazyRpcClient<IConcertRpcClient>(
	'IConcertRpcClient',
	() => import('./client/concert-client').then((m) => m.ConcertRpcClient),
)

export interface IEmailVerificationRpcClient extends EmailVerificationRpcClient {}
export const IEmailVerificationRpcClient =
	lazyRpcClient<IEmailVerificationRpcClient>(
		'IEmailVerificationRpcClient',
		() =>
			import('./client/email-verification-client').then(
				(m) => m.EmailVerificationRpcClient,
			),
	)

export interface IFollowRpcClient extends FollowRpcClient {}
export const IFollowRpcClient = lazyRpcClient<IFollowRpcClient>(
	'IFollowRpcClient',
	() => import('./client/follow-client').then((m) => m.FollowRpcClient),
)

export interface IFollowPlanRpcClient extends FollowPlanRpcClient {}
export const IFollowPlanRpcClient = lazyRpcClient<IFollowPlanRpcClient>(
	'IFollowPlanRpcClient',
	() =>
		import('./client/follow-plan-client').then((m) => m.FollowPlanRpcClient),
)

export interface IIdentityVerificationRpcClient extends IdentityVerificationRpcClient {}
export const IIdentityVerificationRpcClient =
	lazyRpcClient<IIdentityVerificationRpcClient>(
		'IIdentityVerificationRpcClient',
		() =>
			import('./client/identity-verification-client').then(
				(m) => m.IdentityVerificationRpcClient,
			),
	)

export interface ILotteryEntryRpcClient extends LotteryEntryRpcClient {}
export const ILotteryEntryRpcClient = lazyRpcClient<ILotteryEntryRpcClient>(
	'ILotteryEntryRpcClient',
	() =>
		import('./client/lottery-entry-client').then(
			(m) => m.LotteryEntryRpcClient,
		),
)

export interface INotificationRpcClient extends NotificationRpcClient {}
export const INotificationRpcClient = lazyRpcClient<INotificationRpcClient>(
	'INotificationRpcClient',
	() =>
		import('./client/notification-client').then((m) => m.NotificationRpcClient),
)

export interface IOrderRpcClient extends OrderRpcClient {}
export const IOrderRpcClient = lazyRpcClient<IOrderRpcClient>(
	'IOrderRpcClient',
	() => import('./client/order-client').then((m) => m.OrderRpcClient),
)

export interface IPasskeyRpcClient extends PasskeyRpcClient {}
export const IPasskeyRpcClient = lazyRpcClient<IPasskeyRpcClient>(
	'IPasskeyRpcClient',
	() => import('./client/passkey-client').then((m) => m.PasskeyRpcClient),
)

export interface IPushSubscriptionRpcClient extends PushSubscriptionRpcClient {}
export const IPushSubscriptionRpcClient =
	lazyRpcClient<IPushSubscriptionRpcClient>('IPushSubscriptionRpcClient', () =>
		import('./client/push-subscription-client').then(
			(m) => m.PushSubscriptionRpcClient,
		),
	)

export interface IResaleEntryRpcClient extends ResaleEntryRpcClient {}
export const IResaleEntryRpcClient = lazyRpcClient<IResaleEntryRpcClient>(
	'IResaleEntryRpcClient',
	() =>
		import('./client/resale-entry-client').then((m) => m.ResaleEntryRpcClient),
)

export interface IResaleListingRpcClient extends ResaleListingRpcClient {}
export const IResaleListingRpcClient = lazyRpcClient<IResaleListingRpcClient>(
	'IResaleListingRpcClient',
	() =>
		import('./client/resale-listing-client').then(
			(m) => m.ResaleListingRpcClient,
		),
)

export interface ITicketRpcClient extends TicketRpcClient {}
export const ITicketRpcClient = lazyRpcClient<ITicketRpcClient>(
	'ITicketRpcClient',
	() => import('./client/ticket-client').then((m) => m.TicketRpcClient),
)

export interface ITicketJourneyRpcClient extends TicketJourneyRpcClient {}
export const ITicketJourneyRpcClient = lazyRpcClient<ITicketJourneyRpcClient>(
	'ITicketJourneyRpcClient',
	() =>
		import('./client/ticket-journey-client').then(
			(m) => m.TicketJourneyRpcClient,
		),
)

export interface ITicketSaleRpcClient extends TicketSaleRpcClient {}
export const ITicketSaleRpcClient = lazyRpcClient<ITicketSaleRpcClient>(
	'ITicketSaleRpcClient',
	() =>
		import('./client/ticket-sale-client').then((m) => m.TicketSaleRpcClient),
)

export interface IUserRpcClient extends UserRpcClient {}
export const IUserRpcClient = lazyRpcClient<IUserRpcClient>(
	'IUserRpcClient',
	() => import('./client/user-client').then((m) => m.UserRpcClient),
)

export interface IWalletPublicKeyRpcClient extends WalletPublicKeyRpcClient {}
export const IWalletPublicKeyRpcClient =
	lazyRpcClient<IWalletPublicKeyRpcClient>('IWalletPublicKeyRpcClient', () =>
		import('./client/wallet-public-key-client').then(
			(m) => m.WalletPublicKeyRpcClient,
		),
	)
