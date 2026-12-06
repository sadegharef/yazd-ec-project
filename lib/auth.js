import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'ec_session';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function getSessionSecret() {
  return process.env.SESSION_SECRET || 'yazd-ec-dev-secret-change-in-prod';
}

/**
 * Convert Persian (۰-۹) and Arabic-Indic (٠-٩) digits to ASCII 0-9.
 */
export function normalizeDigits(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/[\u06F0-\u06F9]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
}

/**
 * Normalize Arabic yeh/kaf characters to standard Persian letters and collapse extra spaces.
 */
export function normalizePersian(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/\u064A/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeUsername(value) {
  return normalizeDigits(normalizePersian(value)).trim().toLowerCase();
}

export function hashPassword(password) {
  const passwordSalt = crypto.randomBytes(16).toString('hex');
  const passwordHash = crypto.scryptSync(String(password), passwordSalt, 64).toString('hex');
  return { passwordSalt, passwordHash };
}

export function verifyPassword(password, salt, expectedHash) {
  if (!password || !salt || !expectedHash) return false;
  try {
    const derived = crypto.scryptSync(String(password), String(salt), 64);
    const expected = Buffer.from(String(expectedHash), 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function signSessionToken({ uid, role, exp }) {
  const payload = {
    uid,
    role,
    exp: exp || Date.now() + SESSION_TTL_MS
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const encodedPayload = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    if (!payload || typeof payload.uid !== 'string' || typeof payload.exp !== 'number') {
      return null;
    }
    if (payload.exp <= Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(req) {
  const raw = req?.headers?.cookie;
  const cookies = {};
  if (!raw || typeof raw !== 'string') return cookies;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

export function getSessionFromRequest(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE_NAME];
  return verifySessionToken(token);
}

export function isHttpsRequest(req) {
  const xfProto = req?.headers?.['x-forwarded-proto'];
  if (typeof xfProto === 'string' && xfProto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  return Boolean(process.env.VERCEL || req?.socket?.encrypted);
}

export function buildSessionCookie(token, req) {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`;
}

export function buildClearSessionCookie(req) {
  const secure = isHttpsRequest(req) ? '; Secure' : '';
  return `${SESSION_COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`;
}

/**
 * Strip secret password fields and optionally redact unpublished grades for students.
 */
export function sanitizeUser(user, { redactUnpublishedGrade = false } = {}) {
  if (!user) return null;
  const { passwordHash, passwordSalt, ...safe } = user;
  if (redactUnpublishedGrade && safe.role === 'student' && safe.evaluation && !safe.evaluation.published) {
    return {
      ...safe,
      evaluation: {
        criteriaScores: {},
        milestonePenalty: safe.evaluation.milestonePenalty || 0,
        bonusScore: 0,
        finalScoreOverride: null,
        computedFinalScore: null,
        coreScore: null,
        finalScore: null,
        published: false,
        overallNote: '',
        gradedBy: null,
        gradedByName: null,
        gradedAt: null
      }
    };
  }
  return safe;
}
