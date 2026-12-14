// The privacy policy, served as a web page at /api/privacy (App Store Connect and the app link to it).
// Keep it true to what the app does: when data starts going somewhere new, say so here and update the date.

const UPDATED = '14 December 2026';

function escapeHtml(s: string) {
	return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

/** `contactEmail` comes from PRIVACY_CONTACT_EMAIL on the server; without it, people are pointed to the App Store page. */
export function privacyPolicyHtml(contactEmail?: string) {
	const email = (contactEmail ?? '').trim();
	const contact = email
		? `email <a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a>`
		: 'contact us through the OzSave page on the App Store';

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OzSave Privacy Policy</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 17px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 32px 20px 64px; color: #1c1c1e; background: #f2f2f7; }
  main { max-width: 680px; margin: 0 auto; background: #fff; border-radius: 18px; padding: 28px 24px; }
  h1 { font-size: 30px; margin: 0 0 4px; }
  h2 { font-size: 20px; margin: 30px 0 8px; }
  p, li { color: #3a3a3c; }
  ul { padding-left: 22px; }
  li { margin: 6px 0; }
  .muted { color: #8e8e93; font-size: 15px; }
  a { color: #e07b00; }
  @media (prefers-color-scheme: dark) {
    body { background: #000; color: #f2f2f7; }
    main { background: #1c1c1e; }
    p, li { color: #d1d1d6; }
  }
</style>
</head>
<body>
<main>
<h1>Privacy Policy</h1>
<p class="muted">OzSave · Last updated ${UPDATED}</p>

<p>OzSave helps people who live together keep track of shared costs, bills, income and who owes whom.
This policy explains what we collect, why, who it's shared with, and the choices you have.
We don't sell your information and we don't show ads.</p>

<h2>What we collect</h2>
<ul>
  <li><strong>Your account:</strong> your name and email address, and an ID from Apple or Google when you sign in with them.
  If you use Sign in with Apple and hide your email, we only get Apple's relay address.</li>
  <li><strong>What you enter:</strong> costs, bills, income, payments between housemates, categories, dates and notes.</li>
  <li><strong>Your house:</strong> which house you're in, its members and your role, plus house join requests.</li>
  <li><strong>Receipts:</strong> when you scan a receipt, the text is read from the photo on your phone.
  Only that text is sent to us to turn into items; the photo itself isn't uploaded.</li>
  <li><strong>Notifications:</strong> a push token for each phone you're signed in on, and whether notifications are on.</li>
  <li><strong>Technical:</strong> your time zone, and request logs (such as IP address and time) kept for security and fixing problems.</li>
</ul>
<p>We don't collect your location, contacts, health data or bank logins.</p>

<h2>How we use it</h2>
<ul>
  <li>To run the app: sign you in, show your house's costs and bills, work out balances and repeat bills on their due dates.</li>
  <li>To notify you when someone adds or changes something you're part of, when a payment needs confirming, and about house requests.</li>
  <li>To read receipts and to write the optional spending summary on your Dashboard.</li>
  <li>To keep the service secure, prevent abuse and fix bugs.</li>
</ul>

<h2>Who can see your information</h2>
<p>Members of your house see the shared costs, bills, payments and balances you're part of, along with your name and email.
Your income and your own personal costs and bills are only visible to you.</p>

<h2>Services we use</h2>
<p>We use these providers to run OzSave. They handle data only to provide their service to us:</p>
<ul>
  <li><strong>Render</strong> hosts our server.</li>
  <li><strong>MongoDB Atlas</strong> stores the database.</li>
  <li><strong>Apple and Google</strong> verify who you are when you sign in with them.</li>
  <li><strong>Expo</strong> (with Apple's push service) delivers notifications.</li>
  <li><strong>DeepSeek</strong> receives the text of a receipt you scan, to turn it into items. Your name and email aren't sent.</li>
  <li><strong>Google Gemini</strong> receives spending and income totals by category to write your Dashboard summary. Your name and email aren't sent.</li>
</ul>
<p>These providers may store data outside Australia, including in the United States.
We may also share information if the law requires it.</p>

<h2>Keeping and deleting your data</h2>
<p>We keep your data while you have an account. You can delete your account at any time in the app: <strong>Profile → Delete account</strong>.
When you do, we delete your income, your own costs and bills, your settings and push tokens, remove your email and sign-in links, and sign you out everywhere.
Costs and bills you shared with a house stay with that house under your name, so the other members' records and balances still add up.
If you were the house's only member, the house and everything in it is deleted too. If you used Sign in with Apple, we also ask Apple to revoke OzSave's access.</p>

<h2>Security</h2>
<p>Data is sent over encrypted connections (HTTPS), and access to your account needs a sign-in with Apple or Google.
No system is perfectly secure, but we work to protect your information.</p>

<h2>Children</h2>
<p>OzSave isn't meant for children under 13, and we don't knowingly collect their information.</p>

<h2>Your rights</h2>
<p>You can see and change most of your information in the app, and delete your account there.
To ask for a copy of your data, correct something, or raise a privacy concern, ${contact}.
If you're in Australia and not happy with our response, you can contact the Office of the Australian Information Commissioner (oaic.gov.au).</p>

<h2>Changes</h2>
<p>If we change this policy, we'll update the date above, and tell you in the app if the change is significant.</p>
</main>
</body>
</html>`;
}
