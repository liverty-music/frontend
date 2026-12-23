import { DI } from 'aurelia'

import { downloadFile, type ShareFileEnv } from './share-file'

/**
 * The browser features handing over shared images depends on. It lives apart
 * from the component that uses it: a template's `<import>` registers every
 * export of the module it names, so an interface exported there would register
 * its default in that component's own container and hide a registered one.
 */
export const IShareDevice = DI.createInterface<ShareFileEnv>(
	'IShareDevice',
	(x) => x.instance({ navigator, download: downloadFile }),
)
