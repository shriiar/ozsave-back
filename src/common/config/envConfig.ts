import { EnvVariables } from "./envConsts";

export default <() => Record<EnvVariables, string | number>>(() => ({
	NODE_ENV: process.env.NODE_ENV,
	PORT: Number(process.env.PORT) || 3000,
	APP_PREFIX: process.env.APP_PREFIX,
	APP_PORT: Number(process.env.APP_PORT) || 3000,
	APP_HOST: process.env.APP_HOST,

	DATABASE_HOST: process.env.DATABASE_HOST,
	DATABASE_NAME: process.env.DATABASE_NAME,

    JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET,
	JWT_ACCESS_EXPIRES_IN: process.env.JWT_ACCESS_EXPIRES_IN,


	OPENAI_KEY: process.env.OPENAI_KEY,

	BREVO_API_KEY: process.env.BREVO_API_KEY,
	BREVO_SENDER_EMAIL: process.env.BREVO_SENDER_EMAIL,
	BREVO_SENDER_NAME: process.env.BREVO_SENDER_NAME,
	BREVO_VERIFICATION_TEMPLATE_ID: process.env.BREVO_VERIFICATION_TEMPLATE_ID,

	BASIQ_API_KEY: process.env.BASIQ_API_KEY,
	BASIQ_BASE_URL: process.env.BASIQ_BASE_URL,
	BASIQ_TOKEN_URL: process.env.BASIQ_TOKEN_URL,
	BASIQ_VERSION: process.env.BASIQ_VERSION,

	GEMINI_API_KEY: process.env.GEMINI_API_KEY,
	GEMINI_MODEL: process.env.GEMINI_MODEL,

	DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY,
	DEEPSEEK_TRACKING_ID: process.env.DEEPSEEK_TRACKING_ID,
	DEEPSEEK_NAME: process.env.DEEPSEEK_NAME,
	DEEPSEEK_MODEL: process.env.DEEPSEEK_MODEL,
}));