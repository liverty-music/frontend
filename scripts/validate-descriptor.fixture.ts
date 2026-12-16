// Loaded by vite-plugin-validate-descriptor.spec.ts through Vite's SSR loader,
// so the plugin applies to the schema files it imports.
import { create } from '@bufbuild/protobuf'
import { createValidator } from '@bufbuild/protovalidate'
import { ArtistIdSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/artist_pb.js'
import { FollowRequestSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/rpc/follow/v1/follow_service_pb.js'

const validator = createValidator()
const request = (value: string) =>
	create(FollowRequestSchema, {
		artistId: create(ArtistIdSchema, { value }),
	})

export const badRequest = validator.validate(
	FollowRequestSchema,
	request('not-a-uuid'),
).kind
export const goodRequest = validator.validate(
	FollowRequestSchema,
	request('0190a2f3-8b1c-7d4e-9a5f-123456789abc'),
).kind
// The schema file was given the stub (no messages), not the real descriptor.
export const stubUsed =
	FollowRequestSchema.file.dependencies.find(
		(d) => d.name === 'buf/validate/validate',
	)?.messages.length === 0
