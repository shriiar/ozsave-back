export const AUTH_ERROR_CAUSE = {
    INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
    NOT_ALLOWED: 'NOT_ALLOWED',
}


// Used on service level (business logic)
export const AUTH_ERROR_MESSAGES = {

    // Google and Apple sign-in
    LOGIN: {
        GOOGLE_FAILED: "Couldn't sign in with Google. Try again.",
        GOOGLE_EMAIL_UNVERIFIED: 'Your Google account email isn\'t verified yet. Verify it with Google, then try again.',
        GOOGLE_OTHER_ACCOUNT: 'This email is already linked to a different Google account.',
        APPLE_FAILED: "Couldn't sign in with Apple. Try again.",
        APPLE_OTHER_ACCOUNT: 'This email is already linked to a different Apple ID.',
    },

}


// Used on controller level (response messages)
export const AUTH_SUCCESS_MESSAGES = {
    LOGIN: 'You have successfully logged in.',
}
