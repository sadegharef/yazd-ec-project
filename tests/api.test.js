import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

const TEMP_DIR = await fs.mkdtemp(path.join(os.tmpdir(), 'yazd-ec-test-'));
const TEMP_DB_PATH = path.join(TEMP_DIR, 'db.json');

process.env.EC_DB_PATH = TEMP_DB_PATH;
process.env.SESSION_SECRET = 'test-session-secret-key';
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;
delete process.env.KV_REST_API_URL;
delete process.env.KV_REST_API_TOKEN;

const { createServer } = await import('../dev-server.js');
const { DEFAULT_APPOINTMENT_BOOKING_URL } = await import('../lib/seed.js');

class ApiClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookie = '';
  }

  async request(method, pathname, body) {
    const headers = {};
    if (this.cookie) {
      headers.Cookie = this.cookie;
    }
    let payload;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }

    const res = await fetch(`${this.baseUrl}${pathname}`, {
      method,
      headers,
      body: payload
    });

    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
      const pair = setCookie.split(';')[0];
      const eqIdx = pair.indexOf('=');
      const val = eqIdx >= 0 ? pair.slice(eqIdx + 1) : '';
      if (!val || setCookie.includes('Max-Age=0')) {
        this.cookie = '';
      } else {
        this.cookie = pair;
      }
    }

    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }

    return { status: res.status, headers: res.headers, text, json };
  }

  get(pathname) {
    return this.request('GET', pathname);
  }

  post(pathname, body) {
    return this.request('POST', pathname, body);
  }

  put(pathname, body) {
    return this.request('PUT', pathname, body);
  }

  del(pathname) {
    return this.request('DELETE', pathname);
  }
}

let server;
let baseUrl;

before(async () => {
  server = createServer();
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await fs.rm(TEMP_DIR, { recursive: true, force: true });
});

function assertNoSecrets(obj, label = 'object') {
  const serialized = JSON.stringify(obj);
  assert.equal(serialized.includes('passwordHash'), false, `${label} must not expose passwordHash`);
  assert.equal(serialized.includes('passwordSalt'), false, `${label} must not expose passwordSalt`);
}

describe('Yazd EC Portal Backend API & Security', () => {
  test('Health check reports file driver with isolated temp DB', async () => {
    const client = new ApiClient(baseUrl);
    const res = await client.get('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.status, 'ok');
    assert.equal(res.json.storageInfo.driver, 'file');
    assert.equal(res.json.storageInfo.persistent, true);
  });

  test('No signup/register endpoints exist', async () => {
    const client = new ApiClient(baseUrl);
    const r1 = await client.post('/api/auth/register', { username: 'hacker', password: 'Password123' });
    const r2 = await client.post('/api/auth/signup', { username: 'hacker', password: 'Password123' });
    assert.equal(r1.status, 404);
    assert.equal(r2.status, 404);
  });

  test('Unauthenticated requests to protected endpoints return 401', async () => {
    const client = new ApiClient(baseUrl);
    const me = await client.get('/api/auth/me');
    const dash = await client.get('/api/student/dashboard');
    const inst = await client.get('/api/instructor/dashboard');
    assert.equal(me.status, 401);
    assert.equal(dash.status, 401);
    assert.equal(inst.status, 401);
  });

  test('Unified login supports Persian & ASCII digits, enforces mandatory password change', async () => {
    const stuClient = new ApiClient(baseUrl);

    // Invalid login returns 401
    const badLogin = await stuClient.post('/api/auth/login', {
      username: '40134613',
      password: 'wrong-password'
    });
    assert.equal(badLogin.status, 401);

    // Login with Persian digits for studentId
    const faLogin = await stuClient.post('/api/auth/login', {
      username: '۴۰۱۳۴۶۱۳',
      password: '40134613'
    });
    assert.equal(faLogin.status, 200);
    assert.equal(faLogin.json.ok, true);
    assert.equal(faLogin.json.mustChangePassword, true);
    assert.equal(faLogin.json.user.studentId, '40134613');
    assert.equal(faLogin.json.user.role, 'student');
    assertNoSecrets(faLogin.json, 'login response');

    // Protected routes blocked with 403 PASSWORD_CHANGE_REQUIRED before changing password
    const blockedRubric = await stuClient.get('/api/rubric');
    assert.equal(blockedRubric.status, 403);
    assert.equal(blockedRubric.json.error, 'PASSWORD_CHANGE_REQUIRED');

    const blockedDash = await stuClient.get('/api/student/dashboard');
    assert.equal(blockedDash.status, 403);
    assert.equal(blockedDash.json.error, 'PASSWORD_CHANGE_REQUIRED');

    // /api/auth/me remains accessible with mustChangePassword: true
    const meRes = await stuClient.get('/api/auth/me');
    assert.equal(meRes.status, 200);
    assert.equal(meRes.json.mustChangePassword, true);

    // Reject short password (<6)
    const shortRes = await stuClient.post('/api/auth/change-password', {
      currentPassword: '40134613',
      newPassword: '12345'
    });
    assert.equal(shortRes.status, 400);
    assert.equal(shortRes.json.error, 'WEAK_PASSWORD');

    // Reject same password as current / studentId
    const sameRes = await stuClient.post('/api/auth/change-password', {
      currentPassword: '40134613',
      newPassword: '40134613'
    });
    assert.equal(sameRes.status, 400);

    // Reject wrong current password
    const wrongCurRes = await stuClient.post('/api/auth/change-password', {
      currentPassword: 'wrong',
      newPassword: 'Samadi@2026'
    });
    assert.equal(wrongCurRes.status, 400);
    assert.equal(wrongCurRes.json.error, 'INVALID_CURRENT_PASSWORD');

    // Succeed with valid new password
    const okChange = await stuClient.post('/api/auth/change-password', {
      currentPassword: '40134613',
      newPassword: 'Samadi@2026'
    });
    assert.equal(okChange.status, 200);
    assert.equal(okChange.json.mustChangePassword, false);
    assertNoSecrets(okChange.json, 'change-password response');

    // Protected routes now succeed
    const dashRes = await stuClient.get('/api/student/dashboard');
    assert.equal(dashRes.status, 200);
    assert.equal(dashRes.json.rubric.length, 7);
    assert.equal(dashRes.json.announcements.length, 1);
    assert.equal(dashRes.json.announcements[0].id, 'ann_welcome');
    assert.equal(dashRes.json.calendarConfig.appointmentBookingUrl, DEFAULT_APPOINTMENT_BOOKING_URL);

    // Re-login with ASCII digits & new password
    await stuClient.post('/api/auth/logout');
    const asciiLogin = await stuClient.post('/api/auth/login', {
      username: '40134613',
      password: 'Samadi@2026'
    });
    assert.equal(asciiLogin.status, 200);
    assert.equal(asciiLogin.json.mustChangePassword, false);
  });

  test('Seed data verification & Instructor mandatory password change & RBAC', async () => {
    const instClient = new ApiClient(baseUrl);
    const stuClient = new ApiClient(baseUrl);

    // Login as student 40134613 (already changed password above)
    await stuClient.post('/api/auth/login', {
      username: '40134613',
      password: 'Samadi@2026'
    });

    // Student cannot access instructor endpoints
    const forbidden1 = await stuClient.get('/api/instructor/dashboard');
    const forbidden2 = await stuClient.get('/api/instructor/students');
    const forbidden3 = await stuClient.get('/api/instructor/backup');
    assert.equal(forbidden1.status, 403);
    assert.equal(forbidden2.status, 403);
    assert.equal(forbidden3.status, 403);

    // Login as seeded instructor a.mostafavi
    const instLogin = await instClient.post('/api/auth/login', {
      username: 'a.mostafavi',
      password: 'a.mostafavi'
    });
    assert.equal(instLogin.status, 200);
    assert.equal(instLogin.json.mustChangePassword, true);
    assert.equal(instLogin.json.user.role, 'instructor');

    // Blocked until password changed
    const blockedInst = await instClient.get('/api/instructor/dashboard');
    assert.equal(blockedInst.status, 403);
    assert.equal(blockedInst.json.error, 'PASSWORD_CHANGE_REQUIRED');

    // Change instructor password
    const changeInst = await instClient.post('/api/auth/change-password', {
      currentPassword: 'a.mostafavi',
      newPassword: 'Mostafavi@2026'
    });
    assert.equal(changeInst.status, 200);
    assert.equal(changeInst.json.mustChangePassword, false);

    // Verify instructor cannot access student-only endpoints
    const forbiddenStu = await instClient.get('/api/student/dashboard');
    assert.equal(forbiddenStu.status, 403);

    // Verify full seeded dataset
    const dash = await instClient.get('/api/instructor/dashboard');
    assert.equal(dash.status, 200);
    assertNoSecrets(dash.json, 'instructor dashboard');

    assert.equal(dash.json.students.length, 14);
    assert.equal(dash.json.staff.length, 2);
    assert.equal(dash.json.rubric.length, 7);
    assert.equal(dash.json.announcements.length, 1);
    assert.equal(dash.json.calendarConfig.appointmentBookingUrl, DEFAULT_APPOINTMENT_BOOKING_URL);

    const usernames = new Set(dash.json.staff.map((s) => s.username));
    assert.equal(usernames.has('a.mostafavi'), true);
    assert.equal(usernames.has('s.aref'), true);

    const studentIds = new Set(dash.json.students.map((s) => s.studentId));
    for (const expectedId of [
      '40134613',
      '40135333',
      '40219383',
      '40220593',
      '40223993',
      '40225523',
      '40228883',
      '40229063',
      '40231163',
      '40239453',
      '40241453',
      '40242483',
      '40243133',
      '9921153'
    ]) {
      assert.equal(studentIds.has(expectedId), true, `Missing seeded student ${expectedId}`);
    }

    // Verify Arabic ي/ك normalization on seeded student names
    const halvaei = dash.json.students.find((s) => s.studentId === '40219383');
    assert.equal(halvaei.lastName.includes('\u064A'), false);
    const kalantari = dash.json.students.find((s) => s.studentId === '40241453');
    assert.equal(kalantari.lastName.includes('\u0643'), false);
  });

  test('Instructor workflows: add student, customize rubric, penalty math, grading, comments, announcements, staff, ICS import, backup/restore', async () => {
    const inst = new ApiClient(baseUrl);
    await inst.post('/api/auth/login', {
      username: 'a.mostafavi',
      password: 'Mostafavi@2026'
    });

    // 1. Add new student 40399999
    const addStu = await inst.post('/api/instructor/students', {
      firstName: 'سارا',
      lastName: 'کریمی',
      studentId: '40399999'
    });
    assert.equal(addStu.status, 201);
    assert.equal(addStu.json.student.studentId, '40399999');
    assert.equal(addStu.json.student.mustChangePassword, true);
    assertNoSecrets(addStu.json, 'created student');

    // Duplicate studentId rejected
    const dupStu = await inst.post('/api/instructor/students', {
      firstName: 'سارا',
      lastName: 'کریمی',
      studentId: '40399999'
    });
    assert.equal(dupStu.status, 409);

    // New student logs in with 40399999 / 40399999
    const newStuClient = new ApiClient(baseUrl);
    const newLogin = await newStuClient.post('/api/auth/login', {
      username: '40399999',
      password: '40399999'
    });
    assert.equal(newLogin.status, 200);
    assert.equal(newLogin.json.mustChangePassword, true);
    await newStuClient.post('/api/auth/change-password', {
      currentPassword: '40399999',
      newPassword: 'Karimi@2026'
    });

    // 2. Customize rubric & reset
    const dashBefore = await inst.get('/api/instructor/dashboard');
    const customRubric = dashBefore.json.rubric.map((r) => ({ ...r }));
    customRubric[0].maxScore = 1.0;
    const updRubric = await inst.put('/api/instructor/rubric', { rubric: customRubric });
    assert.equal(updRubric.status, 200);
    assert.equal(updRubric.json.rubric[0].maxScore, 1);

    const resetRubric = await inst.post('/api/instructor/rubric/reset');
    assert.equal(resetRubric.status, 200);
    assert.equal(resetRubric.json.rubric[0].maxScore, 0.9);

    // 3. Phase 1 missed -> -0.5 penalty; Phase 4 missed -> no extra penalty
    const stuId = 'u_40134613';
    const phaseRes = await inst.put(`/api/instructor/students/${stuId}/phases`, {
      phaseDeliveries: {
        1: { status: 'missed', note: 'عدم تحویل در موعد فاز ۱' },
        2: { status: 'submitted', note: 'تحویل به‌موقع' },
        3: { status: 'late', note: 'با تأخیر ۲ ساعته' },
        4: { status: 'missed', note: 'فاز ۴ مشمول جریمه نیم‌نمره‌ای نمی‌شود' }
      }
    });
    assert.equal(phaseRes.status, 200);
    assert.equal(phaseRes.json.evaluation.milestonePenalty, 0.5);

    // 4. Grade (initially unpublished -> student cannot see score; then publish)
    const draftGrade = await inst.put(`/api/instructor/students/${stuId}/grade`, {
      criteriaScores: {
        rub_1: { score: 0.8, note: 'تحلیل خوب' },
        rub_2: { score: 0.8, note: 'بوم منسجم' },
        rub_3: { score: 0.7, note: 'رابط کاربری مناسب' },
        rub_4: { score: 1.2, note: 'MVP کامل' },
        rub_5: { score: 0.9, note: 'گیت مرتب' },
        rub_6: { score: 0.9, note: 'ارائه مسلط' },
        rub_7: { score: 0.5, note: 'ویژگی تشویقی' }
      },
      overallNote: 'پروژه بسیار باکیفیت',
      published: false
    });
    assert.equal(draftGrade.status, 200);
    // Core sum = 0.8 + 0.8 + 0.7 + 1.2 + 0.9 + 0.9 = 5.3
    // Computed = max(0, 5.3 - 0.5) + 0.5 = 5.3
    assert.equal(draftGrade.json.evaluation.coreScore, 5.3);
    assert.equal(draftGrade.json.evaluation.milestonePenalty, 0.5);
    assert.equal(draftGrade.json.evaluation.bonusScore, 0.5);
    assert.equal(draftGrade.json.evaluation.computedFinalScore, 5.3);
    assert.equal(draftGrade.json.evaluation.finalScore, 5.3);
    assert.equal(draftGrade.json.evaluation.published, false);

    // Verify student does NOT see unpublished score
    const stuClient = new ApiClient(baseUrl);
    await stuClient.post('/api/auth/login', {
      username: '40134613',
      password: 'Samadi@2026'
    });
    const stuUnpubDash = await stuClient.get('/api/student/dashboard');
    assert.equal(stuUnpubDash.status, 200);
    assert.equal(stuUnpubDash.json.user.evaluation.published, false);
    assert.equal(stuUnpubDash.json.user.evaluation.finalScore, null);
    assert.equal(stuUnpubDash.json.user.evaluation.milestonePenalty, 0.5);

    // Publish grade
    const pubGrade = await inst.put(`/api/instructor/students/${stuId}/grade`, {
      published: true
    });
    assert.equal(pubGrade.status, 200);
    assert.equal(pubGrade.json.evaluation.published, true);
    assert.equal(pubGrade.json.evaluation.finalScore, 5.3);

    // 5. Comments CRUD
    const addCmt = await inst.post(`/api/instructor/students/${stuId}/comments`, {
      phase: 2,
      text: 'بوم مدل کسب‌وکار را با عدد واقعی به‌روزرسانی کنید.'
    });
    assert.equal(addCmt.status, 201);
    const commentId = addCmt.json.comment.id;

    const editCmt = await inst.put(`/api/instructor/comments/${commentId}`, {
      phase: 2,
      text: 'بوم مدل کسب‌وکار و جریان درآمدی بسیار دقیق بود.'
    });
    assert.equal(editCmt.status, 200);
    assert.equal(editCmt.json.comment.text, 'بوم مدل کسب‌وکار و جریان درآمدی بسیار دقیق بود.');

    // 6. Announcements create & pin
    const addAnn = await inst.post('/api/instructor/announcements', {
      title: 'مهلت نهایی فاز ۲',
      content: 'لطفاً لینک پیش‌نمایش را ثبت کنید.',
      phase: 2,
      priority: 'deadline',
      pinned: true
    });
    assert.equal(addAnn.status, 201);
    assert.equal(addAnn.json.announcement.pinned, true);
    const annId = addAnn.json.announcement.id;

    // 7. Add new TA
    const addStaff = await inst.post('/api/instructor/staff', {
      username: 'm.rezayi',
      firstName: 'مهدی',
      lastName: 'رضایی',
      title: 'دستیار تدریس'
    });
    assert.equal(addStaff.status, 201);
    assert.equal(addStaff.json.staff.username, 'm.rezayi');
    assertNoSecrets(addStaff.json, 'staff response');

    const taClient = new ApiClient(baseUrl);
    const taLogin = await taClient.post('/api/auth/login', {
      username: 'm.rezayi',
      password: 'm.rezayi'
    });
    assert.equal(taLogin.status, 200);
    assert.equal(taLogin.json.mustChangePassword, true);

    // 8. Parse & import multi-event .ics string (auto-match + Google Meet + unmatched + manual assign)
    const icsPayload = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:ics-evt-1@yazd.ac.ir',
      'DTSTART:20260510T100000Z',
      'DTEND:20260510T103000Z',
      'SUMMARY:ارائه فاز 2 - فاطمه صمدي',
      'DESCRIPTION:لینک جلسه: https://meet.google.com/abc-defg-hij',
      'LOCATION:https://meet.google.com/abc-defg-hij',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:ics-evt-2@yazd.ac.ir',
      'DTSTART;TZID=Asia/Tehran:20260511T140000',
      'DTEND;TZID=Asia/Tehran:20260511T142000',
      'SUMMARY:ارائه فاز سوم دانشجو ۴۰۲۱۹۳۸۳',
      'DESCRIPTION:جلسه حضوری در دانشکده مهندسی کامپیوتر',
      'LOCATION:دانشکده مهندسی کامپیوتر اتاق ۳۰۲',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:ics-evt-3@yazd.ac.ir',
      'DTSTART:20260512T080000Z',
      'DTEND:20260512T083000Z',
      'SUMMARY:رزرو جلسه نامشخص مهمان',
      'DESCRIPTION:بدون نام دانشجو',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');

    const importRes = await inst.post('/api/instructor/calendar/import-ics', {
      icsText: icsPayload
    });
    assert.equal(importRes.status, 200);
    assert.equal(importRes.json.report.totalParsed, 3);
    assert.equal(importRes.json.report.matched, 2);
    assert.equal(importRes.json.report.unmatched, 1);

    const evt1 = importRes.json.importedEvents.find((e) => e.externalUid === 'ics-evt-1@yazd.ac.ir');
    assert.equal(evt1.matchedUserId, 'u_40134613');
    assert.equal(evt1.phase, 2);
    assert.equal(evt1.mode, 'online_meet');
    assert.equal(evt1.meetingUrl, 'https://meet.google.com/abc-defg-hij');

    const evt2 = importRes.json.importedEvents.find((e) => e.externalUid === 'ics-evt-2@yazd.ac.ir');
    assert.equal(evt2.matchedUserId, 'u_40219383');
    assert.equal(evt2.phase, 3);
    assert.equal(evt2.mode, 'in_person');

    const evt3 = importRes.json.importedEvents.find((e) => e.externalUid === 'ics-evt-3@yazd.ac.ir');
    assert.equal(evt3.matchedUserId, null);

    // Manually assign unmatched event to u_40134613
    const assignRes = await inst.put(`/api/instructor/calendar/events/${evt3.id}`, {
      matchedUserId: 'u_40134613',
      phase: 4,
      mode: 'online_alocome',
      meetingUrl: 'https://alocome.example.com/room-1'
    });
    assert.equal(assignRes.status, 200);
    assert.equal(assignRes.json.event.matchedUserId, 'u_40134613');
    assert.equal(assignRes.json.event.manuallyAssigned, true);
    assert.equal(assignRes.json.event.phase, 4);

    // 8b. Term date range filtering + deleted external event stays ignored on re-sync
    const badRange = await inst.put('/api/instructor/calendar/config', {
      termStartDate: '2026-12-31',
      termEndDate: '2026-09-01'
    });
    assert.equal(badRange.status, 400);

    const setRange = await inst.put('/api/instructor/calendar/config', {
      termStartDate: '2026-12-01',
      termEndDate: '2027-02-01'
    });
    assert.equal(setRange.status, 200);
    assert.equal(setRange.json.calendarConfig.termStartDate, '2026-12-01');
    assert.equal(setRange.json.calendarConfig.termEndDate, '2027-02-01');

    const icsWithOldAndNew = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:ics-old-term@yazd.ac.ir',
      'DTSTART:20260701T100000Z',
      'DTEND:20260701T102000Z',
      'SUMMARY:ارائه ترم قبل (قدیمی)',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:ics-unwanted-cur@yazd.ac.ir',
      'DTSTART:20261220T100000Z',
      'DTEND:20261220T102000Z',
      'SUMMARY:جلسه انجمن علمی (بیتوک)',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');

    const rangeImport1 = await inst.post('/api/instructor/calendar/import-ics', {
      icsText: icsWithOldAndNew
    });
    assert.equal(rangeImport1.status, 200);
    assert.equal(rangeImport1.json.report.skippedOutOfRange, 1);
    assert.equal(rangeImport1.json.report.added, 1);
    assert.equal(
      rangeImport1.json.events.some((e) => e.externalUid === 'ics-old-term@yazd.ac.ir'),
      false
    );

    const unwantedEvt = rangeImport1.json.events.find(
      (e) => e.externalUid === 'ics-unwanted-cur@yazd.ac.ir'
    );
    assert.ok(unwantedEvt);

    // Delete the unwanted event -> should be added to ignoredExternalUids
    const delUnwanted = await inst.del(`/api/instructor/calendar/events/${unwantedEvt.id}`);
    assert.equal(delUnwanted.status, 200);
    assert.equal(
      delUnwanted.json.calendarConfig.ignoredExternalUids.includes('ics-unwanted-cur@yazd.ac.ir'),
      true
    );

    // Re-import the same ICS -> unwanted event stays ignored!
    const rangeImport2 = await inst.post('/api/instructor/calendar/import-ics', {
      icsText: icsWithOldAndNew
    });
    assert.equal(rangeImport2.status, 200);
    assert.equal(rangeImport2.json.report.skippedOutOfRange, 1);
    assert.equal(rangeImport2.json.report.skippedIgnored, 1);
    assert.equal(rangeImport2.json.report.added, 0);
    assert.equal(
      rangeImport2.json.events.some((e) => e.externalUid === 'ics-unwanted-cur@yazd.ac.ir'),
      false
    );

    // Clear term filter & ignored list for clean state before backup
    await inst.put('/api/instructor/calendar/config', {
      termStartDate: '',
      termEndDate: '',
      phaseWindows: null,
      clearIgnored: true
    });

    // 8c. Auto-detect 4 phases from Saturday-Friday windows with 3-week gap (no explicit phase text)
    const icsAutoPhases = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:auto-p1@yazd.ac.ir',
      'DTSTART:20261017T100000Z',
      'DTEND:20261017T102000Z',
      'SUMMARY:زمان برای ارائه تجارت (فاطمه صمدی)',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:auto-p2@yazd.ac.ir',
      'DTSTART:20261114T100000Z',
      'DTEND:20261114T102000Z',
      'SUMMARY:زمان برای ارائه تجارت (فاطمه صمدی)',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:auto-p3@yazd.ac.ir',
      'DTSTART:20261212T100000Z',
      'DTEND:20261212T102000Z',
      'SUMMARY:زمان برای ارائه تجارت (فاطمه صمدی)',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:auto-p4@yazd.ac.ir',
      'DTSTART:20270109T100000Z',
      'DTEND:20270109T102000Z',
      'SUMMARY:زمان برای ارائه تجارت (فاطمه صمدی)',
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');

    const autoPhaseRes = await inst.post('/api/instructor/calendar/import-ics', {
      icsText: icsAutoPhases
    });
    assert.equal(autoPhaseRes.status, 200);
    assert.equal(autoPhaseRes.json.importedEvents.find((e) => e.externalUid === 'auto-p1@yazd.ac.ir')?.phase, 1);
    assert.equal(autoPhaseRes.json.importedEvents.find((e) => e.externalUid === 'auto-p2@yazd.ac.ir')?.phase, 2);
    assert.equal(autoPhaseRes.json.importedEvents.find((e) => e.externalUid === 'auto-p3@yazd.ac.ir')?.phase, 3);
    assert.equal(autoPhaseRes.json.importedEvents.find((e) => e.externalUid === 'auto-p4@yazd.ac.ir')?.phase, 4);
    assert.ok(autoPhaseRes.json.calendarConfig.phaseWindows['1']);
    assert.ok(autoPhaseRes.json.calendarConfig.phaseWindows['4']);

    // Clean up auto-phase test events & reset phaseWindows
    for (const ev of autoPhaseRes.json.importedEvents) {
      await inst.del(`/api/instructor/calendar/events/${ev.id}`);
    }
    await inst.put('/api/instructor/calendar/config', {
      phaseWindows: null,
      clearIgnored: true
    });

    // 9. Backup & Restore round-trip
    const backupRes = await inst.get('/api/instructor/backup');
    assert.equal(backupRes.status, 200);
    const snapshot = backupRes.json.data;
    assert.equal(snapshot.users.some((u) => u.studentId === '40399999'), true);

    // Mutate DB (delete announcement + delete student 40399999)
    await inst.del(`/api/instructor/announcements/${annId}`);
    await inst.del('/api/instructor/students/40399999');

    const afterDelete = await inst.get('/api/instructor/students');
    assert.equal(afterDelete.json.students.some((s) => s.studentId === '40399999'), false);

    // Restore from backup
    const restoreRes = await inst.post('/api/instructor/restore', { data: snapshot });
    assert.equal(restoreRes.status, 200);

    const afterRestore = await inst.get('/api/instructor/students');
    assert.equal(afterRestore.json.students.some((s) => s.studentId === '40399999'), true);
    const restoredAnns = await inst.get('/api/announcements');
    assert.equal(restoredAnns.json.announcements.some((a) => a.id === annId), true);
  });

  test('Student workflows: profile & URL validation, self-evaluation, grade/comments/activity/read-tracking/calendar', async () => {
    const stu = new ApiClient(baseUrl);
    await stu.post('/api/auth/login', {
      username: '40134613',
      password: 'Samadi@2026'
    });

    // Reject javascript: and non-http URLs
    const badUrl1 = await stu.put('/api/student/profile', {
      project: {
        title: 'بازارچه یزد',
        githubUrl: 'javascript:alert(1)',
        liveSiteUrl: 'https://example.com'
      }
    });
    assert.equal(badUrl1.status, 400);
    assert.equal(badUrl1.json.error, 'INVALID_URL');

    const badUrl2 = await stu.put('/api/student/profile', {
      project: {
        githubUrl: 'https://github.com/fatemeh/yazd-market',
        liveSiteUrl: 'data:text/html,<h1>x</h1>'
      }
    });
    assert.equal(badUrl2.status, 400);
    assert.equal(badUrl2.json.error, 'INVALID_URL');

    // Attempt to tamper with studentId/role/evaluation/phaseDeliveries via profile update
    const profileRes = await stu.put('/api/student/profile', {
      firstName: 'فاطمه',
      lastName: 'صمدی',
      email: 'samadi@stu.yazd.ac.ir',
      phone: '۰۹۱۳۱۲۳۴۵۶۷',
      studentId: '99999999',
      role: 'instructor',
      evaluation: { finalScore: 20, published: true },
      phaseDeliveries: { 1: { status: 'submitted' } },
      project: {
        title: 'پلتفرم صنایع دستی یزد',
        domain: 'فروشگاه چندفروشنده',
        summary: 'بازارچه آنلاین هنرمندان یزد',
        githubUrl: 'https://github.com/samadi/yazd-crafts',
        liveSiteUrl: 'https://yazd-crafts.vercel.app'
      }
    });
    assert.equal(profileRes.status, 200);
    assert.equal(profileRes.json.user.studentId, '40134613');
    assert.equal(profileRes.json.user.role, 'student');
    assert.equal(profileRes.json.user.phone, '09131234567');
    assert.equal(profileRes.json.user.project.githubUrl, 'https://github.com/samadi/yazd-crafts');
    assert.equal(profileRes.json.user.evaluation.finalScore, 5.3);
    assert.equal(profileRes.json.user.phaseDeliveries['1'].status, 'missed');

    // Submit self-evaluation (draft then final submit)
    const draftSelfEval = await stu.put('/api/student/self-evaluation', {
      items: {
        rub_1: { score: 0.8, level: 'excellent', metPass: true, note: 'تحلیل کامل انجام شد' },
        rub_2: { score: 0.75, level: 'good', metPass: true, note: 'بوم تکمیل شد' }
      },
      submit: false
    });
    assert.equal(draftSelfEval.status, 200);
    assert.equal(draftSelfEval.json.selfEvaluation.submittedAt, null);

    const submitSelfEval = await stu.put('/api/student/self-evaluation', {
      items: {
        rub_1: { score: 0.8, level: 'excellent', metPass: true, note: 'تحلیل کامل انجام شد' },
        rub_2: { score: 0.85, level: 'excellent', metPass: true, note: 'بوم نهایی شد' }
      },
      submit: true
    });
    assert.equal(submitSelfEval.status, 200);
    assert.ok(submitSelfEval.json.selfEvaluation.submittedAt);

    // Check announcements read-tracking
    const dash1 = await stu.get('/api/student/dashboard');
    assert.equal(dash1.status, 200);
    const initialUnread = dash1.json.unreadAnnouncementsCount;
    assert.ok(initialUnread >= 1);

    const targetAnn = dash1.json.announcements.find((a) => !a.isRead);
    const readRes = await stu.post(`/api/announcements/${targetAnn.id}/read`);
    assert.equal(readRes.status, 200);
    assert.equal(readRes.json.announcement.isRead, true);

    const dash2 = await stu.get('/api/student/dashboard');
    assert.equal(dash2.json.unreadAnnouncementsCount, initialUnread - 1);

    // Verify published final grade, comments, activity log, and calendar events
    assert.equal(dash2.json.user.evaluation.published, true);
    assert.equal(dash2.json.user.evaluation.finalScore, 5.3);
    assert.equal(dash2.json.comments.length >= 1, true);
    assert.equal(dash2.json.activities.some((a) => a.type === 'profile_updated'), true);
    assert.equal(dash2.json.activities.some((a) => a.type === 'self_eval_submitted'), true);
    assert.equal(dash2.json.myEvents.length, 2);

    const calRes = await stu.get('/api/calendar/events');
    assert.equal(calRes.status, 200);
    assert.equal(calRes.json.events.every((e) => e.isMine || e.isAvailable || e.isBooked), true);

    // Student booking + privacy redaction for other students
    const inst2 = new ApiClient(baseUrl);
    await inst2.post('/api/auth/login', {
      username: 'a.mostafavi',
      password: 'Mostafavi@2026'
    });
    const batchRes = await inst2.post('/api/instructor/calendar/slots/batch', {
      phase: 1,
      date: '2027-01-15',
      startTime: '14:00',
      endTime: '15:00',
      durationMinutes: 30,
      mode: 'online_meet',
      location: 'اتاق مجازی',
      meetingUrl: 'https://meet.google.com/open-slot-room'
    });
    assert.equal(batchRes.status, 201);
    assert.equal(batchRes.json.createdCount, 2);

    const openSlot = batchRes.json.createdEvents[0];
    const dashBeforeBook = await stu.get('/api/student/dashboard');
    assert.equal(dashBeforeBook.json.availableSlots.some((s) => s.id === openSlot.id), true);

    const bookRes = await stu.post(`/api/student/calendar/book/${openSlot.id}`, {});
    assert.equal(bookRes.status, 200);
    assert.equal(bookRes.json.event.isMine, true);

    // Same student cannot book a second slot for the same phase
    const secondSlot = batchRes.json.createdEvents[1];
    const dupPhaseBook = await stu.post(`/api/student/calendar/book/${secondSlot.id}`, {});
    assert.equal(dupPhaseBook.status, 409);
    assert.equal(dupPhaseBook.json.error, 'PHASE_ALREADY_BOOKED');

    // Second student logs in and checks privacy: cannot see who booked openSlot
    const stu2 = new ApiClient(baseUrl);
    await stu2.post('/api/auth/login', { username: '40219383', password: '40219383' });
    await stu2.post('/api/auth/change-password', {
      currentPassword: '40219383',
      newPassword: 'Ostad@2026'
    });
    const stu2Dash = await stu2.get('/api/student/dashboard');
    assert.equal(stu2Dash.status, 200);
    const redactedBooked = stu2Dash.json.allEvents.find((e) => e.id === openSlot.id);
    assert.ok(redactedBooked);
    assert.equal(redactedBooked.isMine, false);
    assert.equal(redactedBooked.isBooked, true);
    assert.equal(redactedBooked.studentName, null);
    assert.equal(redactedBooked.studentId, null);
    assert.equal(redactedBooked.matchedUserId, null);
    assert.equal(redactedBooked.meetingUrl, '');
    assert.equal(redactedBooked.title, 'زمان رزروشده');

    // Second student cannot book an already-booked slot
    const stealBook = await stu2.post(`/api/student/calendar/book/${openSlot.id}`, {});
    assert.equal(stealBook.status, 409);
    assert.equal(stealBook.json.error, 'SLOT_ALREADY_BOOKED');

    // First student cancels own booking (before 4h freeze) -> slot becomes available again
    const cancelRes = await stu.post(`/api/student/calendar/cancel/${openSlot.id}`, {});
    assert.equal(cancelRes.status, 200);
    const dashAfterCancel = await stu.get('/api/student/dashboard');
    assert.equal(dashAfterCancel.json.availableSlots.some((s) => s.id === openSlot.id), true);
  });

  test('Course & term info API: public read, instructor update, validation, and calendarConfig sync', async () => {
    // Public read without auth
    const anon = new ApiClient(baseUrl);
    const pubRes = await anon.get('/api/course-info');
    assert.equal(pubRes.status, 200);
    assert.equal(pubRes.json.ok, true);
    assert.ok(pubRes.json.courseInfo.courseTitle);
    assert.ok(pubRes.json.courseInfo.termTitle);
    assertNoSecrets(pubRes.json, 'public course-info');

    // Student cannot edit courseInfo
    const stu = new ApiClient(baseUrl);
    const stuLogin = await stu.post('/api/auth/login', {
      username: '40219383',
      password: 'Ostad@2026'
    });
    assert.equal(stuLogin.status, 200);
    const forbidRes = await stu.put('/api/instructor/course-info', {
      courseTitle: 'تغییر غیرمجاز'
    });
    assert.equal(forbidRes.status, 403);

    // Instructor login
    const inst = new ApiClient(baseUrl);
    const instLogin = await inst.post('/api/auth/login', {
      username: 'a.mostafavi',
      password: 'Mostafavi@2026'
    });
    assert.equal(instLogin.status, 200);

    // Validation: invalid channel URL
    const badUrl = await inst.put('/api/instructor/course-info', {
      courseTitle: 'تجارت الکترونیکی',
      courseChannelUrl: 'javascript:alert(1)'
    });
    assert.equal(badUrl.status, 400);
    assert.equal(badUrl.json.error, 'INVALID_URL');

    // Validation: inverted term date range
    const badDates = await inst.put('/api/instructor/course-info', {
      courseTitle: 'تجارت الکترونیکی',
      termStartDate: '2026-06-01',
      termEndDate: '2026-02-01'
    });
    assert.equal(badDates.status, 400);
    assert.equal(badDates.json.error, 'INVALID_DATE_RANGE');

    // Valid update
    const updRes = await inst.put('/api/instructor/course-info', {
      courseTitle: 'تجارت الکترونیکی پیشرفته',
      courseCode: '40112-01',
      university: 'دانشگاه یزد · مهندسی کامپیوتر',
      termTitle: 'نیم‌سال اول ۱۴۰۵–۱۴۰۶',
      termStartDate: '2026-09-23',
      termEndDate: '2027-01-20',
      instructorName: 'دکتر سید اکبر مصطفوی',
      taNames: 'محمد صادق عارف',
      classSchedule: 'دوشنبه‌ها ۱۰ تا ۱۲ · کلاس ۲۰۴',
      courseChannelLabel: 'کانال رسمی درس',
      courseChannelUrl: 'https://t.me/yazd_ec_course',
      description: 'پروژه عملی در ۴ فاز'
    });
    assert.equal(updRes.status, 200);
    assert.equal(updRes.json.courseInfo.courseTitle, 'تجارت الکترونیکی پیشرفته');
    assert.equal(updRes.json.courseInfo.termTitle, 'نیم‌سال اول ۱۴۰۵–۱۴۰۶');
    assert.equal(updRes.json.calendarConfig.termStartDate, '2026-09-23');
    assert.equal(updRes.json.calendarConfig.termEndDate, '2027-01-20');

    // Reflected in both instructor and student dashboards
    const instDash = await inst.get('/api/instructor/dashboard');
    assert.equal(instDash.status, 200);
    assert.equal(instDash.json.courseInfo.courseCode, '40112-01');

    const stuDash = await stu.get('/api/student/dashboard');
    assert.equal(stuDash.status, 200);
    assert.equal(stuDash.json.courseInfo.courseTitle, 'تجارت الکترونیکی پیشرفته');
    assert.equal(stuDash.json.courseInfo.courseChannelUrl, 'https://t.me/yazd_ec_course');

    // Two-way sync: updating calendarConfig term dates updates courseInfo too
    const calUpd = await inst.put('/api/instructor/calendar/config', {
      termStartDate: '2026-09-25',
      termEndDate: '2027-01-25'
    });
    assert.equal(calUpd.status, 200);
    const afterSync = await anon.get('/api/course-info');
    assert.equal(afterSync.json.courseInfo.termStartDate, '2026-09-25');
    assert.equal(afterSync.json.courseInfo.termEndDate, '2027-01-25');
  });

  test('Batch phase delivery statuses API: auth, validation, atomic update, and penalty recalculation', async () => {
    const stu = new ApiClient(baseUrl);
    await stu.post('/api/auth/login', {
      username: '40219383',
      password: 'Ostad@2026'
    });
    const stuForbid = await stu.put('/api/instructor/phases/batch', {
      updates: [{ studentId: '40219383', phase: 1, status: 'submitted' }]
    });
    assert.equal(stuForbid.status, 403);

    const inst = new ApiClient(baseUrl);
    await inst.post('/api/auth/login', {
      username: 'a.mostafavi',
      password: 'Mostafavi@2026'
    });

    // Empty batch rejected
    const emptyBatch = await inst.put('/api/instructor/phases/batch', { updates: [] });
    assert.equal(emptyBatch.status, 400);

    // Invalid status rejected atomically (no partial mutation)
    const badBatch = await inst.put('/api/instructor/phases/batch', {
      updates: [
        { studentId: '40219383', phase: 1, status: 'submitted' },
        { studentId: '40220593', phase: 1, status: 'bogus_status' }
      ]
    });
    assert.equal(badBatch.status, 400);
    assert.equal(badBatch.json.error, 'INVALID_STATUS');

    // Valid batch update across multiple students and phases
    const okBatch = await inst.put('/api/instructor/phases/batch', {
      updates: [
        { studentId: '40219383', phase: 1, status: 'submitted', note: 'ارائه عالی' },
        { studentId: '40220593', phase: 1, status: 'missed', note: 'غایب در جلسه' },
        { studentId: '40220593', phase: 2, status: 'missed' }
      ]
    });
    assert.equal(okBatch.status, 200);
    assert.equal(okBatch.json.updatedCount, 2);

    const stu1Detail = await inst.get('/api/instructor/students/40219383');
    assert.equal(stu1Detail.json.student.phaseDeliveries['1'].status, 'submitted');
    assert.equal(stu1Detail.json.student.phaseDeliveries['1'].note, 'ارائه عالی');

    const stu2Detail = await inst.get('/api/instructor/students/40220593');
    assert.equal(stu2Detail.json.student.phaseDeliveries['1'].status, 'missed');
    assert.equal(stu2Detail.json.student.phaseDeliveries['2'].status, 'missed');
    assert.equal(stu2Detail.json.student.evaluation.milestonePenalty, 1);
  });

  test('Static server security: public pages & assets return 200, sensitive paths return 403', async () => {
    const publicPaths = [
      '/',
      '/index.html',
      '/workshops.html',
      '/login.html',
      '/instructor.html',
      '/student.html',
      '/css/styles.css',
      '/css/portal.css',
      '/js/portal-common.js',
      '/js/login.js',
      '/js/instructor.js',
      '/js/student.js',
      '/api/health'
    ];
    for (const p of publicPaths) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 200, `Expected 200 for ${p}, got ${res.status}`);
    }

    const blockedPaths = [
      '/data/db.json',
      '/lib/store.js',
      '/lib/auth.js',
      '/.git/HEAD',
      '/.env',
      '/package.json',
      '/dev-server.js',
      '/courseid_78437_participants.xlsx'
    ];
    for (const p of blockedPaths) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.ok(
        res.status === 403 || res.status === 404,
        `Expected 403/404 for ${p}, got ${res.status}`
      );
    }
  });
});
