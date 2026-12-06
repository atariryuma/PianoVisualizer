// Google OAuth client IDs for cloud sync. These are public identifiers, not
// secrets: they ship inside every copy of the app. Never put a web client
// secret in this app or its build variables: the only place it may live is the
// sign-in relay's own secret store (packages/auth-broker).
// An empty ID hides the Google option on that platform.

export const GOOGLE_CLIENT_ID_IOS =
  '163258338551-1ovvhhidc7d0i7h7heecr1c9q43m9e0k.apps.googleusercontent.com';
// Must be a Web application client in the SAME Cloud project as the iOS client
// so both platforms can access the same appDataFolder. See docs/GOOGLE-SYNC.md.
export const GOOGLE_CLIENT_ID_WEB =
  '163258338551-c3hoa9ijs942svne1lu6trs5q2n9mc26.apps.googleusercontent.com';

/** The app's private folder in the player's Drive, and nothing else. */
export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';

/** The web sign-in relay (packages/auth-broker), without a trailing slash.
 *  Set: the browser keeps its sign-in across reloads through the relay.
 *  Empty: the GIS token model, where every reload needs one tap. Enabling it
 *  needs the relay deployed with this app's return page on its allow-list, and
 *  the relay named in docs/PRIVACY.md. See docs/GOOGLE-SYNC.md. */
export const GOOGLE_AUTH_BROKER_URL = 'https://piano-visualizer-auth.ryuma-atari.workers.dev';
