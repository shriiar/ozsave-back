export enum EnvVariables {
	NODE_ENV = 'NODE_ENV',

	PORT = 'PORT',

	APP_PREFIX = 'APP_PREFIX',
	APP_PORT = 'APP_PORT',
	APP_HOST = 'APP_HOST',

	DATABASE_HOST = 'DATABASE_HOST',
	DATABASE_NAME = 'DATABASE_NAME',

	JWT_ACCESS_SECRET = 'JWT_ACCESS_SECRET',
	JWT_ACCESS_EXPIRES_IN = 'JWT_ACCESS_EXPIRES_IN',


	// Comma-separated OAuth client IDs (web, iOS, Android) whose Google sign-in tokens we accept
	GOOGLE_CLIENT_IDS = 'GOOGLE_CLIENT_IDS',

	// Comma-separated bundle IDs whose Sign in with Apple tokens we accept (defaults to the iOS app's)
	APPLE_BUNDLE_IDS = 'APPLE_BUNDLE_IDS',

	// The Sign in with Apple key (Apple Developer > Keys), used to revoke Apple sign-in when someone
	// deletes their account. APPLE_PRIVATE_KEY is the .p8 file's contents.
	APPLE_TEAM_ID = 'APPLE_TEAM_ID',
	APPLE_KEY_ID = 'APPLE_KEY_ID',
	APPLE_PRIVATE_KEY = 'APPLE_PRIVATE_KEY',

	// Shown on the privacy policy page (/api/privacy) as the address for privacy questions
	PRIVACY_CONTACT_EMAIL = 'PRIVACY_CONTACT_EMAIL',

	OPENAI_KEY = 'OPENAI_KEY',

	BREVO_API_KEY = 'BREVO_API_KEY',
	BREVO_SENDER_EMAIL = 'BREVO_SENDER_EMAIL',
	BREVO_SENDER_NAME = 'BREVO_SENDER_NAME',
	BREVO_VERIFICATION_TEMPLATE_ID = 'BREVO_VERIFICATION_TEMPLATE_ID',

	BASIQ_API_KEY = 'BASIQ_API_KEY',
	BASIQ_BASE_URL = 'BASIQ_BASE_URL',
	BASIQ_TOKEN_URL = 'BASIQ_TOKEN_URL',
	BASIQ_VERSION = 'BASIQ_VERSION',

	GEMINI_API_KEY = 'GEMINI_API_KEY',
	GEMINI_MODEL = 'GEMINI_MODEL',

}
