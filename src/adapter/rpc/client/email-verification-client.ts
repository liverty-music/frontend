import type { EmailVerification as ProtoEmailVerification } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/email_verification_pb.js'
import { EmailVerificationService } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/rpc/email_verification/v1/email_verification_service_pb.js'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError, createClient } from '@connectrpc/connect'
import { DI, ILogger, resolve } from 'aurelia'

import { IAppConfig } from '../../../config/app-config'
import type { EmailVerification } from '../../../entities/email-verification'
import type { User } from '../../../entities/user'
import { IAuthService } from '../../../services/auth-service'
import { createTransport } from '../../../services/grpc-transport'
import { userFrom } from '../mapper/user-mapper'

export const IEmailVerificationRpcClient =
	DI.createInterface<IEmailVerificationRpcClient>(
		'IEmailVerificationRpcClient',
		(x) => x.singleton(EmailVerificationRpcClient),
	)

export interface IEmailVerificationRpcClient extends EmailVerificationRpcClient {}

function emailVerificationFrom(
	proto: ProtoEmailVerification | undefined,
): EmailVerification {
	if (!proto?.email || !proto.createTime) {
		throw new Error('EmailVerification without an email or a create time')
	}
	return {
		email: proto.email.value,
		createTime: timestampDate(proto.createTime),
	}
}

/**
 * Connect client for `EmailVerificationService`: the signed-in fan confirms an
 * email address with the code emailed to it. No request names the fan.
 */
export class EmailVerificationRpcClient {
	private readonly client = createClient(
		EmailVerificationService,
		createTransport(
			resolve(IAuthService),
			resolve(ILogger).scopeTo('Transport'),
			resolve(IAppConfig),
		),
	)

	/**
	 * Sends a code and returns the new EmailVerification. Without `change` it
	 * goes to the address of the current one, or to the User's email when there
	 * is none. `change.idToken` is the ID token of a sign-in made within the
	 * last 5 minutes; it is a credential and is never logged.
	 */
	public async create(change?: {
		email: string
		idToken: string
	}): Promise<EmailVerification> {
		const response = await this.client.create(
			change ? { email: { value: change.email }, idToken: change.idToken } : {},
		)
		return emailVerificationFrom(response.emailVerification)
	}

	/**
	 * The caller's usable EmailVerification, or `undefined` when none is in
	 * progress (the server answers NotFound).
	 */
	public async get(): Promise<EmailVerification | undefined> {
		try {
			const response = await this.client.get({})
			return emailVerificationFrom(response.emailVerification)
		} catch (err) {
			if (err instanceof ConnectError && err.code === Code.NotFound) {
				return undefined
			}
			throw err
		}
	}

	/** Checks the code and returns the User with the address now verified. */
	public async confirm(code: string): Promise<User> {
		const response = await this.client.confirm({ code: { value: code } })
		if (!response.user) throw new Error('Confirm returned no User')
		return userFrom(response.user)
	}
}
