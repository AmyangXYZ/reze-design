// The cookie lib/i18n keeps the chosen locale in, and lib/request-locale reads.
// Its own file: a server module cannot take a value from a "use client" one.
export const LOCALE_COOKIE = "reze-locale"
