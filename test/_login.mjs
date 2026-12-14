// Test-only sign-in for the local test server. Email and password sign-in is gone (people use
// Google or Apple), so the test scripts make the same access token the server would, with the
// JWT secret from .env.stg. Use only against the local server and the ozsave-test database.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');

/** Returns login(email) → the same shape the scripts' call() gives, so it drops in for POST /auth/login */
export function makeTestLogin(env, users) {
    if (!env.JWT_ACCESS_SECRET) throw new Error('JWT_ACCESS_SECRET missing from .env.stg');
    return async function login(email) {
        const u = await users.findOne({ email: String(email).toLowerCase() });
        if (!u) return { status: 401, ok: false, data: undefined, message: 'No such test user' };
        const accessToken = jwt.sign(
            { _id: u._id.toString(), name: u.name, email: u.email, role: u.role, imageUrl: u.imageUrl ?? null, tv: u.tokenVersion ?? 0 },
            env.JWT_ACCESS_SECRET,
            { algorithm: 'HS256', expiresIn: env.JWT_ACCESS_EXPIRES_IN || '1d' },
        );
        return { status: 200, ok: true, data: { accessToken }, message: '' };
    };
}
