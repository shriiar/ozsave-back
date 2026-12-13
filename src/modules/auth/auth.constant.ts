export const AUTH_ERROR_CAUSE = {
    INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
    USER_NOT_VERIFIED: 'USER_NOT_VERIFIED',
    USER_NOT_FOUND: 'USER_NOT_FOUND',
    USER_ALREADY_EXISTS: 'USER_ALREADY_EXISTS',
    USER_BLOCKED: 'USER_BLOCKED',
    USER_DELETED: 'USER_DELETED',
    NOT_ALLOWED: 'NOT_ALLOWED',
    EMAIL_ALREADY_EXISTS: 'EMAIL_ALREADY_EXISTS',
}


// Used on service level (business logic)
export const AUTH_ERROR_MESSAGES = {

    SIGNUP: {
        EMAIL_ALREADY_EXISTS: 'Email already exists. Please use a different email.',
    },

    // Login error messages for both email and social login/register
    LOGIN: {
        USER_NOT_FOUND: 'Invalid email or password',
        USER_DELETED: 'Your account has been deleted. Please contact support.',
        USER_BLOCKED: 'Your account has been blocked. Please contact support.',
        INVALID_CREDENTIALS: 'You have entered an invalid email or password',
        USER_NOT_VERIFIED: "This email was never verified. Use Continue with Google to sign in.",
        GOOGLE_FAILED: "Couldn't sign in with Google. Try again.",
        GOOGLE_EMAIL_UNVERIFIED: 'Your Google account email isn\'t verified yet. Verify it with Google, then try again.',
        GOOGLE_OTHER_ACCOUNT: 'This email is already linked to a different Google account.',
        APPLE_FAILED: "Couldn't sign in with Apple. Try again.",
        APPLE_OTHER_ACCOUNT: 'This email is already linked to a different Apple ID.',
    },

    // Change password error messages
    CHANGE_PASSWORD: {
        PASSWORD_NOT_MATCHED: 'Your current password is incorrect.',
    },

    // Reset password error messages
    RESET_PASSWORD: {
        EXPIRED_CODE: 'The provided code has expired. Please request a new one.',
        INVALID_TOKEN: 'The provided token is invalid.',
    },

}


// Used on controller level (response messages)
export const AUTH_SUCCESS_MESSAGES = {
    LOGIN: 'You have successfully logged in.',
    REGISTER: 'You have successfully registered. Please verify your email to activate your account.',
    CHANGE_PASSWORD: 'You have successfully changed your password.',
    FORGOT_PASSWORD: 'A verification code has been sent to your email.',
    RESET_PASSWORD: 'You have successfully reset your password.',

}