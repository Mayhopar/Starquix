// Open at login (scheduled posts on Cloudflare need the app running): the decisions main.mjs makes, kept pure for tests.
/** The login item passes this on Windows; macOS answers `wasOpenedAtLogin` instead. */
export const HIDDEN_ARG = '--hidden';
/** With Open at login on, closing the window leaves the app in the menu bar. */
export const keepRunning = ({ openAtLogin }) => openAtLogin === true;
/** A launch at login starts with no window, only the menu bar icon. */
export const launchHidden = ({ wasOpenedAtLogin = false, argv }) => wasOpenedAtLogin === true || argv.includes(HIDDEN_ARG);
