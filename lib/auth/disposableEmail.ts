/**
 * lib/auth/disposableEmail.ts — refuse throwaway inboxes at SIGN-UP (Phase 8.27 red team, flag SIGNUP_BLOCK_DISPOSABLE).
 *
 * WHY. Every confirmed account gets the free trial (50 credits, one video — supabase/migrations/
 * 20261001c_starter_grant_on_confirm.sql). Confirming needs only a working inbox, and a throwaway inbox costs nothing,
 * so a script can confirm account after account and spend real Vertex money on each trial. The per-IP AUTH_IP limit
 * (40 per 15 min) slows that down; it does not stop it. CAPTCHA (Turnstile) is the stronger fix and is an owner action.
 *
 * WHAT. Only ACCOUNT CREATION is checked ('register' and the legacy 'continue' purpose). Sign-in, recovery and
 * existing accounts are never touched, so turning the flag on cannot lock anyone out of an account they already have.
 * The list is the well-known public throwaway services. It is not complete and cannot be; it removes the zero-effort
 * path. Subdomains of a listed domain count too (x.mailinator.com).
 *
 * OFF unless SIGNUP_BLOCK_DISPOSABLE is truthy ('1' | 'true' | 'yes' | 'on').
 */
import { isTruthyFlag } from '@/lib/env/flag';

export const DISPOSABLE_DOMAINS: ReadonlySet<string> = new Set([
  '10minutemail.com', '10minutemail.net', '10minmail.com', '20minutemail.com', '33mail.com',
  'anonbox.net', 'anonymbox.com', 'burnermail.io', 'byom.de', 'cool.fr.nf', 'courriel.fr.nf',
  'deadaddress.com', 'discard.email', 'discardmail.com', 'discardmail.de', 'dispostable.com',
  'drdrb.com', 'dropmail.me', 'email-fake.com', 'emailfake.com', 'emailondeck.com', 'emailtemporanea.net',
  'fakeinbox.com', 'fakemail.net', 'fakemailgenerator.com', 'getairmail.com', 'getnada.com',
  'guerrillamail.biz', 'guerrillamail.com', 'guerrillamail.de', 'guerrillamail.info', 'guerrillamail.net',
  'guerrillamail.org', 'guerrillamailblock.com', 'grr.la', 'harakirimail.com', 'inboxbear.com',
  'incognitomail.org', 'jetable.fr.nf', 'jetable.org', 'mail-temp.com', 'mail.tm', 'mailcatch.com',
  'maildrop.cc', 'mailinator.com', 'mailinator.net', 'mailinator2.com', 'mailnesia.com', 'mailnull.com',
  'mailpoof.com', 'mailsac.com', 'mailtemp.info', 'mintemail.com', 'moakt.com', 'mohmal.com',
  'mytemp.email', 'mytrashmail.com', 'nada.email', 'nospam.ze.tc', 'nowmymail.com', 'one-time.email',
  'sharklasers.com', 'spam4.me', 'spambox.us', 'spamgourmet.com', 'spamex.com', 'spoofmail.de',
  'temp-mail.io', 'temp-mail.org', 'tempail.com', 'tempinbox.com', 'tempm.com', 'tempmail.com',
  'tempmail.dev', 'tempmail.net', 'tempmail.plus', 'tempmailo.com', 'tempr.email', 'throwawaymail.com',
  'tmail.ws', 'tmailor.com', 'tmpmail.net', 'tmpmail.org', 'trash-mail.com', 'trashmail.com',
  'trashmail.de', 'trashmail.io', 'trashmail.me', 'trashmail.net', 'wegwerfmail.de', 'wegwerfmail.net',
  'yopmail.com', 'yopmail.fr', 'yopmail.net', 'zetmail.com', 'emltmp.com', 'linshiyouxiang.net',
  'mailto.plus', 'fexpost.com', 'fexbox.org', 'minuteinbox.com',
]);

/** True when the address's domain (or a parent domain of it) is a known throwaway service. */
export function isDisposableEmail(email: string): boolean {
  const at = email.lastIndexOf('@');
  if (at < 0) return false;
  const host = email.slice(at + 1).trim().toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  const parts = host.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    if (DISPOSABLE_DOMAINS.has(parts.slice(i).join('.'))) return true;
  }
  return false;
}

export function disposableBlockEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return isTruthyFlag(env.SIGNUP_BLOCK_DISPOSABLE);
}

/** The one question the sign-up route asks: refuse this NEW account's address? */
export function refuseDisposableSignup(email: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return disposableBlockEnabled(env) && isDisposableEmail(email);
}
