import {
  buildClearSessionCookie,
  buildSessionCookie,
  getSessionFromRequest,
  hashPassword,
  normalizeDigits,
  normalizePersian,
  normalizeUsername,
  sanitizeUser,
  signSessionToken,
  verifyPassword
} from './auth.js';
import {
  detectExplicitPhaseFromText,
  detectPhaseFromWindows,
  fetchGoogleCalendarApiEvents,
  inferPhaseWindows,
  matchEventToStudent,
  parseIcs
} from './ics-parser.js';
import {
  createInstructorRecord,
  createStudentRecord,
  getDefaultRubric
} from './seed.js';
import { getStorageInfo, readAll, writeAll, writeCollection } from './store.js';

const MAX_BODY_BYTES = 5 * 1024 * 1024;
const VALID_DELIVERY_STATUSES = new Set(['pending', 'submitted', 'late', 'missed']);
const VALID_CALENDAR_MODES = new Set(['in_person', 'online_meet', 'online_alocome']);
const VALID_PRIORITIES = new Set(['important', 'deadline', 'normal']);

function sendJson(res, status, data, extraHeaders = {}) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  };
  res.writeHead(status, headers);
  res.end(JSON.stringify(data));
}

function sendError(res, status, error, message) {
  return sendJson(res, status, { ok: false, error, message });
}

async function parseJsonBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      if (!req.body.trim()) return {};
      try {
        return JSON.parse(req.body);
      } catch {
        throw Object.assign(new Error('فرمت JSON نامعتبر است.'), { statusCode: 400, code: 'INVALID_JSON' });
      }
    }
    if (typeof req.body === 'object') {
      return req.body;
    }
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('حجم درخواست بیش از حد مجاز است.'), { statusCode: 413, code: 'PAYLOAD_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('فرمت JSON نامعتبر است.'), { statusCode: 400, code: 'INVALID_JSON' }));
      }
    });
    req.on('error', (err) => reject(err));
  });
}

function isValidHttpUrl(value) {
  if (value === undefined || value === null || String(value).trim() === '') return true;
  try {
    const parsed = new URL(String(value).trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function fullName(user) {
  return `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || user?.username || '';
}

function clampNumber(val, min, max) {
  const num = Number(val);
  if (!Number.isFinite(num)) return min;
  return Number(Math.min(max, Math.max(min, num)).toFixed(2));
}

function sortRubric(rubric) {
  return [...(rubric || [])].sort((a, b) => (a.order || 0) - (b.order || 0));
}

function sortAnnouncements(announcements, viewerId) {
  return [...(announcements || [])]
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    })
    .map((ann) => ({
      ...ann,
      isRead: viewerId ? Array.isArray(ann.readBy) && ann.readBy.includes(viewerId) : false
    }));
}

function sortEvents(events) {
  return [...(events || [])].sort(
    (a, b) => new Date(a.startAt || 0).getTime() - new Date(b.startAt || 0).getTime()
  );
}

function appendActivity(data, { type, userId = null, actorId = null, actorName = '', phase = 0, summary = '' }) {
  const entry = {
    id: `act_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    type,
    userId,
    actorId,
    actorName,
    phase: Number(phase) || 0,
    summary,
    createdAt: new Date().toISOString()
  };
  data.activities = [entry, ...(data.activities || [])].slice(0, 1000);
  return entry;
}

export function recalculateEvaluation(student, rubric) {
  const deliveries = student.phaseDeliveries || {};
  let missedCount = 0;
  for (const p of ['1', '2', '3']) {
    if (deliveries[p]?.status === 'missed') {
      missedCount += 1;
    }
  }
  const milestonePenalty = Number((missedCount * 0.5).toFixed(2));
  const currentEval = student.evaluation || {};
  const criteriaScores = currentEval.criteriaScores || {};

  let coreScore = 0;
  let rubricBonusScore = 0;
  const normalizedCriteriaScores = {};

  for (const item of rubric || []) {
    const entry = criteriaScores[item.id];
    if (entry && entry.score !== undefined && entry.score !== null && entry.score !== '') {
      const score = clampNumber(entry.score, 0, Number(item.maxScore || 0));
      normalizedCriteriaScores[item.id] = {
        score,
        note: String(entry.note || '').trim()
      };
      if (item.isBonus) {
        rubricBonusScore += score;
      } else {
        coreScore += score;
      }
    }
  }

  coreScore = Number(coreScore.toFixed(2));
  rubricBonusScore = Number(rubricBonusScore.toFixed(2));

  const bonusScore =
    rubricBonusScore > 0
      ? rubricBonusScore
      : clampNumber(currentEval.bonusScore || 0, 0, 2);

  const computedFinalScore = Number(
    (Math.max(0, coreScore - milestonePenalty) + bonusScore).toFixed(2)
  );

  const hasOverride =
    currentEval.finalScoreOverride !== null &&
    currentEval.finalScoreOverride !== undefined &&
    currentEval.finalScoreOverride !== '' &&
    Number.isFinite(Number(currentEval.finalScoreOverride));

  const finalScoreOverride = hasOverride
    ? Number(Number(currentEval.finalScoreOverride).toFixed(2))
    : null;

  const finalScore = hasOverride ? finalScoreOverride : computedFinalScore;

  student.evaluation = {
    criteriaScores: normalizedCriteriaScores,
    milestonePenalty,
    bonusScore,
    finalScoreOverride,
    coreScore,
    computedFinalScore,
    finalScore,
    published: Boolean(currentEval.published),
    overallNote: String(currentEval.overallNote || '').trim(),
    gradedBy: currentEval.gradedBy || null,
    gradedByName: currentEval.gradedByName || null,
    gradedAt: currentEval.gradedAt || null
  };

  return student.evaluation;
}

function findStudent(data, idOrStudentId) {
  const needle = normalizeDigits(idOrStudentId).trim();
  return (data.users || []).find(
    (u) => u.role === 'student' && (u.id === idOrStudentId || u.studentId === needle)
  );
}

function buildInstructorStats(data) {
  const students = (data.users || []).filter((u) => u.role === 'student');
  const totalStudents = students.length;
  let submittedSelfEvalCount = 0;
  let publishedGradesCount = 0;
  let gradedSum = 0;
  let gradedCount = 0;
  let deliveredCount = 0;

  const phaseDeliveryCounts = {
    1: { pending: 0, submitted: 0, late: 0, missed: 0 },
    2: { pending: 0, submitted: 0, late: 0, missed: 0 },
    3: { pending: 0, submitted: 0, late: 0, missed: 0 },
    4: { pending: 0, submitted: 0, late: 0, missed: 0 }
  };

  for (const stu of students) {
    if (stu.selfEvaluation?.submittedAt) submittedSelfEvalCount += 1;
    if (stu.evaluation?.published) publishedGradesCount += 1;
    if (stu.evaluation?.gradedAt && typeof stu.evaluation?.finalScore === 'number') {
      gradedSum += stu.evaluation.finalScore;
      gradedCount += 1;
    }
    for (const p of [1, 2, 3, 4]) {
      const status = stu.phaseDeliveries?.[p]?.status || 'pending';
      if (phaseDeliveryCounts[p][status] !== undefined) {
        phaseDeliveryCounts[p][status] += 1;
      }
      if (status === 'submitted' || status === 'late') {
        deliveredCount += 1;
      }
    }
  }

  const nowMs = Date.now();
  const upcomingEventsCount = (data.calendarEvents || []).filter(
    (evt) => new Date(evt.startAt || 0).getTime() >= nowMs
  ).length;

  return {
    totalStudents,
    submittedSelfEvalCount,
    publishedGradesCount,
    averageScore: gradedCount > 0 ? Number((gradedSum / gradedCount).toFixed(2)) : 0,
    upcomingEventsCount,
    phaseDeliveryCounts,
    deliveryRatePercent:
      totalStudents > 0 ? Math.round((deliveredCount / (totalStudents * 4)) * 100) : 0
  };
}

function parseTermBounds(calendarConfig) {
  const startStr = calendarConfig?.termStartDate ? String(calendarConfig.termStartDate).trim() : '';
  const endStr = calendarConfig?.termEndDate ? String(calendarConfig.termEndDate).trim() : '';
  const startMs = /^\d{4}-\d{2}-\d{2}$/.test(startStr)
    ? Date.parse(`${startStr}T00:00:00+03:30`)
    : null;
  const endMs = /^\d{4}-\d{2}-\d{2}$/.test(endStr)
    ? Date.parse(`${endStr}T23:59:59.999+03:30`)
    : null;
  return {
    startMs: Number.isFinite(startMs) ? startMs : null,
    endMs: Number.isFinite(endMs) ? endMs : null
  };
}

function isWithinTermRange(startAt, bounds) {
  if (bounds.startMs === null && bounds.endMs === null) return true;
  const ts = Date.parse(startAt || '');
  if (!Number.isFinite(ts)) return false;
  if (bounds.startMs !== null && ts < bounds.startMs) return false;
  if (bounds.endMs !== null && ts > bounds.endMs) return false;
  return true;
}

function getVisibleCalendarEvents(data) {
  const bounds = parseTermBounds(data.calendarConfig);
  const filtered = (data.calendarEvents || []).filter(
    (e) => e.source === 'manual' || isWithinTermRange(e.startAt, bounds)
  );
  return sortEvents(filtered);
}

function isOpenAvailableSlot(ev) {
  return Boolean(ev && !ev.matchedUserId && (ev.isAvailableSlot || ev.source === 'manual'));
}

function sanitizeEventForStudent(ev, currentUserId) {
  if (ev.matchedUserId && ev.matchedUserId === currentUserId) {
    return {
      ...ev,
      isMine: true,
      isAvailable: false,
      isBooked: true
    };
  }
  if (isOpenAvailableSlot(ev)) {
    return {
      id: ev.id,
      phase: ev.phase,
      startAt: ev.startAt,
      endAt: ev.endAt,
      mode: ev.mode,
      location: ev.location || '',
      title: ev.title || `تایم خالی ارائه — فاز ${ev.phase}`,
      note: ev.note || '',
      isMine: false,
      isAvailable: true,
      isBooked: false,
      matchedUserId: null,
      studentId: null,
      studentName: null
    };
  }
  return {
    id: ev.id,
    phase: ev.phase,
    startAt: ev.startAt,
    endAt: ev.endAt,
    mode: ev.mode,
    title: 'زمان رزروشده',
    location: '',
    meetingUrl: '',
    note: '',
    isMine: false,
    isAvailable: false,
    isBooked: true,
    matchedUserId: null,
    studentId: null,
    studentName: null
  };
}

function getStudentCalendarEvents(data, currentUserId) {
  return getVisibleCalendarEvents(data)
    .filter((e) => Boolean(e.matchedUserId) || isOpenAvailableSlot(e))
    .map((e) => sanitizeEventForStudent(e, currentUserId));
}

function mergeImportedCalendarEvents(data, rawEvents, source) {
  const now = new Date().toISOString();
  const bounds = parseTermBounds(data.calendarConfig);
  const ignoredSet = new Set(
    Array.isArray(data.calendarConfig?.ignoredExternalUids)
      ? data.calendarConfig.ignoredExternalUids
      : []
  );

  let added = 0;
  let updated = 0;
  let matched = 0;
  let unmatched = 0;
  let skippedOutOfRange = 0;
  let skippedIgnored = 0;
  const importedEvents = [];

  const eligibleRaw = [];
  for (const raw of rawEvents) {
    if (!isWithinTermRange(raw.startAt, bounds)) {
      skippedOutOfRange += 1;
      continue;
    }
    if (raw.uid && ignoredSet.has(raw.uid)) {
      skippedIgnored += 1;
      continue;
    }
    eligibleRaw.push(raw);
  }

  const phaseWindows = inferPhaseWindows(eligibleRaw, data.calendarConfig);

  for (const raw of eligibleRaw) {
    const candidate = matchEventToStudent(raw, data.users, source, phaseWindows);
    if (candidate.externalUid && ignoredSet.has(candidate.externalUid)) {
      skippedIgnored += 1;
      continue;
    }

    if (candidate.matchedUserId) matched += 1;
    else unmatched += 1;

    const existing = candidate.externalUid
      ? (data.calendarEvents || []).find((e) => e.externalUid && e.externalUid === candidate.externalUid)
      : null;

    if (existing) {
      existing.title = candidate.title;
      existing.startAt = candidate.startAt;
      existing.endAt = candidate.endAt;
      existing.location = candidate.location;
      existing.meetingUrl = candidate.meetingUrl || existing.meetingUrl;
      existing.note = candidate.note;
      if (!existing.manuallyAssigned) {
        existing.phase = candidate.phase;
        existing.mode = candidate.mode;
        existing.matchedUserId = candidate.matchedUserId;
        existing.studentId = candidate.studentId;
        existing.studentName = candidate.studentName;
      }
      existing.updatedAt = now;
      updated += 1;
      importedEvents.push(existing);
    } else {
      data.calendarEvents.push(candidate);
      added += 1;
      importedEvents.push(candidate);
    }
  }

  const report = {
    totalParsed: rawEvents.length,
    added,
    updated,
    matched,
    unmatched,
    skippedOutOfRange,
    skippedIgnored
  };
  data.calendarConfig = {
    ...data.calendarConfig,
    phaseWindows: phaseWindows || data.calendarConfig?.phaseWindows || null,
    lastSyncAt: now,
    lastSyncReport: report
  };

  return { report, importedEvents };
}

export async function handleApiRequest(req, res) {
  try {
    const method = (req.method || 'GET').toUpperCase();
    const urlObj = new URL(req.url || '/', 'http://localhost');
    const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';

    if (method === 'OPTIONS') {
      res.writeHead(204, { Allow: 'GET,POST,PUT,DELETE,OPTIONS' });
      res.end();
      return;
    }

    // 1. Health Check
    if (method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        status: 'ok',
        storageInfo: getStorageInfo(),
        timestamp: new Date().toISOString()
      });
    }

    // 1b. Public Course & Term Info (for login page & unauthenticated display)
    if (method === 'GET' && pathname === '/api/course-info') {
      const data = await readAll();
      return sendJson(res, 200, {
        ok: true,
        courseInfo: data.courseInfo
      });
    }

    // 2. Auth Login (no signup exists)
    if (method === 'POST' && pathname === '/api/auth/login') {
      const body = await parseJsonBody(req);
      const rawUsername = body.username ?? '';
      const password = String(body.password ?? '');
      const cleanUsername = normalizeUsername(rawUsername);

      if (!cleanUsername || !password) {
        return sendError(res, 400, 'MISSING_CREDENTIALS', 'نام کاربری و کلمه عبور الزامی است.');
      }

      const data = await readAll();
      const user = (data.users || []).find(
        (u) =>
          u.username.toLowerCase() === cleanUsername ||
          (u.studentId && normalizeDigits(u.studentId) === cleanUsername)
      );

      if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
        return sendError(res, 401, 'INVALID_CREDENTIALS', 'نام کاربری یا کلمه عبور اشتباه است.');
      }

      const token = signSessionToken({ uid: user.id, role: user.role });
      const cookie = buildSessionCookie(token, req);

      return sendJson(
        res,
        200,
        {
          ok: true,
          user: sanitizeUser(user, { redactUnpublishedGrade: user.role === 'student' }),
          mustChangePassword: Boolean(user.mustChangePassword)
        },
        { 'Set-Cookie': cookie }
      );
    }

    // 3. Auth Logout
    if (method === 'POST' && pathname === '/api/auth/logout') {
      return sendJson(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': buildClearSessionCookie(req) }
      );
    }

    // Reject unknown /api/auth/* routes (e.g. /api/auth/register, /api/auth/signup) with 404 before auth gate
    if (
      pathname.startsWith('/api/auth/') &&
      pathname !== '/api/auth/me' &&
      pathname !== '/api/auth/change-password'
    ) {
      return sendError(res, 404, 'NOT_FOUND', 'مسیر درخواستی یافت نشد.');
    }

    // All routes below require valid session
    const session = getSessionFromRequest(req);
    if (!session) {
      return sendError(res, 401, 'UNAUTHORIZED', 'لطفاً وارد حساب کاربری خود شوید.');
    }

    const data = await readAll();
    const currentUser = (data.users || []).find((u) => u.id === session.uid);
    if (!currentUser) {
      return sendError(res, 401, 'UNAUTHORIZED', 'نشست کاربری معتبر نیست.');
    }

    // 4. Auth Me (allowed even if mustChangePassword is true)
    if (method === 'GET' && pathname === '/api/auth/me') {
      return sendJson(res, 200, {
        ok: true,
        user: sanitizeUser(currentUser, { redactUnpublishedGrade: currentUser.role === 'student' }),
        mustChangePassword: Boolean(currentUser.mustChangePassword),
        storageInfo: getStorageInfo()
      });
    }

    // 5. Auth Change Password (allowed when mustChangePassword is true)
    if (method === 'POST' && pathname === '/api/auth/change-password') {
      const body = await parseJsonBody(req);
      const currentPassword = String(body.currentPassword ?? '');
      const newPassword = String(body.newPassword ?? '');

      if (!currentPassword || !newPassword) {
        return sendError(res, 400, 'MISSING_PASSWORD', 'کلمه عبور فعلی و کلمه عبور جدید الزامی است.');
      }

      if (!verifyPassword(currentPassword, currentUser.passwordSalt, currentUser.passwordHash)) {
        return sendError(res, 400, 'INVALID_CURRENT_PASSWORD', 'کلمه عبور فعلی صحیح نیست.');
      }

      if (newPassword.length < 6) {
        return sendError(res, 400, 'WEAK_PASSWORD', 'کلمه عبور جدید باید حداقل ۶ کاراکتر باشد.');
      }

      if (newPassword === currentPassword) {
        return sendError(res, 400, 'SAME_PASSWORD', 'کلمه عبور جدید نباید با کلمه عبور فعلی یکسان باشد.');
      }

      if (
        currentUser.role === 'student' &&
        (newPassword === currentUser.studentId ||
          normalizeDigits(newPassword) === currentUser.studentId)
      ) {
        return sendError(
          res,
          400,
          'PASSWORD_MATCHES_STUDENT_ID',
          'کلمه عبور جدید نباید برابر با شماره دانشجویی باشد.'
        );
      }

      const { passwordSalt, passwordHash } = hashPassword(newPassword);
      currentUser.passwordSalt = passwordSalt;
      currentUser.passwordHash = passwordHash;
      currentUser.mustChangePassword = false;
      currentUser.updatedAt = new Date().toISOString();

      appendActivity(data, {
        type: 'password_changed',
        userId: currentUser.id,
        actorId: currentUser.id,
        actorName: fullName(currentUser),
        phase: 0,
        summary: 'کلمه عبور حساب کاربری تغییر یافت.'
      });

      await writeAll(data);
      const freshToken = signSessionToken({ uid: currentUser.id, role: currentUser.role });

      return sendJson(
        res,
        200,
        {
          ok: true,
          user: sanitizeUser(currentUser, { redactUnpublishedGrade: currentUser.role === 'student' }),
          mustChangePassword: false
        },
        { 'Set-Cookie': buildSessionCookie(freshToken, req) }
      );
    }

    // Mandatory password change gate for ALL other protected routes
    if (currentUser.mustChangePassword) {
      return sendError(
        res,
        403,
        'PASSWORD_CHANGE_REQUIRED',
        'لطفاً ابتدا کلمه عبور خود را تغییر دهید.'
      );
    }

    // 6. Shared Authenticated Endpoints
    if (method === 'GET' && pathname === '/api/rubric') {
      return sendJson(res, 200, { ok: true, rubric: sortRubric(data.rubric) });
    }

    if (method === 'GET' && pathname === '/api/announcements') {
      return sendJson(res, 200, {
        ok: true,
        announcements: sortAnnouncements(data.announcements, currentUser.id)
      });
    }

    const annReadMatch = pathname.match(/^\/api\/announcements\/([^/]+)\/read$/);
    if (method === 'POST' && annReadMatch) {
      const annId = decodeURIComponent(annReadMatch[1]);
      const ann = (data.announcements || []).find((a) => a.id === annId);
      if (!ann) {
        return sendError(res, 404, 'NOT_FOUND', 'اطلاعیه یافت نشد.');
      }
      if (!Array.isArray(ann.readBy)) ann.readBy = [];
      if (!ann.readBy.includes(currentUser.id)) {
        ann.readBy.push(currentUser.id);
        await writeCollection('announcements', data.announcements);
      }
      return sendJson(res, 200, {
        ok: true,
        announcement: { ...ann, isRead: true }
      });
    }

    if (method === 'GET' && pathname === '/api/calendar/events') {
      const phaseParam = urlObj.searchParams.get('phase');
      let events =
        currentUser.role === 'student'
          ? getStudentCalendarEvents(data, currentUser.id)
          : getVisibleCalendarEvents(data);
      if (phaseParam && phaseParam !== 'all' && phaseParam !== '0') {
        const phaseNum = Number(phaseParam);
        events = events.filter((e) => Number(e.phase) === phaseNum);
      }
      return sendJson(res, 200, {
        ok: true,
        events,
        calendarConfig: {
          appointmentBookingUrl: data.calendarConfig?.appointmentBookingUrl || '',
          lastSyncAt: data.calendarConfig?.lastSyncAt || null
        }
      });
    }

    // 7. Student Endpoints
    if (pathname.startsWith('/api/student')) {
      if (currentUser.role !== 'student') {
        return sendError(res, 403, 'FORBIDDEN', 'این مسیر مخصوص پنل دانشجو است.');
      }

      if (method === 'GET' && pathname === '/api/student/dashboard') {
        const announcements = sortAnnouncements(data.announcements, currentUser.id);
        const unreadAnnouncementsCount = announcements.filter((a) => !a.isRead).length;
        const comments = (data.comments || [])
          .filter((c) => c.studentUserId === currentUser.id)
          .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
        const activities = (data.activities || [])
          .filter((a) => a.userId === currentUser.id)
          .slice(0, 50);
        const allEvents = getStudentCalendarEvents(data, currentUser.id);
        const myEvents = allEvents.filter((e) => e.isMine);
        const availableSlots = allEvents.filter((e) => e.isAvailable);

        return sendJson(res, 200, {
          ok: true,
          user: sanitizeUser(currentUser, { redactUnpublishedGrade: true }),
          rubric: sortRubric(data.rubric),
          announcements,
          unreadAnnouncementsCount,
          comments,
          activities,
          myEvents,
          allEvents,
          availableSlots,
          calendarConfig: {
            appointmentBookingUrl: data.calendarConfig?.appointmentBookingUrl || '',
            lastSyncAt: data.calendarConfig?.lastSyncAt || null
          },
          courseInfo: data.courseInfo,
          storageInfo: getStorageInfo()
        });
      }

      if (method === 'PUT' && pathname === '/api/student/profile') {
        const body = await parseJsonBody(req);
        const projectInput = body.project && typeof body.project === 'object' ? body.project : {};

        if (!isValidHttpUrl(projectInput.githubUrl) || !isValidHttpUrl(projectInput.liveSiteUrl)) {
          return sendError(
            res,
            400,
            'INVALID_URL',
            'لینک مخزن GitHub و لینک وب‌سایت باید با http:// یا https:// شروع شوند.'
          );
        }

        if (body.firstName !== undefined) {
          const fn = normalizePersian(body.firstName);
          if (!fn) return sendError(res, 400, 'INVALID_NAME', 'نام نمی‌تواند خالی باشد.');
          currentUser.firstName = fn;
        }
        if (body.lastName !== undefined) {
          const ln = normalizePersian(body.lastName);
          if (!ln) return sendError(res, 400, 'INVALID_NAME', 'نام خانوادگی نمی‌تواند خالی باشد.');
          currentUser.lastName = ln;
        }
        if (body.email !== undefined) {
          const email = String(body.email || '').trim().toLowerCase();
          if (email && !email.includes('@')) {
            return sendError(res, 400, 'INVALID_EMAIL', 'فرمت ایمیل معتبر نیست.');
          }
          currentUser.email = email;
        }
        if (body.phone !== undefined) {
          currentUser.phone = normalizeDigits(body.phone).trim();
        }

        currentUser.project = {
          title:
            projectInput.title !== undefined
              ? normalizePersian(projectInput.title)
              : currentUser.project?.title || '',
          domain:
            projectInput.domain !== undefined
              ? normalizePersian(projectInput.domain)
              : currentUser.project?.domain || '',
          summary:
            projectInput.summary !== undefined
              ? String(projectInput.summary || '').trim()
              : currentUser.project?.summary || '',
          githubUrl:
            projectInput.githubUrl !== undefined
              ? String(projectInput.githubUrl || '').trim()
              : currentUser.project?.githubUrl || '',
          liveSiteUrl:
            projectInput.liveSiteUrl !== undefined
              ? String(projectInput.liveSiteUrl || '').trim()
              : currentUser.project?.liveSiteUrl || ''
        };
        currentUser.updatedAt = new Date().toISOString();

        appendActivity(data, {
          type: 'profile_updated',
          userId: currentUser.id,
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase: 0,
          summary: 'مشخصات و لینک‌های پروژه به‌روزرسانی شد.'
        });

        await writeAll(data);
        return sendJson(res, 200, {
          ok: true,
          user: sanitizeUser(currentUser, { redactUnpublishedGrade: true })
        });
      }

      if (method === 'PUT' && pathname === '/api/student/self-evaluation') {
        const body = await parseJsonBody(req);
        const itemsInput = body.items && typeof body.items === 'object' ? body.items : {};
        const submit = Boolean(body.submit || body.submitted);
        const now = new Date().toISOString();

        const normalizedItems = {};
        for (const criterion of data.rubric || []) {
          const rawItem = itemsInput[criterion.id];
          if (!rawItem || typeof rawItem !== 'object') continue;
          const score =
            rawItem.score !== undefined && rawItem.score !== null && rawItem.score !== ''
              ? clampNumber(rawItem.score, 0, Number(criterion.maxScore || 0))
              : 0;
          const validLevels = ['excellent', 'good', 'acceptable', 'needs_work', ''];
          const level = validLevels.includes(rawItem.level) ? rawItem.level : '';
          normalizedItems[criterion.id] = {
            score,
            level,
            metPass: Boolean(rawItem.metPass),
            note: String(rawItem.note || '').trim()
          };
        }

        currentUser.selfEvaluation = {
          items: normalizedItems,
          updatedAt: now,
          submittedAt: submit ? now : currentUser.selfEvaluation?.submittedAt || null
        };
        currentUser.updatedAt = now;

        appendActivity(data, {
          type: submit ? 'self_eval_submitted' : 'self_eval_saved',
          userId: currentUser.id,
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase: 0,
          summary: submit ? 'خودارزیابی روبریک ثبت نهایی شد.' : 'پیش‌نویس خودارزیابی ذخیره شد.'
        });

        await writeAll(data);
        return sendJson(res, 200, {
          ok: true,
          selfEvaluation: currentUser.selfEvaluation,
          user: sanitizeUser(currentUser, { redactUnpublishedGrade: true })
        });
      }

      // Student books an available presentation slot
      const bookMatch = pathname.match(/^\/api\/student\/calendar\/book\/([^/]+)$/);
      if (method === 'POST' && bookMatch) {
        const evtId = decodeURIComponent(bookMatch[1]);
        const evt = (data.calendarEvents || []).find((e) => e.id === evtId);
        if (!evt) {
          return sendError(res, 404, 'EVENT_NOT_FOUND', 'نوبت مورد نظر یافت نشد.');
        }
        if (!isOpenAvailableSlot(evt)) {
          return sendError(
            res,
            409,
            'SLOT_ALREADY_BOOKED',
            'این نوبت قبلاً توسط دانشجوی دیگری رزرو شده یا قابل رزرو نیست.'
          );
        }
        const alreadyPhase = (data.calendarEvents || []).find(
          (e) => e.matchedUserId === currentUser.id && Number(e.phase) === Number(evt.phase)
        );
        if (alreadyPhase) {
          return sendError(
            res,
            409,
            'PHASE_ALREADY_BOOKED',
            `شما قبلاً برای فاز ${evt.phase} یک نوبت رزرو کرده‌اید. برای تغییر زمان، ابتدا نوبت قبلی را لغو کنید.`
          );
        }

        const now = new Date().toISOString();
        evt.matchedUserId = currentUser.id;
        evt.studentId = currentUser.studentId;
        evt.studentName = fullName(currentUser);
        evt.bookedByStudent = true;
        evt.isAvailableSlot = false;
        evt.bookedAt = now;
        evt.updatedAt = now;
        evt.title = `ارائه فاز ${evt.phase} — ${fullName(currentUser)}`;

        appendActivity(data, {
          type: 'calendar_booked',
          userId: currentUser.id,
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase: Number(evt.phase || 1),
          summary: `نوبت ارائه فاز ${evt.phase} توسط دانشجو رزرو شد.`
        });

        await writeAll(data);
        return sendJson(res, 200, {
          ok: true,
          event: sanitizeEventForStudent(evt, currentUser.id)
        });
      }

      // Student cancels own booked slot (before 4-hour code freeze)
      const cancelMatch = pathname.match(/^\/api\/student\/calendar\/cancel\/([^/]+)$/);
      if (method === 'POST' && cancelMatch) {
        const evtId = decodeURIComponent(cancelMatch[1]);
        const evt = (data.calendarEvents || []).find((e) => e.id === evtId);
        if (!evt) {
          return sendError(res, 404, 'EVENT_NOT_FOUND', 'نوبت مورد نظر یافت نشد.');
        }
        if (evt.matchedUserId !== currentUser.id) {
          return sendError(res, 403, 'FORBIDDEN', 'شما فقط می‌توانید نوبت‌های خودتان را لغو کنید.');
        }

        const startMs = Date.parse(evt.startAt || '');
        if (Number.isFinite(startMs) && Date.now() > startMs - 4 * 60 * 60 * 1000) {
          return sendError(
            res,
            400,
            'FREEZE_WINDOW_ACTIVE',
            'به دلیل شروع بازه فریز ۴ ساعته کد، امکان لغو یا تغییر این نوبت وجود ندارد.'
          );
        }

        const now = new Date().toISOString();
        evt.matchedUserId = null;
        evt.studentId = null;
        evt.studentName = null;
        evt.bookedByStudent = false;
        evt.isAvailableSlot = true;
        evt.bookedAt = null;
        evt.updatedAt = now;
        evt.title = `تایم خالی ارائه — فاز ${evt.phase}`;

        appendActivity(data, {
          type: 'calendar_booking_cancelled',
          userId: currentUser.id,
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase: Number(evt.phase || 1),
          summary: `رزرو نوبت ارائه فاز ${evt.phase} توسط دانشجو لغو شد.`
        });

        await writeAll(data);
        return sendJson(res, 200, { ok: true });
      }

      return sendError(res, 404, 'NOT_FOUND', 'مسیر درخواستی یافت نشد.');
    }

    // 8. Instructor Endpoints
    if (pathname.startsWith('/api/instructor')) {
      if (currentUser.role !== 'instructor') {
        return sendError(
          res,
          403,
          'FORBIDDEN',
          'این بخش فقط برای استاد و دستیار تدریس قابل دسترسی است.'
        );
      }

      // Dashboard
      if (method === 'GET' && pathname === '/api/instructor/dashboard') {
        const students = (data.users || [])
          .filter((u) => u.role === 'student')
          .map((s) => sanitizeUser(s));
        const staff = (data.users || [])
          .filter((u) => u.role === 'instructor')
          .map((u) => sanitizeUser(u));

        return sendJson(res, 200, {
          ok: true,
          user: sanitizeUser(currentUser),
          storageInfo: getStorageInfo(),
          stats: buildInstructorStats(data),
          students,
          staff,
          rubric: sortRubric(data.rubric),
          announcements: sortAnnouncements(data.announcements, currentUser.id),
          comments: [...(data.comments || [])].sort(
            (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
          ),
          calendarEvents: getVisibleCalendarEvents(data),
          calendarConfig: data.calendarConfig,
          courseInfo: data.courseInfo,
          activities: (data.activities || []).slice(0, 100)
        });
      }

      // Course & Term Info update
      if (method === 'PUT' && pathname === '/api/instructor/course-info') {
        const body = await parseJsonBody(req);
        const cur = data.courseInfo || {};

        const courseTitle =
          body.courseTitle !== undefined
            ? normalizePersian(body.courseTitle)
            : String(cur.courseTitle || '').trim();
        if (!courseTitle) {
          return sendError(res, 400, 'INVALID_COURSE_TITLE', 'عنوان درس نمی‌تواند خالی باشد.');
        }

        const courseChannelUrl =
          body.courseChannelUrl !== undefined
            ? String(body.courseChannelUrl || '').trim()
            : String(cur.courseChannelUrl || '').trim();
        if (!isValidHttpUrl(courseChannelUrl)) {
          return sendError(
            res,
            400,
            'INVALID_URL',
            'لینک کانال یا سامانه درس باید با http:// یا https:// شروع شود.'
          );
        }

        const normalizeDateOpt = (val, fallback) => {
          if (val === undefined) return fallback ?? null;
          const s = String(val || '').trim();
          if (!s) return null;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return 'INVALID';
          return s;
        };

        const nextStart = normalizeDateOpt(body.termStartDate, cur.termStartDate);
        const nextEnd = normalizeDateOpt(body.termEndDate, cur.termEndDate);
        if (nextStart === 'INVALID' || nextEnd === 'INVALID') {
          return sendError(res, 400, 'INVALID_DATE', 'فرمت تاریخ شروع یا پایان ترم معتبر نیست.');
        }
        if (nextStart && nextEnd && nextStart > nextEnd) {
          return sendError(
            res,
            400,
            'INVALID_DATE_RANGE',
            'تاریخ شروع ترم نمی‌تواند از تاریخ پایان ترم بزرگ‌تر باشد.'
          );
        }

        const now = new Date().toISOString();
        data.courseInfo = {
          courseTitle,
          courseCode:
            body.courseCode !== undefined ? normalizeDigits(body.courseCode).trim() : String(cur.courseCode || ''),
          university:
            body.university !== undefined ? normalizePersian(body.university) : String(cur.university || ''),
          termTitle:
            body.termTitle !== undefined ? normalizePersian(body.termTitle) : String(cur.termTitle || ''),
          termStartDate: nextStart,
          termEndDate: nextEnd,
          instructorName:
            body.instructorName !== undefined ? normalizePersian(body.instructorName) : String(cur.instructorName || ''),
          taNames:
            body.taNames !== undefined ? normalizePersian(body.taNames) : String(cur.taNames || ''),
          classSchedule:
            body.classSchedule !== undefined ? normalizePersian(body.classSchedule) : String(cur.classSchedule || ''),
          courseChannelLabel:
            body.courseChannelLabel !== undefined
              ? normalizePersian(body.courseChannelLabel)
              : String(cur.courseChannelLabel || ''),
          courseChannelUrl,
          description:
            body.description !== undefined ? String(body.description || '').trim() : String(cur.description || ''),
          updatedAt: now
        };

        if (body.termStartDate !== undefined || body.termEndDate !== undefined) {
          data.calendarConfig = {
            ...data.calendarConfig,
            termStartDate: nextStart,
            termEndDate: nextEnd
          };
        }

        appendActivity(data, {
          type: 'course_info_updated',
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase: 0,
          summary: `مشخصات درس و ترم جاری (${data.courseInfo.termTitle || data.courseInfo.courseTitle}) به‌روزرسانی شد.`
        });

        await writeAll(data);
        return sendJson(res, 200, {
          ok: true,
          courseInfo: data.courseInfo,
          calendarConfig: data.calendarConfig
        });
      }

      // Batch phase delivery status update
      if (method === 'PUT' && pathname === '/api/instructor/phases/batch') {
        const body = await parseJsonBody(req);
        const updates = body.updates;
        if (!Array.isArray(updates) || updates.length === 0 || updates.length > 200) {
          return sendError(
            res,
            400,
            'INVALID_BATCH',
            'لیست تغییرات وضعیت فازها باید بین ۱ تا ۲۰۰ مورد باشد.'
          );
        }

        // Validate all items before mutating
        const resolvedItems = [];
        for (const item of updates) {
          if (!item || typeof item !== 'object') {
            return sendError(res, 400, 'INVALID_PAYLOAD', 'ساختار یکی از موارد نامعتبر است.');
          }
          const student = findStudent(data, item.studentId);
          if (!student) {
            return sendError(res, 404, 'STUDENT_NOT_FOUND', 'دانشجوی انتخاب‌شده یافت نشد.');
          }
          const p = String(item.phase);
          if (!['1', '2', '3', '4'].includes(p)) {
            return sendError(res, 400, 'INVALID_PHASE', 'شماره فاز باید بین ۱ تا ۴ باشد.');
          }
          if (!VALID_DELIVERY_STATUSES.has(item.status)) {
            return sendError(res, 400, 'INVALID_STATUS', `وضعیت فاز ${p} نامعتبر است.`);
          }
          resolvedItems.push({ student, phase: p, status: item.status, note: item.note });
        }

        const now = new Date().toISOString();
        const touchedMap = new Map();
        const phasesSet = new Set();

        for (const entry of resolvedItems) {
          const { student, phase, status, note } = entry;
          if (!student.phaseDeliveries || typeof student.phaseDeliveries !== 'object') {
            student.phaseDeliveries = {};
          }
          const existingNote = student.phaseDeliveries[phase]?.note || '';
          student.phaseDeliveries[phase] = {
            status,
            note: note !== undefined ? String(note).trim() : existingNote,
            updatedAt: now
          };
          student.updatedAt = now;
          touchedMap.set(student.id, student);
          phasesSet.add(Number(phase));
        }

        const touchedStudents = Array.from(touchedMap.values());
        for (const stu of touchedStudents) {
          recalculateEvaluation(stu, data.rubric);
        }

        const singlePhase = phasesSet.size === 1 ? Array.from(phasesSet)[0] : 0;
        appendActivity(data, {
          type: 'phases_batch_updated',
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase: singlePhase,
          summary: `وضعیت ارائه ${touchedStudents.length} دانشجو${singlePhase ? ` در فاز ${singlePhase}` : ''} به‌صورت گروهی ثبت شد.`
        });

        await writeAll(data);
        return sendJson(res, 200, {
          ok: true,
          updatedCount: touchedStudents.length,
          students: touchedStudents.map((s) => sanitizeUser(s))
        });
      }

      // Rubric update & reset
      if (method === 'PUT' && pathname === '/api/instructor/rubric') {
        const body = await parseJsonBody(req);
        const list = Array.isArray(body) ? body : body.rubric;
        if (!Array.isArray(list) || list.length === 0) {
          return sendError(res, 400, 'INVALID_RUBRIC', 'لیست معیارهای روبریک نمی‌تواند خالی باشد.');
        }

        const sanitizedRubric = list.map((item, idx) => {
          const phase = Math.min(4, Math.max(1, Number(item.phase) || 1));
          const maxScore = Math.max(0, Number(Number(item.maxScore ?? 0).toFixed(2)));
          const passThreshold = Math.min(
            maxScore,
            Math.max(0, Number(Number(item.passThreshold ?? 0).toFixed(2)))
          );
          const levels = item.levels && typeof item.levels === 'object' ? item.levels : {};
          return {
            id:
              item.id && String(item.id).trim()
                ? String(item.id).trim()
                : `rub_${Date.now().toString(36)}_${idx + 1}`,
            phase,
            order: idx + 1,
            title: normalizePersian(item.title || `معیار ${idx + 1}`),
            source: normalizePersian(item.source || ''),
            maxScore,
            passThreshold,
            passCriteria: String(item.passCriteria || '').trim(),
            isBonus: Boolean(item.isBonus),
            levels: {
              excellent: String(levels.excellent || '').trim(),
              good: String(levels.good || '').trim(),
              acceptable: String(levels.acceptable || '').trim(),
              needs_work: String(levels.needs_work || '').trim()
            }
          };
        });

        data.rubric = sanitizedRubric;
        for (const stu of data.users || []) {
          if (stu.role === 'student') {
            recalculateEvaluation(stu, data.rubric);
          }
        }

        appendActivity(data, {
          type: 'rubric_updated',
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase: 0,
          summary: `ماتریس روبریک با ${sanitizedRubric.length} معیار به‌روزرسانی شد.`
        });

        await writeAll(data);
        return sendJson(res, 200, { ok: true, rubric: sortRubric(data.rubric) });
      }

      if (method === 'POST' && pathname === '/api/instructor/rubric/reset') {
        data.rubric = getDefaultRubric();
        for (const stu of data.users || []) {
          if (stu.role === 'student') {
            recalculateEvaluation(stu, data.rubric);
          }
        }
        appendActivity(data, {
          type: 'rubric_reset',
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase: 0,
          summary: 'ماتریس روبریک به حالت پیش‌فرض درس بازگردانی شد.'
        });
        await writeAll(data);
        return sendJson(res, 200, { ok: true, rubric: sortRubric(data.rubric) });
      }

      // Students list & create
      if (method === 'GET' && pathname === '/api/instructor/students') {
        const students = (data.users || [])
          .filter((u) => u.role === 'student')
          .map((s) => sanitizeUser(s));
        return sendJson(res, 200, { ok: true, students });
      }

      if (method === 'POST' && pathname === '/api/instructor/students') {
        const body = await parseJsonBody(req);
        const firstName = normalizePersian(body.firstName);
        const lastName = normalizePersian(body.lastName);
        const studentId = normalizeDigits(body.studentId).trim();
        const email = body.email ? String(body.email).trim().toLowerCase() : '';

        if (!firstName || !lastName || !studentId) {
          return sendError(
            res,
            400,
            'MISSING_FIELDS',
            'نام، نام خانوادگی و شماره دانشجویی الزامی هستند.'
          );
        }

        const duplicate = (data.users || []).find(
          (u) =>
            u.username.toLowerCase() === studentId.toLowerCase() ||
            (u.studentId && normalizeDigits(u.studentId) === studentId)
        );
        if (duplicate) {
          return sendError(
            res,
            409,
            'DUPLICATE_STUDENT_ID',
            'این شماره دانشجویی قبلاً در سامانه ثبت شده است.'
          );
        }

        const newStudent = createStudentRecord({
          firstName,
          lastName,
          studentId,
          email
        });
        data.users.push(newStudent);

        appendActivity(data, {
          type: 'student_created',
          userId: newStudent.id,
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase: 0,
          summary: `دانشجو ${firstName} ${lastName} (${studentId}) به سامانه اضافه شد.`
        });

        await writeAll(data);
        return sendJson(res, 201, { ok: true, student: sanitizeUser(newStudent) });
      }

      // Student sub-routes
      const studentSubMatch = pathname.match(
        /^\/api\/instructor\/students\/([^/]+)(?:\/(reset-password|phases|grade|comments))?$/
      );
      if (studentSubMatch) {
        const targetId = decodeURIComponent(studentSubMatch[1]);
        const subAction = studentSubMatch[2] || '';
        const student = findStudent(data, targetId);

        if (!student) {
          return sendError(res, 404, 'STUDENT_NOT_FOUND', 'دانشجو یافت نشد.');
        }

        if (!subAction && method === 'GET') {
          const comments = (data.comments || [])
            .filter((c) => c.studentUserId === student.id)
            .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
          const activities = (data.activities || [])
            .filter((a) => a.userId === student.id)
            .slice(0, 50);
          const events = sortEvents(
            (data.calendarEvents || []).filter((e) => e.matchedUserId === student.id)
          );
          return sendJson(res, 200, {
            ok: true,
            student: sanitizeUser(student),
            comments,
            activities,
            events
          });
        }

        if (!subAction && method === 'PUT') {
          const body = await parseJsonBody(req);
          if (body.firstName !== undefined) {
            const fn = normalizePersian(body.firstName);
            if (!fn) return sendError(res, 400, 'INVALID_NAME', 'نام نمی‌تواند خالی باشد.');
            student.firstName = fn;
          }
          if (body.lastName !== undefined) {
            const ln = normalizePersian(body.lastName);
            if (!ln) return sendError(res, 400, 'INVALID_NAME', 'نام خانوادگی نمی‌تواند خالی باشد.');
            student.lastName = ln;
          }
          if (body.email !== undefined) {
            student.email = String(body.email || '').trim().toLowerCase();
          }
          if (body.phone !== undefined) {
            student.phone = normalizeDigits(body.phone).trim();
          }
          if (body.project && typeof body.project === 'object') {
            if (!isValidHttpUrl(body.project.githubUrl) || !isValidHttpUrl(body.project.liveSiteUrl)) {
              return sendError(
                res,
                400,
                'INVALID_URL',
                'لینک‌های پروژه باید با http:// یا https:// شروع شوند.'
              );
            }
            student.project = {
              title:
                body.project.title !== undefined
                  ? normalizePersian(body.project.title)
                  : student.project?.title || '',
              domain:
                body.project.domain !== undefined
                  ? normalizePersian(body.project.domain)
                  : student.project?.domain || '',
              summary:
                body.project.summary !== undefined
                  ? String(body.project.summary || '').trim()
                  : student.project?.summary || '',
              githubUrl:
                body.project.githubUrl !== undefined
                  ? String(body.project.githubUrl || '').trim()
                  : student.project?.githubUrl || '',
              liveSiteUrl:
                body.project.liveSiteUrl !== undefined
                  ? String(body.project.liveSiteUrl || '').trim()
                  : student.project?.liveSiteUrl || ''
            };
          }
          student.updatedAt = new Date().toISOString();
          await writeCollection('users', data.users);
          return sendJson(res, 200, { ok: true, student: sanitizeUser(student) });
        }

        if (!subAction && method === 'DELETE') {
          data.users = (data.users || []).filter((u) => u.id !== student.id);
          data.comments = (data.comments || []).filter((c) => c.studentUserId !== student.id);
          data.calendarEvents = (data.calendarEvents || []).map((e) =>
            e.matchedUserId === student.id
              ? { ...e, matchedUserId: null, studentId: null, studentName: null }
              : e
          );
          appendActivity(data, {
            type: 'student_deleted',
            actorId: currentUser.id,
            actorName: fullName(currentUser),
            phase: 0,
            summary: `پرونده دانشجو ${fullName(student)} (${student.studentId}) حذف شد.`
          });
          await writeAll(data);
          return sendJson(res, 200, { ok: true });
        }

        if (subAction === 'reset-password' && method === 'POST') {
          const { passwordSalt, passwordHash } = hashPassword(student.studentId);
          student.passwordSalt = passwordSalt;
          student.passwordHash = passwordHash;
          student.mustChangePassword = true;
          student.updatedAt = new Date().toISOString();

          appendActivity(data, {
            type: 'password_reset',
            userId: student.id,
            actorId: currentUser.id,
            actorName: fullName(currentUser),
            phase: 0,
            summary: `کلمه عبور ${fullName(student)} به شماره دانشجویی بازنشانی شد.`
          });

          await writeAll(data);
          return sendJson(res, 200, {
            ok: true,
            student: sanitizeUser(student),
            message: 'کلمه عبور دانشجو به شماره دانشجویی بازنشانی شد.'
          });
        }

        if (subAction === 'phases' && method === 'PUT') {
          const body = await parseJsonBody(req);
          const now = new Date().toISOString();
          if (!student.phaseDeliveries || typeof student.phaseDeliveries !== 'object') {
            student.phaseDeliveries = {};
          }

          if (body.phaseDeliveries && typeof body.phaseDeliveries === 'object') {
            for (const p of ['1', '2', '3', '4']) {
              const incoming = body.phaseDeliveries[p];
              if (!incoming) continue;
              if (!VALID_DELIVERY_STATUSES.has(incoming.status)) {
                return sendError(res, 400, 'INVALID_STATUS', `وضعیت فاز ${p} نامعتبر است.`);
              }
              student.phaseDeliveries[p] = {
                status: incoming.status,
                note: String(incoming.note ?? '').trim(),
                updatedAt: now
              };
            }
          } else if (body.phase !== undefined) {
            const p = String(body.phase);
            if (!['1', '2', '3', '4'].includes(p)) {
              return sendError(res, 400, 'INVALID_PHASE', 'شماره فاز باید بین ۱ تا ۴ باشد.');
            }
            if (!VALID_DELIVERY_STATUSES.has(body.status)) {
              return sendError(res, 400, 'INVALID_STATUS', 'وضعیت تحویل نامعتبر است.');
            }
            student.phaseDeliveries[p] = {
              status: body.status,
              note: String(body.note ?? '').trim(),
              updatedAt: now
            };
          } else {
            return sendError(res, 400, 'INVALID_PAYLOAD', 'اطلاعات وضعیت فازها ارسال نشده است.');
          }

          student.updatedAt = now;
          recalculateEvaluation(student, data.rubric);

          appendActivity(data, {
            type: 'phases_updated',
            userId: student.id,
            actorId: currentUser.id,
            actorName: fullName(currentUser),
            phase: Number(body.phase) || 0,
            summary: `وضعیت تحویل فازهای ${fullName(student)} به‌روزرسانی شد (کسر تاخیر فازهای ۱ تا ۳: ${student.evaluation.milestonePenalty}).`
          });

          await writeAll(data);
          return sendJson(res, 200, {
            ok: true,
            student: sanitizeUser(student),
            phaseDeliveries: student.phaseDeliveries,
            evaluation: student.evaluation
          });
        }

        if (subAction === 'grade' && method === 'PUT') {
          const body = await parseJsonBody(req);
          const now = new Date().toISOString();
          const wasPublished = Boolean(student.evaluation?.published);

          student.evaluation = {
            ...(student.evaluation || {}),
            criteriaScores:
              body.criteriaScores && typeof body.criteriaScores === 'object'
                ? body.criteriaScores
                : student.evaluation?.criteriaScores || {},
            bonusScore:
              body.bonusScore !== undefined ? body.bonusScore : student.evaluation?.bonusScore || 0,
            finalScoreOverride:
              body.finalScoreOverride !== undefined
                ? body.finalScoreOverride
                : student.evaluation?.finalScoreOverride ?? null,
            overallNote:
              body.overallNote !== undefined
                ? String(body.overallNote || '').trim()
                : student.evaluation?.overallNote || '',
            published:
              body.published !== undefined
                ? Boolean(body.published)
                : Boolean(student.evaluation?.published),
            gradedBy: currentUser.id,
            gradedByName: fullName(currentUser),
            gradedAt: now
          };

          recalculateEvaluation(student, data.rubric);
          student.updatedAt = now;

          const nowPublished = Boolean(student.evaluation.published);
          appendActivity(data, {
            type: nowPublished && !wasPublished ? 'grade_published' : 'grade_updated',
            userId: student.id,
            actorId: currentUser.id,
            actorName: fullName(currentUser),
            phase: 4,
            summary: nowPublished
              ? `نمره نهایی ${fullName(student)} (${student.evaluation.finalScore}) ثبت و منتشر شد.`
              : `ارزیابی ${fullName(student)} ذخیره شد (هنوز منتشر نشده).`
          });

          await writeAll(data);
          return sendJson(res, 200, {
            ok: true,
            student: sanitizeUser(student),
            evaluation: student.evaluation
          });
        }

        if (subAction === 'comments' && method === 'POST') {
          const body = await parseJsonBody(req);
          const text = String(body.text ?? body.content ?? '').trim();
          const phase = Math.min(4, Math.max(0, Number(body.phase) || 0));
          if (!text) {
            return sendError(res, 400, 'EMPTY_COMMENT', 'متن کامنت نمی‌تواند خالی باشد.');
          }
          const now = new Date().toISOString();
          const comment = {
            id: `cmt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
            studentUserId: student.id,
            authorId: currentUser.id,
            authorName: fullName(currentUser),
            authorRoleTitle: currentUser.title || 'استاد درس',
            phase,
            text,
            createdAt: now,
            updatedAt: now
          };
          data.comments.unshift(comment);

          appendActivity(data, {
            type: 'comment_added',
            userId: student.id,
            actorId: currentUser.id,
            actorName: fullName(currentUser),
            phase,
            summary: `بازخورد جدید برای ${fullName(student)} ثبت شد.`
          });

          await writeAll(data);
          return sendJson(res, 201, { ok: true, comment });
        }
      }

      // Comments edit/delete
      const commentMatch = pathname.match(/^\/api\/instructor\/comments\/([^/]+)$/);
      if (commentMatch) {
        const commentId = decodeURIComponent(commentMatch[1]);
        const idx = (data.comments || []).findIndex((c) => c.id === commentId);
        if (idx === -1) {
          return sendError(res, 404, 'COMMENT_NOT_FOUND', 'کامنت یافت نشد.');
        }

        if (method === 'PUT') {
          const body = await parseJsonBody(req);
          const text = body.text !== undefined ? String(body.text).trim() : data.comments[idx].text;
          if (!text) {
            return sendError(res, 400, 'EMPTY_COMMENT', 'متن کامنت نمی‌تواند خالی باشد.');
          }
          if (body.phase !== undefined) {
            data.comments[idx].phase = Math.min(4, Math.max(0, Number(body.phase) || 0));
          }
          data.comments[idx].text = text;
          data.comments[idx].updatedAt = new Date().toISOString();
          await writeCollection('comments', data.comments);
          return sendJson(res, 200, { ok: true, comment: data.comments[idx] });
        }

        if (method === 'DELETE') {
          data.comments.splice(idx, 1);
          await writeCollection('comments', data.comments);
          return sendJson(res, 200, { ok: true });
        }
      }

      // Staff add
      if (method === 'POST' && pathname === '/api/instructor/staff') {
        const body = await parseJsonBody(req);
        const username = normalizeUsername(body.username);
        const firstName = normalizePersian(body.firstName);
        const lastName = normalizePersian(body.lastName);
        const title = normalizePersian(body.title || 'دستیار تدریس');
        const email = String(body.email || '').trim().toLowerCase();
        const password = body.password ? String(body.password) : '';

        if (!username || !firstName || !lastName) {
          return sendError(
            res,
            400,
            'MISSING_FIELDS',
            'نام کاربری، نام و نام خانوادگی الزامی هستند.'
          );
        }

        const exists = (data.users || []).find((u) => u.username.toLowerCase() === username);
        if (exists) {
          return sendError(res, 409, 'DUPLICATE_USERNAME', 'این نام کاربری قبلاً ثبت شده است.');
        }

        const hasCustomStrongPassword = password.length >= 6 && password !== username;
        const staff = createInstructorRecord({
          username,
          firstName,
          lastName,
          title,
          email,
          password: hasCustomStrongPassword ? password : username,
          mustChangePassword: !hasCustomStrongPassword
        });

        data.users.push(staff);
        appendActivity(data, {
          type: 'staff_added',
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase: 0,
          summary: `${firstName} ${lastName} (${title}) به کادر آموزشی اضافه شد.`
        });
        await writeAll(data);
        return sendJson(res, 201, { ok: true, staff: sanitizeUser(staff) });
      }

      // Announcements CRUD
      if (method === 'POST' && pathname === '/api/instructor/announcements') {
        const body = await parseJsonBody(req);
        const title = normalizePersian(body.title);
        const content = String(body.content || '').trim();
        const phase = Math.min(4, Math.max(0, Number(body.phase) || 0));
        const priority = VALID_PRIORITIES.has(body.priority) ? body.priority : 'normal';
        const pinned = Boolean(body.pinned);
        const dueDate = body.dueDate ? String(body.dueDate).trim() : null;

        if (!title || !content) {
          return sendError(res, 400, 'MISSING_FIELDS', 'عنوان و متن اطلاعیه الزامی هستند.');
        }

        const now = new Date().toISOString();
        const ann = {
          id: `ann_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          phase,
          priority,
          pinned,
          title,
          content,
          dueDate,
          authorId: currentUser.id,
          authorName: fullName(currentUser),
          readBy: [currentUser.id],
          createdAt: now,
          updatedAt: now
        };
        data.announcements.unshift(ann);

        appendActivity(data, {
          type: 'announcement_created',
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase,
          summary: `اطلاعیه جدید «${title}» منتشر شد.`
        });

        await writeAll(data);
        return sendJson(res, 201, { ok: true, announcement: { ...ann, isRead: true } });
      }

      const annMatch = pathname.match(/^\/api\/instructor\/announcements\/([^/]+)$/);
      if (annMatch) {
        const annId = decodeURIComponent(annMatch[1]);
        const idx = (data.announcements || []).findIndex((a) => a.id === annId);
        if (idx === -1) {
          return sendError(res, 404, 'ANNOUNCEMENT_NOT_FOUND', 'اطلاعیه یافت نشد.');
        }

        if (method === 'PUT') {
          const body = await parseJsonBody(req);
          const ann = data.announcements[idx];
          if (body.title !== undefined) {
            const title = normalizePersian(body.title);
            if (!title) return sendError(res, 400, 'EMPTY_TITLE', 'عنوان نمی‌تواند خالی باشد.');
            ann.title = title;
          }
          if (body.content !== undefined) {
            const content = String(body.content).trim();
            if (!content) return sendError(res, 400, 'EMPTY_CONTENT', 'متن نمی‌تواند خالی باشد.');
            ann.content = content;
          }
          if (body.phase !== undefined) {
            ann.phase = Math.min(4, Math.max(0, Number(body.phase) || 0));
          }
          if (body.priority !== undefined && VALID_PRIORITIES.has(body.priority)) {
            ann.priority = body.priority;
          }
          if (body.pinned !== undefined) {
            ann.pinned = Boolean(body.pinned);
          }
          if (body.dueDate !== undefined) {
            ann.dueDate = body.dueDate ? String(body.dueDate).trim() : null;
          }
          ann.updatedAt = new Date().toISOString();
          await writeCollection('announcements', data.announcements);
          return sendJson(res, 200, {
            ok: true,
            announcement: {
              ...ann,
              isRead: Array.isArray(ann.readBy) && ann.readBy.includes(currentUser.id)
            }
          });
        }

        if (method === 'DELETE') {
          data.announcements.splice(idx, 1);
          await writeCollection('announcements', data.announcements);
          return sendJson(res, 200, { ok: true });
        }
      }

      // Calendar config
      if (method === 'GET' && pathname === '/api/instructor/calendar/config') {
        return sendJson(res, 200, { ok: true, calendarConfig: data.calendarConfig });
      }

      if (method === 'PUT' && pathname === '/api/instructor/calendar/config') {
        const body = await parseJsonBody(req);
        if (
          !isValidHttpUrl(body.icsUrl) ||
          !isValidHttpUrl(body.appointmentBookingUrl)
        ) {
          return sendError(
            res,
            400,
            'INVALID_URL',
            'لینک‌های تقویم باید با http:// یا https:// شروع شوند.'
          );
        }

        const normalizeDateOpt = (val, fallback) => {
          if (val === undefined) return fallback ?? null;
          const s = String(val || '').trim();
          if (!s) return null;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return 'INVALID';
          return s;
        };

        const nextStart = normalizeDateOpt(body.termStartDate, data.calendarConfig?.termStartDate);
        const nextEnd = normalizeDateOpt(body.termEndDate, data.calendarConfig?.termEndDate);
        if (nextStart === 'INVALID' || nextEnd === 'INVALID') {
          return sendError(res, 400, 'INVALID_DATE', 'فرمت تاریخ شروع یا پایان ترم معتبر نیست.');
        }
        if (nextStart && nextEnd && nextStart > nextEnd) {
          return sendError(
            res,
            400,
            'INVALID_DATE_RANGE',
            'تاریخ شروع ترم نمی‌تواند از تاریخ پایان ترم بزرگ‌تر باشد.'
          );
        }

        const currentIgnored = Array.isArray(data.calendarConfig?.ignoredExternalUids)
          ? data.calendarConfig.ignoredExternalUids
          : [];
        const nextIgnored = body.clearIgnored ? [] : currentIgnored;

        let nextPhaseWindows = data.calendarConfig?.phaseWindows || null;
        let nextLocked = Boolean(data.calendarConfig?.phaseWindowsLocked);
        let phaseWindowsUpdated = false;

        if (body.phaseWindows === null) {
          nextPhaseWindows = null;
          nextLocked = false;
          phaseWindowsUpdated = true;
        } else if (body.phaseWindows && typeof body.phaseWindows === 'object') {
          const parsedWindows = {};
          for (const p of [1, 2, 3, 4]) {
            const win = body.phaseWindows[p] || body.phaseWindows[String(p)];
            if (win && (win.start || win.end)) {
              const ws = normalizeDateOpt(win.start, null);
              const we = normalizeDateOpt(win.end, null);
              if (ws === 'INVALID' || we === 'INVALID' || !ws || !we || ws > we) {
                return sendError(
                  res,
                  400,
                  'INVALID_PHASE_WINDOW',
                  `بازه زمانی فاز ${p} معتبر نیست.`
                );
              }
              parsedWindows[p] = { start: ws, end: we };
            }
          }
          nextPhaseWindows = Object.keys(parsedWindows).length ? parsedWindows : null;
          nextLocked = body.phaseWindowsLocked !== undefined ? Boolean(body.phaseWindowsLocked) : Boolean(nextPhaseWindows);
          phaseWindowsUpdated = true;
        } else if (body.phaseWindowsLocked !== undefined) {
          nextLocked = Boolean(body.phaseWindowsLocked);
        }

        data.calendarConfig = {
          ...data.calendarConfig,
          icsUrl: body.icsUrl !== undefined ? String(body.icsUrl || '').trim() : data.calendarConfig.icsUrl,
          calendarId:
            body.calendarId !== undefined
              ? String(body.calendarId || '').trim()
              : data.calendarConfig.calendarId,
          appointmentBookingUrl:
            body.appointmentBookingUrl !== undefined
              ? String(body.appointmentBookingUrl || '').trim()
              : data.calendarConfig.appointmentBookingUrl,
          termStartDate: nextStart,
          termEndDate: nextEnd,
          phaseWindows: nextPhaseWindows,
          phaseWindowsLocked: nextLocked,
          ignoredExternalUids: nextIgnored,
          hasApiKey: Boolean(process.env.GOOGLE_CALENDAR_API_KEY)
        };

        const termDatesChanged =
          body.termStartDate !== undefined || body.termEndDate !== undefined;
        if (termDatesChanged) {
          data.courseInfo = {
            ...(data.courseInfo || {}),
            termStartDate: nextStart,
            termEndDate: nextEnd
          };
        }

        if (phaseWindowsUpdated && nextPhaseWindows) {
          for (const ev of data.calendarEvents || []) {
            if (ev.source === 'manual' || ev.manuallyAssigned) continue;
            const explicit = detectExplicitPhaseFromText(`${ev.title || ''} ${ev.note || ''}`);
            if (explicit) continue;
            const wp = detectPhaseFromWindows(ev.startAt, nextPhaseWindows);
            if (wp) {
              ev.phase = wp;
              ev.updatedAt = new Date().toISOString();
            }
          }
          await writeAll(data);
        } else if (termDatesChanged) {
          await writeAll(data);
        } else {
          await writeCollection('calendarConfig', data.calendarConfig);
        }

        return sendJson(res, 200, { ok: true, calendarConfig: data.calendarConfig });
      }

      // Calendar Sync (ICS URL or Google Calendar API)
      if (method === 'POST' && pathname === '/api/instructor/calendar/sync') {
        const body = await parseJsonBody(req);
        const icsUrl = String(
          body.icsUrl || data.calendarConfig?.icsUrl || process.env.GOOGLE_CALENDAR_ICS_URL || ''
        ).trim();
        const calendarId = String(
          body.calendarId || data.calendarConfig?.calendarId || process.env.GOOGLE_CALENDAR_ID || ''
        ).trim();
        const apiKey = process.env.GOOGLE_CALENDAR_API_KEY || '';

        let rawEvents = [];
        let source = 'ics';

        if (icsUrl) {
          if (!isValidHttpUrl(icsUrl)) {
            return sendError(res, 400, 'INVALID_URL', 'آدرس ICS معتبر نیست.');
          }
          const resp = await fetch(icsUrl);
          if (!resp.ok) {
            return sendError(
              res,
              502,
              'ICS_FETCH_FAILED',
              `دریافت فایل ICS از Google Calendar با خطای ${resp.status} مواجه شد.`
            );
          }
          const icsText = await resp.text();
          rawEvents = parseIcs(icsText);
          source = 'ics';
        } else if (calendarId && apiKey) {
          rawEvents = await fetchGoogleCalendarApiEvents(calendarId, apiKey);
          source = 'google_api';
        } else {
          return sendError(
            res,
            400,
            'CALENDAR_NOT_CONFIGURED',
            'ابتدا لینک ICS تقویم گوگل یا شناسه تقویم همراه با کلید API را تنظیم کنید.'
          );
        }

        const { report, importedEvents } = mergeImportedCalendarEvents(data, rawEvents, source);
        appendActivity(data, {
          type: 'calendar_synced',
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase: 0,
          summary: `همگام‌سازی تقویم انجام شد: ${report.totalParsed} رویداد بررسی و ${report.matched} مورد به دانشجویان متصل شد.`
        });

        await writeAll(data);
        return sendJson(res, 200, {
          ok: true,
          report,
          events: getVisibleCalendarEvents(data),
          importedEvents,
          calendarConfig: data.calendarConfig
        });
      }

      // Calendar Import raw ICS string
      if (method === 'POST' && pathname === '/api/instructor/calendar/import-ics') {
        const body = await parseJsonBody(req);
        const icsText = String(body.icsText ?? body.content ?? '').trim();
        if (!icsText) {
          return sendError(res, 400, 'EMPTY_ICS', 'محتوای فایل ICS ارسال نشده است.');
        }
        const rawEvents = parseIcs(icsText);
        const { report, importedEvents } = mergeImportedCalendarEvents(data, rawEvents, 'ics_upload');

        appendActivity(data, {
          type: 'calendar_ics_imported',
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase: 0,
          summary: `فایل ICS با ${report.totalParsed} رویداد وارد شد (${report.matched} تطبیق خودکار، ${report.unmatched} نیازمند تخصیص).`
        });

        await writeAll(data);
        return sendJson(res, 200, {
          ok: true,
          report,
          events: getVisibleCalendarEvents(data),
          importedEvents,
          calendarConfig: data.calendarConfig
        });
      }

      // Batch create open/available presentation slots
      if (method === 'POST' && pathname === '/api/instructor/calendar/slots/batch') {
        const body = await parseJsonBody(req);
        const dateStr = String(body.date || '').trim();
        const startTimeStr = String(body.startTime || '').trim();
        const endTimeStr = String(body.endTime || '').trim();
        const durationMinutes = Math.min(120, Math.max(10, Number(body.durationMinutes) || 20));
        const phase = Math.min(4, Math.max(1, Number(body.phase) || 1));
        const mode = VALID_CALENDAR_MODES.has(body.mode) ? body.mode : 'online_meet';

        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
          return sendError(res, 400, 'INVALID_DATE', 'تاریخ معتبر وارد کنید (YYYY-MM-DD).');
        }
        if (!/^\d{2}:\d{2}$/.test(startTimeStr) || !/^\d{2}:\d{2}$/.test(endTimeStr)) {
          return sendError(res, 400, 'INVALID_TIME', 'ساعت شروع و پایان باید به فرمت HH:MM باشد.');
        }
        if (!isValidHttpUrl(body.meetingUrl)) {
          return sendError(
            res,
            400,
            'INVALID_URL',
            'لینک جلسه آنلاین باید با http:// یا https:// شروع شود.'
          );
        }

        const windowStart = Date.parse(`${dateStr}T${startTimeStr}:00+03:30`);
        const windowEnd = Date.parse(`${dateStr}T${endTimeStr}:00+03:30`);
        if (!Number.isFinite(windowStart) || !Number.isFinite(windowEnd) || windowEnd <= windowStart) {
          return sendError(
            res,
            400,
            'INVALID_TIME_RANGE',
            'ساعت پایان باید بزرگ‌تر از ساعت شروع باشد.'
          );
        }

        const stepMs = durationMinutes * 60 * 1000;
        const maxSlots = 40;
        const created = [];
        const existingStarts = new Set(
          (data.calendarEvents || []).map((e) => new Date(e.startAt).getTime())
        );
        const now = new Date().toISOString();

        for (let t = windowStart; t + stepMs <= windowEnd && created.length < maxSlots; t += stepMs) {
          if (existingStarts.has(t)) continue;
          const evt = {
            id: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}_${created.length}`,
            externalUid: null,
            source: 'manual',
            manuallyAssigned: false,
            isAvailableSlot: true,
            title: normalizePersian(body.title || `تایم خالی ارائه — فاز ${phase}`),
            phase,
            matchedUserId: null,
            studentId: null,
            studentName: null,
            startAt: new Date(t).toISOString(),
            endAt: new Date(t + stepMs).toISOString(),
            mode,
            location: normalizePersian(body.location || ''),
            meetingUrl: String(body.meetingUrl || '').trim(),
            note: String(body.note || '').trim(),
            createdAt: now,
            updatedAt: now
          };
          data.calendarEvents.push(evt);
          created.push(evt);
          existingStarts.add(t);
        }

        if (created.length === 0) {
          return sendError(
            res,
            400,
            'NO_SLOTS_CREATED',
            'در این بازه زمانی نوبت جدیدی قابل ایجاد نبود (احتمالاً تکراری است یا بازه کوتاه‌تر از مدت هر نوبت است).'
          );
        }

        appendActivity(data, {
          type: 'calendar_batch_slots_created',
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase,
          summary: `${created.length} تایم خالی ارائه برای فاز ${phase} ایجاد شد.`
        });

        await writeAll(data);
        return sendJson(res, 201, {
          ok: true,
          createdCount: created.length,
          createdEvents: created,
          events: getVisibleCalendarEvents(data)
        });
      }

      // Calendar Events CRUD
      if (method === 'POST' && pathname === '/api/instructor/calendar/events') {
        const body = await parseJsonBody(req);
        if (!body.startAt) {
          return sendError(res, 400, 'MISSING_START_TIME', 'زمان شروع ارائه الزامی است.');
        }
        const startDt = new Date(body.startAt);
        if (Number.isNaN(startDt.getTime())) {
          return sendError(res, 400, 'INVALID_START_TIME', 'فرمت زمان شروع نامعتبر است.');
        }
        const endDt = body.endAt
          ? new Date(body.endAt)
          : new Date(startDt.getTime() + 20 * 60 * 1000);
        if (Number.isNaN(endDt.getTime())) {
          return sendError(res, 400, 'INVALID_END_TIME', 'فرمت زمان پایان نامعتبر است.');
        }

        if (!isValidHttpUrl(body.meetingUrl)) {
          return sendError(
            res,
            400,
            'INVALID_URL',
            'لینک جلسه آنلاین باید با http:// یا https:// شروع شود.'
          );
        }

        const student = body.matchedUserId
          ? findStudent(data, body.matchedUserId)
          : body.studentId
            ? findStudent(data, body.studentId)
            : null;

        const phase = Math.min(4, Math.max(1, Number(body.phase) || 1));
        const mode = VALID_CALENDAR_MODES.has(body.mode) ? body.mode : 'online_meet';
        const now = new Date().toISOString();

        const evt = {
          id: `evt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
          externalUid: null,
          source: 'manual',
          manuallyAssigned: Boolean(student),
          isAvailableSlot: !student,
          title: normalizePersian(
            body.title ||
              (student ? `ارائه فاز ${phase} — ${fullName(student)}` : `تایم خالی ارائه — فاز ${phase}`)
          ),
          phase,
          matchedUserId: student ? student.id : null,
          studentId: student ? student.studentId : null,
          studentName: student ? fullName(student) : null,
          startAt: startDt.toISOString(),
          endAt: endDt.toISOString(),
          mode,
          location: normalizePersian(body.location || ''),
          meetingUrl: String(body.meetingUrl || '').trim(),
          note: String(body.note || '').trim(),
          createdAt: now,
          updatedAt: now
        };

        data.calendarEvents.push(evt);
        appendActivity(data, {
          type: 'presentation_scheduled',
          userId: student ? student.id : null,
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase,
          summary: student
            ? `نوبت ارائه فاز ${phase} برای ${fullName(student)} ثبت شد.`
            : `رویداد ارائه فاز ${phase} در تقویم ثبت شد.`
        });

        await writeAll(data);
        return sendJson(res, 201, { ok: true, event: evt });
      }

      const evtMatch = pathname.match(/^\/api\/instructor\/calendar\/events\/([^/]+)$/);
      if (evtMatch) {
        const evtId = decodeURIComponent(evtMatch[1]);
        const idx = (data.calendarEvents || []).findIndex((e) => e.id === evtId);
        if (idx === -1) {
          return sendError(res, 404, 'EVENT_NOT_FOUND', 'رویداد تقویم یافت نشد.');
        }

        if (method === 'PUT') {
          const body = await parseJsonBody(req);
          const evt = data.calendarEvents[idx];

          if (body.meetingUrl !== undefined && !isValidHttpUrl(body.meetingUrl)) {
            return sendError(
              res,
              400,
              'INVALID_URL',
              'لینک جلسه آنلاین باید با http:// یا https:// شروع شود.'
            );
          }

          if (body.matchedUserId !== undefined || body.studentId !== undefined) {
            const targetKey = body.matchedUserId || body.studentId;
            if (!targetKey) {
              evt.matchedUserId = null;
              evt.studentId = null;
              evt.studentName = null;
              evt.manuallyAssigned = false;
            } else {
              const student = findStudent(data, targetKey);
              if (!student) {
                return sendError(res, 404, 'STUDENT_NOT_FOUND', 'دانشجوی انتخاب‌شده یافت نشد.');
              }
              evt.matchedUserId = student.id;
              evt.studentId = student.studentId;
              evt.studentName = fullName(student);
              evt.manuallyAssigned = true;
            }
          }

          if (body.phase !== undefined) {
            evt.phase = Math.min(4, Math.max(1, Number(body.phase) || 1));
          }
          if (body.mode !== undefined && VALID_CALENDAR_MODES.has(body.mode)) {
            evt.mode = body.mode;
          }
          if (body.title !== undefined) {
            evt.title = normalizePersian(body.title);
          }
          if (body.startAt !== undefined) {
            const dt = new Date(body.startAt);
            if (Number.isNaN(dt.getTime())) {
              return sendError(res, 400, 'INVALID_START_TIME', 'فرمت زمان شروع نامعتبر است.');
            }
            evt.startAt = dt.toISOString();
          }
          if (body.endAt !== undefined) {
            const dt = new Date(body.endAt);
            if (Number.isNaN(dt.getTime())) {
              return sendError(res, 400, 'INVALID_END_TIME', 'فرمت زمان پایان نامعتبر است.');
            }
            evt.endAt = dt.toISOString();
          }
          if (body.location !== undefined) evt.location = normalizePersian(body.location);
          if (body.meetingUrl !== undefined) evt.meetingUrl = String(body.meetingUrl || '').trim();
          if (body.note !== undefined) evt.note = String(body.note || '').trim();
          evt.updatedAt = new Date().toISOString();

          await writeCollection('calendarEvents', data.calendarEvents);
          return sendJson(res, 200, { ok: true, event: evt });
        }

        if (method === 'DELETE') {
          const [removed] = data.calendarEvents.splice(idx, 1);
          if (removed?.externalUid) {
            const currentIgnored = Array.isArray(data.calendarConfig?.ignoredExternalUids)
              ? data.calendarConfig.ignoredExternalUids
              : [];
            if (!currentIgnored.includes(removed.externalUid)) {
              data.calendarConfig = {
                ...data.calendarConfig,
                ignoredExternalUids: [...currentIgnored, removed.externalUid]
              };
              await writeAll(data);
              return sendJson(res, 200, { ok: true, calendarConfig: data.calendarConfig });
            }
          }
          await writeCollection('calendarEvents', data.calendarEvents);
          return sendJson(res, 200, { ok: true });
        }
      }

      // Backup & Restore
      if (method === 'GET' && pathname === '/api/instructor/backup') {
        return sendJson(res, 200, {
          ok: true,
          version: 1,
          exportedAt: new Date().toISOString(),
          exportedBy: currentUser.username,
          data
        });
      }

      if (method === 'POST' && pathname === '/api/instructor/restore') {
        const body = await parseJsonBody(req);
        const payload = body.data && typeof body.data === 'object' ? body.data : body;

        if (!Array.isArray(payload.users) || payload.users.length === 0) {
          return sendError(res, 400, 'INVALID_BACKUP', 'فایل پشتیبان فاقد فهرست کاربران معتبر است.');
        }
        const hasValidInstructor = payload.users.some(
          (u) => u.role === 'instructor' && u.username && u.passwordHash && u.passwordSalt
        );
        if (!hasValidInstructor) {
          return sendError(
            res,
            400,
            'INVALID_BACKUP',
            'فایل پشتیبان باید حداقل یک حساب استاد معتبر داشته باشد.'
          );
        }
        if (!Array.isArray(payload.rubric) || payload.rubric.length === 0) {
          return sendError(res, 400, 'INVALID_BACKUP', 'فایل پشتیبان فاقد روبریک معتبر است.');
        }

        const restored = await writeAll(payload);
        appendActivity(restored, {
          type: 'backup_restored',
          actorId: currentUser.id,
          actorName: fullName(currentUser),
          phase: 0,
          summary: 'نسخه پشتیبان اطلاعات پورتال بازیابی شد.'
        });
        await writeCollection('activities', restored.activities);

        return sendJson(res, 200, {
          ok: true,
          restoredCounts: {
            users: restored.users.length,
            rubric: restored.rubric.length,
            announcements: restored.announcements.length,
            comments: restored.comments.length,
            calendarEvents: restored.calendarEvents.length
          }
        });
      }
    }

    return sendError(res, 404, 'NOT_FOUND', 'مسیر درخواستی یافت نشد.');
  } catch (err) {
    const status = err?.statusCode || 500;
    const code = err?.code || 'INTERNAL_ERROR';
    const message = status >= 500 ? 'خطای داخلی سرور رخ داد.' : err.message;
    if (status >= 500) {
      console.error('[API ERROR]', err);
    }
    return sendError(res, status, code, message);
  }
}
