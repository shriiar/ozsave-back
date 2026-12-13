// The one email layout OzSave sends: a 6-digit code (sign-up or password reset), in the app's look.
// Grey page, white rounded card, orange "O" tile (pure HTML, so it shows even when images are blocked),
// the code large and spaced. Table layout and inline styles for Gmail/Outlook; a dark version for mail
// apps that honour prefers-color-scheme (Apple Mail, iOS, most phone apps). The code is in the subject
// so it can be read from the notification.

// 'exists' has no code: it tells someone that a sign-up was tried with the email they already use.
export type CodeEmailKind = 'signup' | 'reset' | 'exists';

export type CodeEmail = { subject: string; html: string; text: string };

const COPY: Record<CodeEmailKind, {
    subject: (code: string) => string;
    preheader: (minutes: number) => string;
    title: string;
    intro: (name: string) => string;
    ifNotYou: string;
    why: string;
}> = {
    signup: {
        subject: (code) => `${code} is your OzSave code`,
        preheader: (m) => `Enter it in the app to finish signing up. It works for ${m} minutes.`,
        title: 'Confirm your email',
        intro: (name) => `Hi ${name}, enter this code in OzSave to finish creating your account.`,
        ifNotYou: "Didn't sign up? You can ignore this email. No account is made without the code.",
        why: 'You got this because someone signed up with this email address.',
    },
    reset: {
        subject: (code) => `${code} is your OzSave reset code`,
        preheader: (m) => `Use it to choose a new password. It works for ${m} minutes.`,
        title: 'Reset your password',
        intro: (name) => `Hi ${name}, someone asked to reset the password for your OzSave account. Enter this code in the app to choose a new one.`,
        ifNotYou: "Didn't ask for this? Ignore this email. Your password stays the same.",
        why: 'You got this because a password reset was asked for this email address.',
    },
    exists: {
        subject: () => 'You already have an OzSave account',
        preheader: () => 'Someone tried to sign up with this email. Nothing changed.',
        title: 'You already have an account',
        intro: (name) => `Hi ${name}, someone just tried to create an OzSave account with this email address. You already have one, so nothing changed.`,
        ifNotYou: 'If it was you, open OzSave and sign in instead. Forgot your password? Tap "Forgot password?" on the sign-in screen. If it wasn\'t you, you can ignore this email.',
        why: 'You got this because someone tried to sign up with this email address.',
    },
};

const FONT = "-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "'SF Mono',SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";

function escapeHtml(s: string) {
    return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
}

/** First name only, so "Hi Zoe" rather than "Hi Zoe Ann Smith". */
function firstName(name?: string) {
    const first = String(name ?? '').trim().split(/\s+/)[0];
    return first || 'there';
}

export function codeEmail(kind: CodeEmailKind, opts: { name?: string; code?: string; minutes?: number }): CodeEmail {
    const c = COPY[kind];
    const code = String(opts.code ?? '');
    const hasCode = kind !== 'exists';
    const spaced = code.length === 6 ? `${code.slice(0, 3)}&nbsp;${code.slice(3)}` : escapeHtml(code);
    const lifetime = `This code works for ${opts.minutes} minutes. Don't share it with anyone. OzSave will never ask you for it.`;

    const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(c.title)}</title>
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  @media (prefers-color-scheme: dark) {
    .oz-page { background-color: #000000 !important; }
    .oz-card { background-color: #1C1C1E !important; }
    .oz-codebox { background-color: #2C2C2E !important; }
    .oz-strong { color: #FFFFFF !important; }
    .oz-body { color: #EBEBF5 !important; }
    .oz-muted { color: #98989F !important; }
    .oz-rule { background-color: #38383A !important; }
  }
  @media (max-width: 480px) {
    .oz-card-pad { padding: 24px 20px !important; }
    .oz-code { font-size: 30px !important; letter-spacing: 6px !important; }
  }
</style>
</head>
<body class="oz-page" style="margin:0;padding:0;background-color:#F2F2F7;-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(c.preheader(opts.minutes ?? 0))}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" class="oz-page" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F2F2F7;">
<tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;">
    <tr><td align="center" style="padding-bottom:20px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        <td width="44" height="44" align="center" valign="middle" style="width:44px;height:44px;border-radius:11px;background-color:#FF9500;color:#FFFFFF;font-family:${FONT};font-size:24px;font-weight:700;line-height:44px;">O</td>
      </tr></table>
      <div class="oz-strong" style="font-family:${FONT};font-size:15px;font-weight:600;color:#1C1C1E;padding-top:8px;">OzSave</div>
    </td></tr>
    <tr><td class="oz-card oz-card-pad" style="background-color:#FFFFFF;border-radius:16px;padding:32px 28px;">
      <h1 class="oz-strong" style="margin:0 0 10px;font-family:${FONT};font-size:22px;line-height:1.3;font-weight:700;color:#1C1C1E;">${escapeHtml(c.title)}</h1>
      <p class="oz-body" style="margin:0 0 22px;font-family:${FONT};font-size:16px;line-height:1.55;color:#3C3C43;">${escapeHtml(c.intro(firstName(opts.name)))}</p>
      ${hasCode ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        <td class="oz-codebox" align="center" style="background-color:#F2F2F7;border-radius:12px;padding:18px 8px;">
          <span class="oz-strong oz-code" style="font-family:${MONO};font-size:34px;line-height:1.2;font-weight:600;letter-spacing:8px;color:#1C1C1E;">${spaced}</span>
        </td>
      </tr></table>
      <p class="oz-muted" style="margin:16px 0 0;font-family:${FONT};font-size:13px;line-height:1.5;color:#8E8E93;">${escapeHtml(lifetime)}</p>` : ''}
      <div class="oz-rule" style="height:1px;line-height:1px;font-size:1px;background-color:#E5E5EA;margin:22px 0 16px;">&nbsp;</div>
      <p class="oz-muted" style="margin:0;font-family:${FONT};font-size:13px;line-height:1.5;color:#8E8E93;">${escapeHtml(c.ifNotYou)}</p>
    </td></tr>
    <tr><td align="center" style="padding:20px 12px 0;">
      <p class="oz-muted" style="margin:0;font-family:${FONT};font-size:12px;line-height:1.6;color:#8E8E93;">OzSave &middot; Track your money. Split costs when you want to.<br>${escapeHtml(c.why)}</p>
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;

    // Plain-text part for mail apps that don't show HTML (and better spam scores)
    const text = [
        'OzSave',
        '',
        c.title,
        '',
        c.intro(firstName(opts.name)),
        '',
        ...(hasCode ? [`Your code: ${code}`, '', lifetime, ''] : []),
        c.ifNotYou,
        '',
        `OzSave · ${c.why}`,
    ].join('\n');

    return { subject: c.subject(code), html, text };
}
