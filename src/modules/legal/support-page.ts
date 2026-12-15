// The support page, served at /api/support (the Support URL in App Store Connect).
// Plain answers to the questions people ask, and how to reach us.

function escapeHtml(s: string) {
	return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

// Same inbox as privacy questions. SUPPORT_CONTACT_EMAIL, then PRIVACY_CONTACT_EMAIL, override it.
const DEFAULT_CONTACT = 'shriiardev@gmail.com';

export function supportPageHtml(contactEmail?: string) {
	const email = escapeHtml((contactEmail ?? '').trim() || DEFAULT_CONTACT);

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OzSave Support</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 17px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 32px 20px 64px; color: #1c1c1e; background: #f2f2f7; }
  main { max-width: 680px; margin: 0 auto; background: #fff; border-radius: 18px; padding: 28px 24px; }
  h1 { font-size: 30px; margin: 0 0 4px; }
  h2 { font-size: 20px; margin: 30px 0 8px; }
  h3 { font-size: 17px; margin: 20px 0 4px; }
  p, li { color: #3a3a3c; margin: 4px 0; }
  .muted { color: #8e8e93; font-size: 15px; }
  .contact { background: #fff4e5; border-radius: 12px; padding: 14px 16px; margin: 18px 0 6px; }
  a { color: #e07b00; }
  @media (prefers-color-scheme: dark) {
    body { background: #000; color: #f2f2f7; }
    main { background: #1c1c1e; }
    p, li { color: #d1d1d6; }
    .contact { background: #2c2210; }
  }
</style>
</head>
<body>
<main>
<h1>OzSave Support</h1>
<p class="muted">Shared costs, bills and income for people who live together.</p>

<div class="contact">
  <p><strong>Need help?</strong> Email <a href="mailto:${email}">${email}</a>.
  Tell us what you were doing and what happened, and we'll get back to you as soon as we can.</p>
</div>

<h2>Common questions</h2>

<h3>How do I sign in?</h3>
<p>Use Continue with Apple or Continue with Google. Signing in the first time creates your account.</p>

<h3>How do I join a house?</h3>
<p>Ask someone in the house for its code. Paste it on the Home tab and tap Send request.
The house admin then accepts you. You can also tap Create a house to start your own and share its code.</p>

<h3>How do I split a cost?</h3>
<p>On the Costs tab, tap +. Once you're in a house, choose who paid and who shares it. OzSave works out who owes whom.</p>

<h3>How does receipt scanning work?</h3>
<p>When you add a cost, tap Scan receipt and take or pick a photo. The text is read on your phone, and only that text
is sent to an AI service (DeepSeek) to turn it into items. You can check and change everything before saving.
You can scan up to 3 receipts a day; you can always add costs by hand.</p>

<h3>How do I leave a house?</h3>
<p>Go to Profile, tap your house, then Leave house. If anything is still owed, the app shows what to settle first.</p>

<h3>How do I delete my account?</h3>
<p>Go to Profile, tap your name, then Delete account. This removes your account and your own data.
Costs and bills you shared with a house stay with that house so everyone's balances still add up.</p>

<h3>Notifications aren't coming through</h3>
<p>Check that Notifications is on in OzSave's Profile tab, and that notifications for OzSave are allowed in your iPhone's Settings.</p>

<h2>Privacy</h2>
<p>Read how we handle your information in our <a href="privacy">Privacy Policy</a>.</p>
</main>
</body>
</html>`;
}
