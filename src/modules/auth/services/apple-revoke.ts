// Revoking someone's Sign in with Apple when they delete their account, as Apple requires.
//
// The app signs in with Apple once more just before deleting and sends the one-time authorization code.
// We swap that code for the person's refresh token, then ask Apple to revoke it. Both calls are signed
// with a "client secret": a short-lived token signed with the Sign in with Apple key from the Apple
// Developer account. The key is set on the server only (APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY);
// without it nothing is sent to Apple and the account is still deleted.
import { importPKCS8, SignJWT } from 'jose';

const APPLE = 'https://appleid.apple.com';

export type AppleRevokeConfig = {
	teamId?: string;
	keyId?: string;
	/** The .p8 key's contents; "\n" written as two characters is turned back into new lines */
	privateKey?: string;
	/** The app's bundle id, which is the client id for the iOS app */
	clientId: string;
};

export type AppleRevokeResult = 'revoked' | 'not-configured' | 'failed';

async function clientSecret(cfg: Required<AppleRevokeConfig>) {
	const key = await importPKCS8(cfg.privateKey.replace(/\\n/g, '\n'), 'ES256');
	return new SignJWT({})
		.setProtectedHeader({ alg: 'ES256', kid: cfg.keyId })
		.setIssuer(cfg.teamId)
		.setIssuedAt()
		.setExpirationTime('5m')
		.setAudience(APPLE)
		.setSubject(cfg.clientId)
		.sign(key);
}

async function post(path: string, form: Record<string, string>) {
	return fetch(`${APPLE}${path}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams(form).toString(),
	});
}

export async function revokeAppleSignIn(authorizationCode: string, cfg: AppleRevokeConfig): Promise<AppleRevokeResult> {
	if (!cfg.teamId || !cfg.keyId || !cfg.privateKey) return 'not-configured';
	try {
		const secret = await clientSecret(cfg as Required<AppleRevokeConfig>);
		const tokenRes = await post('/auth/token', {
			client_id: cfg.clientId,
			client_secret: secret,
			code: authorizationCode,
			grant_type: 'authorization_code',
		});
		if (!tokenRes.ok) return 'failed';
		const tokens = (await tokenRes.json()) as { refresh_token?: string; access_token?: string };
		const token = tokens.refresh_token ?? tokens.access_token;
		if (!token) return 'failed';

		const revokeRes = await post('/auth/revoke', {
			client_id: cfg.clientId,
			client_secret: secret,
			token,
			token_type_hint: tokens.refresh_token ? 'refresh_token' : 'access_token',
		});
		return revokeRes.ok ? 'revoked' : 'failed';
	} catch {
		return 'failed';
	}
}
