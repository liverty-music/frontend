const svg = (attributes: string, shapes: string): string =>
	`<svg class="svg-icon" ${attributes} aria-hidden="true">${shapes}</svg>`

/** The round-ended 24 px outline most glyphs are drawn with. */
const outline = (shapes: string, strokeWidth = 2): string =>
	svg(
		`viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"`,
		shapes,
	)

/** The markup of each icon `svg-icon` draws, by its name. */
export const GLYPHS: Readonly<Record<string, string>> = {
	// Navigation icons
	'add-to-home': outline(
		'<rect x="3" y="3" width="18" height="18" rx="4"></rect><path d="M12 8v8M8 12h8"></path>',
	),
	home: outline(
		'<path d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-4 0a1 1 0 01-1-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 01-1 1h-2z"></path>',
	),
	search: outline(
		'<circle cx="11" cy="11" r="8"></circle><path d="M21 21l-4.35-4.35"></path>',
	),
	discovery: outline(
		'<circle cx="11" cy="11" r="8"></circle><path d="M21 21l-4.35-4.35"></path>',
	),
	music: outline(
		'<path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle>',
	),
	'my-artists': outline(
		'<path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle>',
	),
	ticket: outline(
		'<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"></path><path d="M13 5v2"></path><path d="M13 17v2"></path><path d="M13 11v2"></path>',
	),
	// The selected tab's form of the four navigation icons. The holes (the door,
	// the lens's shine, the perforation) are cut out of the shape, so the
	// surface behind shows through.
	'home-filled': outline(
		'<path d="M3 12l9-9 9 9"></path><path d="M5 10v10a1 1 0 001 1h3v-5a1 1 0 011-1h4a1 1 0 011 1v5h3a1 1 0 001-1V10l-7-7z" fill="currentColor"></path>',
	),
	'discovery-filled': outline(
		'<path d="M11 2a9 9 0 100 18 9 9 0 000-18zM5.5 11A5.5 5.5 0 0111 5.5v2A3.5 3.5 0 007.5 11z" fill="currentColor" fill-rule="evenodd" stroke="none"></path><path d="M21 21l-4.35-4.35"></path>',
		2.5,
	),
	'my-artists-filled': svg(
		'viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"',
		'<path d="M9 18V5l12-2v13" fill="none"></path><path d="M9 5l12-2v4L9 9z"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle>',
	),
	'ticket-filled': svg(
		'viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"',
		'<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2ZM11 6h4v4h-4zM11 10h4v4h-4zM11 14h4v4h-4z"></path>',
	),
	settings: outline(
		'<circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09a1.65 1.65 0 00-1-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09a1.65 1.65 0 001.51-1 1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06a1.65 1.65 0 001.82.33H9a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82V9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z"></path>',
	),
	// State/feedback icons
	check: outline('<path d="M20 6 9 17l-5-5"></path>', 2.5),
	'alert-triangle': outline(
		'<path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line>',
	),
	warning: svg(
		'viewBox="0 0 20 20" fill="currentColor"',
		'<path fill-rule="evenodd" d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 6a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 6zm0 9a1 1 0 100-2 1 1 0 000 2z" clip-rule="evenodd"/>',
	),
	mail: outline(
		'<rect x="2" y="4" width="20" height="16" rx="2"></rect><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"></path>',
	),
	info: outline(
		'<circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line>',
	),
	'x-circle': svg(
		'viewBox="0 0 20 20" fill="currentColor"',
		'<path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.28 7.22a.75.75 0 00-1.06 1.06L8.94 10l-1.72 1.72a.75.75 0 101.06 1.06L10 11.06l1.72 1.72a.75.75 0 101.06-1.06L11.06 10l1.72-1.72a.75.75 0 00-1.06-1.06L10 8.94 8.28 7.22z" clip-rule="evenodd"/>',
	),
	x: outline('<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path>'),
	// Action icons
	'chevron-right': outline('<path d="M9 18l6-6-6-6"></path>'),
	'chevron-left': outline('<path d="M15 18l-6-6 6-6"></path>'),
	// A media player's previous/next track glyph turned vertical: the
	// timetable's month-jump buttons (previous month up, next month down).
	'skip-up': outline(
		'<polygon points="4 19 20 19 12 9 4 19"></polygon><line x1="5" y1="5" x2="19" y2="5"></line>',
	),
	'skip-down': outline(
		'<polygon points="4 5 20 5 12 15 4 5"></polygon><line x1="5" y1="19" x2="19" y2="19"></line>',
	),
	'arrow-down': outline(
		'<path d="M12 5v14"></path><path d="M19 12l-7 7-7-7"></path>',
	),
	'chevron-down': outline('<path d="M6 9l6 6 6-6"></path>'),
	volume: outline(
		'<path d="M11 5 6 9H2v6h4l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />',
	),
	'volume-off': outline(
		'<path d="M11 5 6 9H2v6h4l5 4z" /><path d="m22 9-6 6M16 9l6 6" />',
	),
	'arrow-left': outline(
		'<path d="M19 12H5"></path><path d="M12 19l-7-7 7-7"></path>',
	),
	trash: outline(
		'<polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"></path>',
	),
	plus: outline('<path d="M12 5v14"></path><path d="M5 12h14"></path>', 2.5),
	'rotate-ccw': outline(
		'<polyline points="1 4 1 10 7 10"></polyline><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"></path>',
	),
	filter: outline('<path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z"></path>'),
	share: outline(
		'<circle cx="18" cy="5" r="3"></circle><circle cx="6" cy="12" r="3"></circle><circle cx="18" cy="19" r="3"></circle><path d="m8.59 13.51 6.83 3.98M15.41 6.51l-6.82 3.98"></path>',
	),
	swap: outline(
		'<polyline points="17 1 21 5 17 9"></polyline><path d="M3 11V9a4 4 0 0 1 4-4h14"></path><polyline points="7 23 3 19 7 15"></polyline><path d="M21 13v2a4 4 0 0 1-4 4H3"></path>',
	),
	'help-circle': outline(
		'<circle cx="12" cy="12" r="10"></circle><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path><line x1="12" y1="17" x2="12.01" y2="17"></line>',
	),
	edit: outline(
		'<path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"></path>',
	),
	// Detail icons
	'map-pin': outline(
		'<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"></path><circle cx="12" cy="10" r="3"></circle>',
	),
	calendar: outline(
		'<rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line>',
	),
	'calendar-check': outline(
		'<rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line><path d="m9 16 2 2 4-4"></path>',
	),
	// My Artists' Tier view: three bars of falling length.
	'tier-view': svg(
		'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"',
		'<path d="M4 6h16M4 12h11M4 18h6"></path>',
	),
	link: outline(
		'<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>',
	),
	clock: outline(
		'<circle cx="12" cy="12" r="10"></circle><path d="M12 6v6l4 2"></path>',
		1.5,
	),
	// UI icons
	copy: outline(
		'<rect x="9" y="9" width="11" height="11" rx="2.5"></rect><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15"></path>',
	),
	globe: outline(
		'<circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 014 10 15.3 15.3 0 01-4 10 15.3 15.3 0 01-4-10 15.3 15.3 0 014-10z"></path>',
		1.5,
	),
	// The bell filled: the notification bell while something is unread.
	'bell-filled': svg(
		'viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"',
		'<path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 01-3.46 0" fill="none"></path>',
	),
	bell: outline(
		'<path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 01-3.46 0"></path>',
		1.5,
	),
	lock: outline(
		'<rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0110 0v4"></path>',
		2.5,
	),
	'qr-code': outline(
		'<rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect>',
	),
	list: outline(
		'<line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line>',
	),
	grid: outline(
		'<rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect>',
	),
	spotlight: outline(
		'<rect x="9" y="2" width="6" height="3" rx="1"/><path d="M8 5h8l-2 4h-4Z"/><path d="M10 9L4 22"/><path d="M14 9l6 13"/><line x1="4" y1="22" x2="20" y2="22"/>',
	),
	'shield-check': outline(
		'<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path><path d="m9 12 2 2 4-4"></path>',
	),
	// Bar chart: the usage-sharing (analytics) consent.
	chart: outline(
		'<path d="M3 3v18h18"></path><path d="M8 17v-4"></path><path d="M13 17V8"></path><path d="M18 17v-7"></path>',
	),
	// Arrow cursor: the screen-interaction-log (session replay) consent.
	pointer: outline(
		'<path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"></path><path d="M13 13l6 6"></path>',
	),
}
