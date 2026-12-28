/**
 * @copyright 2024-2026 nirholas. All rights reserved.
 * @license SPDX-License-Identifier: SEE LICENSE IN LICENSE
 * @see https://github.com/nirholas/free-crypto-news
 *
 * This file is part of free-crypto-news.
 * Unauthorized copying, modification, or distribution is strictly prohibited.
 * For licensing inquiries: nirholas@users.noreply.github.com
 */

/**
 * Newsletter Subscription & Email Digest System
 * 
 * Features:
 * - Email subscription management with database persistence
 * - Daily/weekly digest generation
 * - Multiple email providers (Resend, SendGrid, Postmark)
 * - Email verification flow
 */

import { db } from '@/lib/database';
import { SITE_URL } from '@/lib/constants';
import { logSafe } from '@/lib/log-safe';

// Database collection
const SUBSCRIBERS_COLLECTION = 'newsletter_subscribers';

/** A second confirmation e-mail to the same address waits this long. */
const RESEND_AFTER_MS = 10 * 60 * 1000;

// Types
export interface Subscriber {
  id: string;
  email: string;
  frequency: 'daily' | 'weekly' | 'breaking';
  categories: string[];
  sources: string[];
  verified: boolean;
  createdAt: string;
  lastSentAt?: string;
  unsubscribeToken: string;
  verificationToken?: string;
  /** When the confirmation e-mail last went out. */
  verificationSentAt?: string;
}

export interface DigestEmail {
  to: string;
  subject: string;
  html: string;
  text: string;
}

// Database-backed subscriber storage helper functions
async function getAllSubscribers(): Promise<Subscriber[]> {
  try {
    const docs = await db.listDocuments<Subscriber>(SUBSCRIBERS_COLLECTION, { limit: 10000 });
    return docs.map(doc => doc.data);
  } catch (error) {
    console.error('Failed to get subscribers from database:', error);
    return [];
  }
}

async function saveSubscriber(subscriber: Subscriber): Promise<void> {
  await db.saveDocument(SUBSCRIBERS_COLLECTION, subscriber.id, subscriber, {
    email: subscriber.email,
    frequency: subscriber.frequency,
    verified: subscriber.verified,
  });
}

async function deleteSubscriberById(id: string): Promise<boolean> {
  return db.deleteDocument(SUBSCRIBERS_COLLECTION, id);
}

async function findSubscriberByEmail(email: string): Promise<Subscriber | null> {
  const all = await getAllSubscribers();
  return all.find(s => s.email.toLowerCase() === email.toLowerCase()) || null;
}

const TOKEN_PATTERN = /^[0-9a-f]{40}$/;

/**
 * Look a subscriber up by one specific token. The verification token only
 * confirms an address and the unsubscribe token only manages an existing
 * subscription, so neither can stand in for the other.
 */
async function findSubscriberByToken(
  token: unknown,
  kind: 'verification' | 'unsubscribe',
): Promise<Subscriber | null> {
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return null;
  const all = await getAllSubscribers();
  const field = kind === 'verification' ? 'verificationToken' : 'unsubscribeToken';
  return all.find(s => s[field] === token) || null;
}

const FREQUENCIES: ReadonlySet<string> = new Set(['daily', 'weekly', 'breaking']);
const MAX_FILTERS = 50;
const MAX_FILTER_LENGTH = 64;

export interface PreferenceInput {
  frequency?: unknown;
  categories?: unknown;
  sources?: unknown;
}

type Preferences = Partial<Pick<Subscriber, 'frequency' | 'categories' | 'sources'>>;

function parseFilterList(value: unknown, name: string): string[] | string {
  if (
    !Array.isArray(value) ||
    value.length > MAX_FILTERS ||
    !value.every(v => typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_FILTER_LENGTH)
  ) {
    return `${name} must be a list of at most ${MAX_FILTERS} names, each ${MAX_FILTER_LENGTH} characters or fewer`;
  }
  return value.map(v => v.trim());
}

/** Validate caller-supplied preferences; returns an error message on bad input. */
function parsePreferences(input: PreferenceInput): { ok: true; value: Preferences } | { ok: false; message: string } {
  const value: Preferences = {};
  if (input.frequency !== undefined) {
    if (typeof input.frequency !== 'string' || !FREQUENCIES.has(input.frequency)) {
      return { ok: false, message: 'frequency must be daily, weekly or breaking' };
    }
    value.frequency = input.frequency as Subscriber['frequency'];
  }
  for (const key of ['categories', 'sources'] as const) {
    if (input[key] === undefined) continue;
    const parsed = parseFilterList(input[key], key);
    if (typeof parsed === 'string') return { ok: false, message: parsed };
    value[key] = parsed;
  }
  return { ok: true, value };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only http(s) links may appear in an email; anything else becomes the site URL. */
function safeEmailLink(link: string): string {
  try {
    const url = new URL(link);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch {
    // Fall through to the site URL for anything that is not an absolute URL.
  }
  return SITE_URL;
}

// Import Edge-compatible ID utilities
import { generateId as generateUniqueId, generateVerificationToken } from '@/lib/utils/id';

// Generate tokens using cryptographic randomness
function generateToken(): string {
  return generateVerificationToken().substring(0, 40);
}

function generateId(): string {
  return generateUniqueId('sub');
}

/**
 * Subscribe an email address
 */
export async function subscribe(
  email: unknown,
  options: PreferenceInput = {}
): Promise<{ success: boolean; message: string }> {
  // Validate email
  // Domain labels exclude '.', so the pattern cannot backtrack polynomially.
  const emailRegex = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
  if (typeof email !== 'string' || email.length > 254 || !emailRegex.test(email)) {
    return { success: false, message: 'Invalid email address' };
  }

  const preferences = parsePreferences(options);
  if (!preferences.ok) {
    return { success: false, message: preferences.message };
  }

  // Check if already subscribed
  const existing = await findSubscriberByEmail(email);
  if (existing) {
    const sentAt = Date.parse(existing.verificationSentAt ?? '') || 0;
    if (existing.verified || Date.now() - sentAt < RESEND_AFTER_MS) {
      return { success: false, message: 'Email already subscribed' };
    }
    // Never confirmed: the first e-mail got lost, or could not be sent
    return requestVerification({ ...existing, verificationToken: generateToken() });
  }

  const subscriber: Subscriber = {
    id: generateId(),
    email,
    frequency: preferences.value.frequency || 'daily',
    categories: preferences.value.categories || [],
    sources: preferences.value.sources || [],
    verified: false, // Require email verification
    createdAt: new Date().toISOString(),
    unsubscribeToken: generateToken(),
    verificationToken: generateToken(),
  };

  return requestVerification(subscriber);
}

/** Store the subscriber and e-mail them their confirmation link. */
async function requestVerification(
  subscriber: Subscriber,
): Promise<{ success: boolean; message: string }> {
  await saveSubscriber(subscriber);
  const sent = await sendVerificationEmail(subscriber, subscriber.verificationToken ?? '');
  if (!sent) {
    return {
      success: true,
      message:
        'Your address is saved, but the confirmation email could not be sent. Subscribe again later to get it.',
    };
  }
  await saveSubscriber({ ...subscriber, verificationSentAt: new Date().toISOString() });

  // Tokens reach the subscriber only through their inbox. Returning them here
  // would let anyone confirm an address they do not control.
  return {
    success: true,
    message: 'Subscribed successfully. Please check your email to verify.',
  };
}

/**
 * Send verification email using configured provider
 */
async function sendVerificationEmail(subscriber: Subscriber, token: string): Promise<boolean> {
  const verifyUrl = `${SITE_URL}/api/newsletter?action=verify&token=${token}`;
  
  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Verify Your Email</title>
</head>
<body style="margin: 0; padding: 20px; background-color: #f5f5f5; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; border-radius: 8px; overflow: hidden;">
    <div style="padding: 32px; background: #000000; text-align: center;">
      <h1 style="margin: 0; color: #ffffff; font-size: 24px;">📰 Crypto Vision News</h1>
    </div>
    <div style="padding: 32px;">
      <h2 style="margin: 0 0 16px; color: #1a1a1a;">Verify Your Email</h2>
      <p style="color: #666; line-height: 1.6;">
        Thanks for subscribing to the ${escapeHtml(subscriber.frequency)} crypto news digest! 
        Click the button below to verify your email address and start receiving updates.
      </p>
      <div style="text-align: center; margin: 32px 0;">
        <a href="${verifyUrl}" style="display: inline-block; padding: 12px 32px; background-color: #000000; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600;">
          Verify Email
        </a>
      </div>
      <p style="color: #999; font-size: 12px;">
        If you didn't subscribe to Crypto Vision News, you can safely ignore this email.
      </p>
    </div>
  </div>
</body>
</html>
  `.trim();

  const text = `
Verify Your Email - Crypto Vision News

Thanks for subscribing to the ${subscriber.frequency} crypto news digest!
Click the link below to verify your email address:

${verifyUrl}

If you didn't subscribe, you can safely ignore this email.
  `.trim();

  // Try different email providers in order
  const sent = await sendEmail({
    to: subscriber.email,
    subject: 'Verify Your Email - Crypto Vision News',
    html,
    text,
  });

  if (!sent) {
    console.warn('Failed to send verification email to subscriber', logSafe(subscriber.id));
  }
  return sent;
}

/**
 * Send email using configured provider (Resend, SendGrid, or Postmark)
 */
async function sendEmail(email: DigestEmail): Promise<boolean> {
  // Try Resend first
  if (process.env.RESEND_API_KEY) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: process.env.EMAIL_FROM || 'noreply@cryptocurrency.cv',
          to: email.to,
          subject: email.subject,
          html: email.html,
          text: email.text,
        }),
      });
      if (response.ok) return true;
    } catch (error) {
      console.error('Resend error:', error);
    }
  }

  // Try SendGrid
  if (process.env.SENDGRID_API_KEY) {
    try {
      const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${process.env.SENDGRID_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: email.to }] }],
          from: { email: process.env.EMAIL_FROM || 'noreply@cryptocurrency.cv' },
          subject: email.subject,
          content: [
            { type: 'text/plain', value: email.text },
            { type: 'text/html', value: email.html },
          ],
        }),
      });
      if (response.ok) return true;
    } catch (error) {
      console.error('SendGrid error:', error);
    }
  }

  // Try Postmark
  if (process.env.POSTMARK_API_KEY) {
    try {
      const response = await fetch('https://api.postmarkapp.com/email', {
        method: 'POST',
        headers: {
          'X-Postmark-Server-Token': process.env.POSTMARK_API_KEY,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          From: process.env.EMAIL_FROM || 'noreply@cryptocurrency.cv',
          To: email.to,
          Subject: email.subject,
          HtmlBody: email.html,
          TextBody: email.text,
        }),
      });
      if (response.ok) return true;
    } catch (error) {
      console.error('Postmark error:', error);
    }
  }

  // No email provider configured - log warning
  console.warn('No email provider configured. Set RESEND_API_KEY, SENDGRID_API_KEY, or POSTMARK_API_KEY');
  return false;
}

/**
 * Verify email subscription
 */
export async function verifySubscription(token: unknown): Promise<{ success: boolean; message: string }> {
  const subscriber = await findSubscriberByToken(token, 'verification');
  
  if (!subscriber) {
    return { success: false, message: 'Invalid verification token' };
  }

  subscriber.verified = true;
  subscriber.verificationToken = undefined; // Clear verification token after use
  await saveSubscriber(subscriber);

  return { success: true, message: 'Email verified successfully' };
}

/**
 * Unsubscribe
 */
export async function unsubscribe(token: unknown): Promise<{ success: boolean; message: string }> {
  const subscriber = await findSubscriberByToken(token, 'unsubscribe');
  
  if (!subscriber) {
    return { success: false, message: 'Invalid unsubscribe token' };
  }

  await deleteSubscriberById(subscriber.id);
  return { success: true, message: 'Unsubscribed successfully' };
}

/**
 * Update subscription preferences
 */
export async function updatePreferences(
  token: unknown,
  options: PreferenceInput
): Promise<{ success: boolean; message: string }> {
  const preferences = parsePreferences(options);
  if (!preferences.ok) {
    return { success: false, message: preferences.message };
  }

  const subscriber = await findSubscriberByToken(token, 'unsubscribe');

  if (!subscriber) {
    return { success: false, message: 'Invalid token' };
  }

  Object.assign(subscriber, preferences.value);

  await saveSubscriber(subscriber);
  return { success: true, message: 'Preferences updated' };
}

/**
 * Get subscribers by frequency
 */
export async function getSubscribersByFrequency(frequency: 'daily' | 'weekly' | 'breaking'): Promise<Subscriber[]> {
  const all = await getAllSubscribers();
  return all.filter(s => s.verified && s.frequency === frequency);
}

/**
 * Generate digest email HTML
 */
export function generateDigestHtml(
  articles: Array<{ title: string; link: string; source: string; description?: string; timeAgo: string }>,
  subscriber: Subscriber
): string {
  const articlesList = articles
    .map(
      (a) => `
      <tr>
        <td style="padding: 16px 0; border-bottom: 1px solid #eee;">
          <a href="${escapeHtml(safeEmailLink(a.link))}" style="color: #1a1a1a; text-decoration: none; font-weight: 600; font-size: 16px;">
            ${escapeHtml(a.title)}
          </a>
          <p style="margin: 8px 0 0; color: #666; font-size: 14px;">
            ${escapeHtml(a.description || '')}
          </p>
          <p style="margin: 8px 0 0; color: #999; font-size: 12px;">
            ${escapeHtml(a.source)} • ${escapeHtml(a.timeAgo)}
          </p>
        </td>
      </tr>
    `
    )
    .join('');

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Crypto News Digest</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f5f5f5; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width: 600px; margin: 0 auto; background-color: #ffffff;">
    <!-- Header -->
    <tr>
      <td style="padding: 32px; background: #000000; text-align: center;">
        <h1 style="margin: 0; color: #000; font-size: 24px;">📰 Crypto News Digest</h1>
        <p style="margin: 8px 0 0; color: #333; font-size: 14px;">Your ${escapeHtml(subscriber.frequency)} crypto news summary</p>
      </td>
    </tr>
    
    <!-- Content -->
    <tr>
      <td style="padding: 24px;">
        <table width="100%" cellpadding="0" cellspacing="0">
          ${articlesList}
        </table>
      </td>
    </tr>
    
    <!-- Footer -->
    <tr>
      <td style="padding: 24px; background-color: #f9f9f9; text-align: center; border-top: 1px solid #eee;">
        <p style="margin: 0; color: #666; font-size: 12px;">
          You're receiving this because you subscribed to Crypto Vision News.
        </p>
        <p style="margin: 8px 0 0;">
          <a href="https://cryptocurrency.cv/unsubscribe?token=${subscriber.unsubscribeToken}" 
             style="color: #999; font-size: 12px;">
            Unsubscribe
          </a>
          •
          <a href="https://cryptocurrency.cv/preferences?token=${subscriber.unsubscribeToken}" 
             style="color: #999; font-size: 12px;">
            Update Preferences
          </a>
        </p>
      </td>
    </tr>
  </table>
</body>
</html>
  `;
}

/**
 * Generate plain text version
 */
export function generateDigestText(
  articles: Array<{ title: string; link: string; source: string; timeAgo: string }>,
  subscriber: Subscriber
): string {
  const articlesList = articles
    .map((a) => `• ${a.title}\n  ${a.source} • ${a.timeAgo}\n  ${a.link}`)
    .join('\n\n');

  return `
CRYPTO NEWS DIGEST
Your ${subscriber.frequency} crypto news summary

${articlesList}

---
Unsubscribe: https://cryptocurrency.cv/unsubscribe?token=${subscriber.unsubscribeToken}
Update Preferences: https://cryptocurrency.cv/preferences?token=${subscriber.unsubscribeToken}
  `.trim();
}

/**
 * Send email via Resend
 */
export async function sendViaResend(email: DigestEmail): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error('RESEND_API_KEY not configured');
    return false;
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: 'Crypto News <digest@cryptocurrency.cv>',
        to: email.to,
        subject: email.subject,
        html: email.html,
        text: email.text,
      }),
    });

    return response.ok;
  } catch (error) {
    console.error('Resend error:', error);
    return false;
  }
}

/**
 * Send email via SendGrid
 */
export async function sendViaSendGrid(email: DigestEmail): Promise<boolean> {
  const apiKey = process.env.SENDGRID_API_KEY;
  if (!apiKey) {
    console.error('SENDGRID_API_KEY not configured');
    return false;
  }

  try {
    const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: email.to }] }],
        from: { email: 'digest@cryptocurrency.cv', name: 'Crypto News' },
        subject: email.subject,
        content: [
          { type: 'text/plain', value: email.text },
          { type: 'text/html', value: email.html },
        ],
      }),
    });

    return response.ok;
  } catch (error) {
    console.error('SendGrid error:', error);
    return false;
  }
}

/**
 * Get subscriber stats
 */
export async function getSubscriberStats(): Promise<{
  total: number;
  verified: number;
  byFrequency: Record<string, number>;
}> {
  const all = await getAllSubscribers();
  
  return {
    total: all.length,
    verified: all.filter(s => s.verified).length,
    byFrequency: {
      daily: all.filter(s => s.frequency === 'daily').length,
      weekly: all.filter(s => s.frequency === 'weekly').length,
      breaking: all.filter(s => s.frequency === 'breaking').length,
    },
  };
}
