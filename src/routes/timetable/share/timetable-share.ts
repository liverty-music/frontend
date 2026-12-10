import { DI } from 'aurelia'
import {
	downloadFile,
	type ShareFileEnv,
	type ShareFileOutcome,
	shareFile,
} from '../../../lib/share/share-file'
import { renderTimetableImage, type TimetableImage } from './timetable-image'

/** The file name the timetable image is handed over with. */
export const TIMETABLE_FILE_NAME = 'liverty-timetable.png'

/** The browser features making and handing over the image depends on. */
export interface TimetableShareEnv extends ShareFileEnv {
	render(image: TimetableImage): Promise<Blob>
}

/**
 * Makes the image of the fan's next concerts and hands it to the device: the
 * share sheet, with the address, where the browser can share files; a
 * download otherwise.
 */
export class TimetableShare {
	constructor(private readonly env: TimetableShareEnv = browserEnv()) {}

	public async share(
		image: TimetableImage,
		url: string,
	): Promise<ShareFileOutcome> {
		const blob = await this.env.render(image)
		const file = new File([blob], TIMETABLE_FILE_NAME, { type: 'image/png' })
		return await shareFile(this.env, { files: [file], url })
	}
}

export const ITimetableShare = DI.createInterface<ITimetableShare>(
	'ITimetableShare',
	(x) => x.singleton(TimetableShare),
)
export interface ITimetableShare extends TimetableShare {}

function browserEnv(): TimetableShareEnv {
	return {
		render: renderTimetableImage,
		navigator,
		download: downloadFile,
	}
}
