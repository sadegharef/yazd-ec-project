import { normalizeDigits, normalizePersian } from './auth.js';

function unescapeIcsText(text) {
  if (!text) return '';
  return String(text)
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

/**
 * Parse an ICS DTSTART/DTEND property value + params into an ISO-8601 UTC timestamp.
 */
function parseIcsDateTime(rawValue, params = {}) {
  if (!rawValue) return null;
  const val = rawValue.trim();

  // VALUE=DATE or YYYYMMDD
  if (params.VALUE === 'DATE' || /^\d{8}$/.test(val)) {
    const m = val.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (!m) return null;
    const [, y, mo, d] = m;
    const iso = `${y}-${mo}-${d}T09:00:00+03:30`;
    const dt = new Date(iso);
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }

  // YYYYMMDDTHHMMSS(Z?)
  const m = val.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i);
  if (!m) {
    const fallback = new Date(val);
    return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
  }

  const [, y, mo, d, hh, mm, ss, zFlag] = m;
  if (zFlag) {
    return new Date(`${y}-${mo}-${d}T${hh}:${mm}:${ss}Z`).toISOString();
  }

  const tzid = (params.TZID || '').toLowerCase();
  if (tzid === 'utc' || tzid === 'etc/utc' || tzid === 'gmt') {
    return new Date(`${y}-${mo}-${d}T${hh}:${mm}:${ss}Z`).toISOString();
  }

  // Default & Asia/Tehran -> +03:30
  return new Date(`${y}-${mo}-${d}T${hh}:${mm}:${ss}+03:30`).toISOString();
}

function parsePropertyLine(line) {
  const colonIdx = line.indexOf(':');
  if (colonIdx <= 0) return null;
  const left = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);
  const parts = left.split(';');
  const name = parts[0].trim().toUpperCase();
  const params = {};
  for (let i = 1; i < parts.length; i += 1) {
    const eqIdx = parts[i].indexOf('=');
    if (eqIdx > 0) {
      const pKey = parts[i].slice(0, eqIdx).trim().toUpperCase();
      const pVal = parts[i].slice(eqIdx + 1).trim().replace(/^"|"$/g, '');
      params[pKey] = pVal;
    }
  }
  return { name, params, value };
}

/**
 * Parse RFC 5545 ICS string into raw event objects.
 */
export function parseIcs(icsText) {
  if (!icsText || typeof icsText !== 'string') return [];

  // RFC 5545 line unfolding
  const unfolded = icsText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '');
  const lines = unfolded.split('\n');

  const events = [];
  let current = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.toUpperCase() === 'BEGIN:VEVENT') {
      current = {
        uid: '',
        summary: '',
        description: '',
        location: '',
        startAt: null,
        endAt: null,
        attendees: [],
        rawUrl: ''
      };
      continue;
    }

    if (line.toUpperCase() === 'END:VEVENT') {
      if (current && current.startAt) {
        if (!current.endAt) {
          current.endAt = new Date(new Date(current.startAt).getTime() + 30 * 60 * 1000).toISOString();
        }
        events.push(current);
      }
      current = null;
      continue;
    }

    if (!current) continue;

    const prop = parsePropertyLine(line);
    if (!prop) continue;

    switch (prop.name) {
      case 'UID':
        current.uid = unescapeIcsText(prop.value);
        break;
      case 'SUMMARY':
        current.summary = unescapeIcsText(prop.value);
        break;
      case 'DESCRIPTION':
        current.description = unescapeIcsText(prop.value);
        break;
      case 'LOCATION':
        current.location = unescapeIcsText(prop.value);
        break;
      case 'URL':
        current.rawUrl = unescapeIcsText(prop.value);
        break;
      case 'X-GOOGLE-CONFERENCE':
        if (!current.rawUrl) current.rawUrl = unescapeIcsText(prop.value);
        break;
      case 'DTSTART':
        current.startAt = parseIcsDateTime(prop.value, prop.params);
        break;
      case 'DTEND':
        current.endAt = parseIcsDateTime(prop.value, prop.params);
        break;
      case 'ATTENDEE': {
        const cn = prop.params.CN ? unescapeIcsText(prop.params.CN) : '';
        const mailto = prop.value.replace(/^mailto:/i, '').trim();
        const combined = [cn, mailto].filter(Boolean).join(' ');
        if (combined) current.attendees.push(combined);
        break;
      }
      default:
        break;
    }
  }

  return events;
}

/**
 * Fetch events from Google Calendar REST v3 API using a public API key.
 */
export async function fetchGoogleCalendarApiEvents(calendarId, apiKey) {
  if (!calendarId || !apiKey) {
    throw new Error('شناسه تقویم یا کلید API گوگل تنظیم نشده است.');
  }
  const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
    calendarId
  )}/events?singleEvents=true&orderBy=startTime&key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(url, {
    headers: { Accept: 'application/json' }
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`خطای دریافت از Google Calendar API (${res.status}): ${errText}`);
  }
  const data = await res.json();
  const items = Array.isArray(data.items) ? data.items : [];

  return items
    .map((item) => {
      const startRaw = item.start?.dateTime || (item.start?.date ? `${item.start.date}T09:00:00+03:30` : null);
      const endRaw = item.end?.dateTime || (item.end?.date ? `${item.end.date}T09:30:00+03:30` : null);
      if (!startRaw) return null;
      const startAt = new Date(startRaw).toISOString();
      const endAt = endRaw
        ? new Date(endRaw).toISOString()
        : new Date(new Date(startAt).getTime() + 30 * 60 * 1000).toISOString();
      const attendees = Array.isArray(item.attendees)
        ? item.attendees.map((a) => [a.displayName, a.email].filter(Boolean).join(' ')).filter(Boolean)
        : [];
      return {
        uid: item.id || '',
        summary: item.summary || '',
        description: item.description || '',
        location: item.location || '',
        startAt,
        endAt,
        attendees,
        rawUrl: item.hangoutLink || ''
      };
    })
    .filter(Boolean);
}

export function extractMeetingUrl(...texts) {
  for (const text of texts) {
    if (!text) continue;
    const match = String(text).match(/https?:\/\/[^\s<>"')]+/i);
    if (match) return match[0];
  }
  return '';
}

export function detectPhaseFromText(text) {
  const norm = normalizeDigits(normalizePersian(text)).toLowerCase();
  if (/(?:فاز\s*4|فاز\s*چهارم|phase\s*4|p4\b)/.test(norm)) return 4;
  if (/(?:فاز\s*3|فاز\s*سوم|phase\s*3|p3\b)/.test(norm)) return 3;
  if (/(?:فاز\s*2|فاز\s*دوم|phase\s*2|p2\b)/.test(norm)) return 2;
  if (/(?:فاز\s*1|فاز\s*اول|phase\s*1|p1\b)/.test(norm)) return 1;
  return 1;
}

export function detectModeFromText(text, meetingUrl = '') {
  const norm = normalizeDigits(normalizePersian(text)).toLowerCase();
  const urlLower = String(meetingUrl || '').toLowerCase();

  if (norm.includes('alocome') || norm.includes('الوکام') || urlLower.includes('alocome')) {
    return 'online_alocome';
  }
  if (
    norm.includes('meet.google.com') ||
    norm.includes('گوگل میت') ||
    norm.includes('google meet') ||
    urlLower.includes('meet.google.com')
  ) {
    return 'online_meet';
  }
  if (norm.includes('حضوری') || norm.includes('دانشکده') || norm.includes('اتاق') || norm.includes('کلاس')) {
    return 'in_person';
  }
  return 'online_meet';
}

/**
 * Match a raw ICS/Google event against the list of students, detect phase, mode, and URL.
 */
export function matchEventToStudent(rawEvent, users, source = 'ics') {
  const students = (users || []).filter((u) => u.role === 'student');
  const combinedRaw = [
    rawEvent.summary,
    rawEvent.description,
    rawEvent.location,
    ...(rawEvent.attendees || [])
  ]
    .filter(Boolean)
    .join(' ');

  const haystack = normalizeDigits(normalizePersian(combinedRaw)).toLowerCase();

  let matchedStudent = null;
  for (const stu of students) {
    const sid = normalizeDigits(stu.studentId || '').toLowerCase();
    const email = String(stu.email || '').toLowerCase();
    const fullName = normalizePersian(`${stu.firstName} ${stu.lastName}`).toLowerCase();
    const reversedName = normalizePersian(`${stu.lastName} ${stu.firstName}`).toLowerCase();

    if (
      (sid && haystack.includes(sid)) ||
      (email && haystack.includes(email)) ||
      (fullName && haystack.includes(fullName)) ||
      (reversedName && haystack.includes(reversedName))
    ) {
      matchedStudent = stu;
      break;
    }
  }

  const meetingUrl = extractMeetingUrl(rawEvent.rawUrl, rawEvent.location, rawEvent.description, rawEvent.summary);
  const phase = detectPhaseFromText(`${rawEvent.summary || ''} ${rawEvent.description || ''}`);
  const mode = detectModeFromText(combinedRaw, meetingUrl);
  const now = new Date().toISOString();

  return {
    id: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    externalUid: rawEvent.uid || null,
    source,
    title: rawEvent.summary || 'جلسه ارائه پروژه',
    phase,
    matchedUserId: matchedStudent ? matchedStudent.id : null,
    studentId: matchedStudent ? matchedStudent.studentId : null,
    studentName: matchedStudent ? `${matchedStudent.firstName} ${matchedStudent.lastName}` : null,
    startAt: rawEvent.startAt,
    endAt: rawEvent.endAt,
    mode,
    location: rawEvent.location || '',
    meetingUrl,
    note: rawEvent.description || '',
    createdAt: now,
    updatedAt: now
  };
}
