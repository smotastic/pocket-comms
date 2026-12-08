declare const __APP_VERSION__: string;

/** The version this build was made for: `COMMS_VERSION` of the build, `dev` otherwise (ADR 0017). */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
