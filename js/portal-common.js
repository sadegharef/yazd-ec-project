/**
 * ماژول مشترک پنل‌های پرتال درس تجارت الکترونیکی دانشگاه یزد
 * شامل ارتباط یکپارچه API، مدیریت تم و صدا، توست، اعتبارسنجی امن، تقویم جلالی و ویجت تقویم
 */
(function (global) {
  'use strict';

  const THEME_KEY = 'yazd_ec_theme_v4';
  const VALID_THEMES = ['paper', 'carbon', 'sepia', 'contrast'];

  const JALALI_MONTHS = [
    'فروردین',
    'اردیبهشت',
    'خرداد',
    'تیر',
    'مرداد',
    'شهریور',
    'مهر',
    'آبان',
    'آذر',
    'دی',
    'بهمن',
    'اسفند'
  ];

  const JALALI_WEEKDAYS = ['ش', 'ی', 'د', 'س', 'چ', 'پ', 'ج'];
  const JALALI_WEEKDAYS_FULL = [
    'شنبه',
    'یکشنبه',
    'دوشنبه',
    'سه‌شنبه',
    'چهارشنبه',
    'پنج‌شنبه',
    'جمعه'
  ];

  const PHASE_META = {
    0: { key: 0, label: 'عمومی', shortLabel: 'عمومی', tone: 'neutral' },
    1: { key: 1, label: 'فاز اول — کشف مسئله و ایده', shortLabel: 'فاز ۱', tone: 'accent' },
    2: { key: 2, label: 'فاز دوم — مدل کسب‌وکار و تجربه کاربری', shortLabel: 'فاز ۲', tone: 'warm' },
    3: { key: 3, label: 'فاز سوم — معماری و توسعه MVP', shortLabel: 'فاز ۳', tone: 'accent' },
    4: { key: 4, label: 'فاز چهارم — نهایی‌سازی و دفاع', shortLabel: 'فاز ۴', tone: 'warm' }
  };

  const DELIVERY_STATUS_META = {
    pending: { key: 'pending', label: 'در انتظار', tone: 'neutral' },
    submitted: { key: 'submitted', label: 'تحویل داده شده', tone: 'accent' },
    late: { key: 'late', label: 'تحویل با تأخیر', tone: 'warm' },
    missed: { key: 'missed', label: 'تحویل نشده', tone: 'danger' }
  };

  const MODE_META = {
    in_person: { key: 'in_person', label: 'حضوری', shortLabel: 'حضوری', tone: 'neutral' },
    online_meet: { key: 'online_meet', label: 'آنلاین (Google Meet)', shortLabel: 'Meet', tone: 'accent' },
    online_alocome: { key: 'online_alocome', label: 'آنلاین (الوکام)', shortLabel: 'الوکام', tone: 'warm' }
  };

  const PRIORITY_META = {
    important: { key: 'important', label: 'مهم', tone: 'danger' },
    deadline: { key: 'deadline', label: 'ددلاین', tone: 'warm' },
    normal: { key: 'normal', label: 'عادی', tone: 'neutral' }
  };

  const FA_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

  function toFaDigits(val) {
    if (val === null || val === undefined) return '';
    return String(val).replace(/\d/g, (d) => FA_DIGITS[Number(d)]);
  }

  function toEnDigits(val) {
    if (val === null || val === undefined) return '';
    return String(val)
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
  }

  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeHref(url) {
    if (typeof url !== 'string') return '';
    const trimmed = url.trim();
    if (!trimmed) return '';
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.href;
      }
      return '';
    } catch {
      return '';
    }
  }

  /* ========================================================================
     تبدیل دقیق تقویم میلادی و جلالی (الگوریتم جلالی استاندارد)
     ======================================================================== */
  function div(a, b) {
    return ~~(a / b);
  }

  function mod(a, b) {
    return a - ~~(a / b) * b;
  }

  const JALALI_BREAKS = [-61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178];

  function jalCal(jy) {
    const bl = JALALI_BREAKS.length;
    const gy = jy + 621;
    let leapJ = -14;
    let jp = JALALI_BREAKS[0];
    let jm;
    let jump;
    let leap;
    let n;

    if (jy < jp || jy >= JALALI_BREAKS[bl - 1]) {
      throw new Error('Invalid Jalali year ' + jy);
    }

    for (let i = 1; i < bl; i += 1) {
      jm = JALALI_BREAKS[i];
      jump = jm - jp;
      if (jy < jm) break;
      leapJ = leapJ + div(jump, 33) * 8 + div(mod(jump, 33), 4);
      jp = jm;
    }

    n = jy - jp;
    leapJ = leapJ + div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
    if (mod(jump, 33) === 4 && jump - n === 4) {
      leapJ += 1;
    }

    const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
    const march = 20 + leapJ - leapG;

    if (jump - n < 6) {
      n = n - jump + div(jump + 4, 33) * 33;
    }
    leap = mod(mod(n + 1, 33) - 1, 4);
    if (leap === -1) leap = 4;

    return { leap, gy, march };
  }

  function g2d(gy, gm, gd) {
    let d = div((gy + div(gm - 8, 6) + 100100) * 1461, 4) +
      div(153 * mod(gm + 9, 12) + 2, 5) +
      gd - 34840408;
    d = d - div(div(gy + 100100 + div(gm - 8, 6), 100) * 3, 4) + 752;
    return d;
  }

  function d2g(jdn) {
    let j = 4 * jdn + 139361631;
    j = j + div(div(4 * jdn + 183187720, 146097) * 3, 4) * 4 - 3908;
    const i = div(mod(j, 1461), 4) * 5 + 308;
    const gd = div(mod(i, 153), 5) + 1;
    const gm = mod(div(i, 153), 12) + 1;
    const gy = div(j, 1461) - 100100 + div(8 - gm, 6);
    return { gy, gm, gd };
  }

  function j2d(jy, jm, jd) {
    const r = jalCal(jy);
    return g2d(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
  }

  function d2j(jdn) {
    const gy = d2g(jdn).gy;
    let jy = gy - 621;
    const r = jalCal(jy);
    const jdn1f = g2d(gy, 3, r.march);
    let k = jdn - jdn1f;
    let jm;
    let jd;

    if (k >= 0) {
      if (k <= 185) {
        jm = 1 + div(k, 31);
        jd = mod(k, 31) + 1;
        return { jy, jm, jd };
      }
      k -= 186;
    } else {
      jy -= 1;
      k += 179;
      if (r.leap === 1) k += 1;
    }
    jm = 7 + div(k, 30);
    jd = mod(k, 30) + 1;
    return { jy, jm, jd };
  }

  function gregorianToJalali(gy, gm, gd) {
    return d2j(g2d(Number(gy), Number(gm), Number(gd)));
  }

  function jalaliToGregorian(jy, jm, jd) {
    return d2g(j2d(Number(jy), Number(jm), Number(jd)));
  }

  function isJalaliLeap(jy) {
    return jalCal(Number(jy)).leap === 0;
  }

  function getJalaliMonthDays(jy, jm) {
    const m = Number(jm);
    if (m <= 6) return 31;
    if (m <= 11) return 30;
    return isJalaliLeap(jy) ? 30 : 29;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function getTehranDateParts(input) {
    if (!input) return null;
    const date = input instanceof Date ? input : new Date(input);
    if (Number.isNaN(date.getTime())) return null;

    try {
      const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Tehran',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      });
      const parts = fmt.formatToParts(date);
      const map = {};
      parts.forEach((p) => {
        if (p.type !== 'literal') map[p.type] = Number(p.value);
      });
      const hh = map.hour === 24 ? 0 : map.hour;
      return {
        gy: map.year,
        gm: map.month,
        gd: map.day,
        hh,
        mm: map.minute,
        date
      };
    } catch {
      return {
        gy: date.getFullYear(),
        gm: date.getMonth() + 1,
        gd: date.getDate(),
        hh: date.getHours(),
        mm: date.getMinutes(),
        date
      };
    }
  }

  function getTodayJalali() {
    const now = getTehranDateParts(new Date());
    const j = gregorianToJalali(now.gy, now.gm, now.gd);
    return { ...j, gy: now.gy, gm: now.gm, gd: now.gd };
  }

  function getJalaliMonthGrid(jy, jm) {
    const year = Number(jy);
    const month = Number(jm);
    const daysInMonth = getJalaliMonthDays(year, month);
    const firstG = jalaliToGregorian(year, month, 1);
    const firstUtcDay = new Date(Date.UTC(firstG.gy, firstG.gm - 1, firstG.gd)).getUTCDay();
    // Saturday = 0 .. Friday = 6
    const startWeekday = (firstUtcDay + 1) % 7;

    const prevMonth = month === 1 ? 12 : month - 1;
    const prevYear = month === 1 ? year - 1 : year;
    const prevMonthDays = getJalaliMonthDays(prevYear, prevMonth);

    const nextMonth = month === 12 ? 1 : month + 1;
    const nextYear = month === 12 ? year + 1 : year;

    const today = getTodayJalali();
    const cells = [];

    for (let i = startWeekday - 1; i >= 0; i -= 1) {
      const jd = prevMonthDays - i;
      const g = jalaliToGregorian(prevYear, prevMonth, jd);
      const weekday = cells.length % 7;
      cells.push({
        jy: prevYear,
        jm: prevMonth,
        jd,
        gy: g.gy,
        gm: g.gm,
        gd: g.gd,
        dateKey: `${g.gy}-${pad2(g.gm)}-${pad2(g.gd)}`,
        jalaliKey: `${prevYear}-${pad2(prevMonth)}-${pad2(jd)}`,
        inMonth: false,
        isToday: prevYear === today.jy && prevMonth === today.jm && jd === today.jd,
        weekday
      });
    }

    for (let jd = 1; jd <= daysInMonth; jd += 1) {
      const g = jalaliToGregorian(year, month, jd);
      const weekday = cells.length % 7;
      cells.push({
        jy: year,
        jm: month,
        jd,
        gy: g.gy,
        gm: g.gm,
        gd: g.gd,
        dateKey: `${g.gy}-${pad2(g.gm)}-${pad2(g.gd)}`,
        jalaliKey: `${year}-${pad2(month)}-${pad2(jd)}`,
        inMonth: true,
        isToday: year === today.jy && month === today.jm && jd === today.jd,
        weekday
      });
    }

    let nextJd = 1;
    while (cells.length % 7 !== 0) {
      const g = jalaliToGregorian(nextYear, nextMonth, nextJd);
      const weekday = cells.length % 7;
      cells.push({
        jy: nextYear,
        jm: nextMonth,
        jd: nextJd,
        gy: g.gy,
        gm: g.gm,
        gd: g.gd,
        dateKey: `${g.gy}-${pad2(g.gm)}-${pad2(g.gd)}`,
        jalaliKey: `${nextYear}-${pad2(nextMonth)}-${pad2(nextJd)}`,
        inMonth: false,
        isToday: nextYear === today.jy && nextMonth === today.jm && nextJd === today.jd,
        weekday
      });
      nextJd += 1;
    }

    return cells;
  }

  function formatJalaliDate(iso) {
    const parts = getTehranDateParts(iso);
    if (!parts) return '—';
    const j = gregorianToJalali(parts.gy, parts.gm, parts.gd);
    return `${toFaDigits(j.jd)} ${JALALI_MONTHS[j.jm - 1]} ${toFaDigits(j.jy)}`;
  }

  function formatTime(iso) {
    const parts = getTehranDateParts(iso);
    if (!parts) return '—';
    return toFaDigits(`${pad2(parts.hh)}:${pad2(parts.mm)}`);
  }

  function formatJalaliDateTime(iso) {
    const parts = getTehranDateParts(iso);
    if (!parts) return '—';
    return `${formatJalaliDate(parts.date)} · ساعت ${formatTime(parts.date)}`;
  }

  function computeCodeFreeze(startIso) {
    const parts = getTehranDateParts(startIso);
    if (!parts) return '';
    const freezeDate = new Date(parts.date.getTime() - 4 * 60 * 60 * 1000);
    return formatJalaliDateTime(freezeDate);
  }

  /* ========================================================================
     مدیریت پالت رنگی و موتور صوتی
     ======================================================================== */
  function initThemeAndAudio() {
    const themeBtns = document.querySelectorAll('[data-set-theme]');
    let activeTheme = 'paper';
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved && VALID_THEMES.includes(saved)) {
        activeTheme = saved;
      }
    } catch {
      activeTheme = 'paper';
    }

    function applyTheme(theme) {
      const next = VALID_THEMES.includes(theme) ? theme : 'paper';
      document.documentElement.setAttribute('data-theme', next);
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch {
        // نادیده گرفتن محدودیت ذخیره‌سازی
      }
      themeBtns.forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-set-theme') === next);
      });
    }

    applyTheme(activeTheme);

    themeBtns.forEach((btn) => {
      if (btn.dataset.portalThemeBound === '1') return;
      btn.dataset.portalThemeBound = '1';
      btn.addEventListener('click', () => {
        applyTheme(btn.getAttribute('data-set-theme'));
        if (global.spatialAudio) {
          global.spatialAudio.playClick(580, 0.035);
        }
      });
    });

    if (!global.spatialAudio && typeof global.SpatialAudioEngine === 'function') {
      global.spatialAudio = new global.SpatialAudioEngine();
    }

    const audioBtns = document.querySelectorAll('[data-audio-toggle], #audio-toggle-btn');
    function syncAudioIcon(on) {
      audioBtns.forEach((btn) => {
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        const wave = btn.querySelector('[data-sound-wave]');
        const muteLine = btn.querySelector('[data-sound-mute]');
        if (wave) wave.classList.toggle('is-hidden', !on);
        if (muteLine) muteLine.classList.toggle('is-hidden', on);
      });
    }

    if (global.spatialAudio) {
      syncAudioIcon(Boolean(global.spatialAudio.enabled));
    }

    audioBtns.forEach((btn) => {
      if (btn.dataset.portalAudioBound === '1') return;
      btn.dataset.portalAudioBound = '1';
      btn.addEventListener('click', () => {
        if (!global.spatialAudio) return;
        const state = global.spatialAudio.toggle();
        syncAudioIcon(state);
      });
    });

    return {
      getTheme: () => document.documentElement.getAttribute('data-theme') || 'paper',
      setTheme: applyTheme
    };
  }

  /* ========================================================================
     سیستم اعلان (Toast)
     ======================================================================== */
  function toast(message, tone = 'info') {
    let container = document.getElementById('portal-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'portal-toast-container';
      container.className = 'fixed bottom-5 left-5 z-[80] flex flex-col gap-2 max-w-xs pointer-events-none';
      document.body.appendChild(container);
    }

    const normalizedTone = tone === 'error' ? 'danger' : tone;
    const item = document.createElement('div');
    item.className =
      'pointer-events-auto surface-sheet px-4 py-2.5 rounded-lg text-xs font-medium shadow-lg transition-all duration-200 translate-y-2 opacity-0 flex items-center gap-2';

    if (normalizedTone === 'danger') {
      item.style.borderColor = 'var(--danger)';
      item.style.color = 'var(--danger)';
    } else if (normalizedTone === 'warn') {
      item.style.borderColor = 'var(--warm)';
      item.style.color = 'var(--warm)';
    } else if (normalizedTone === 'success') {
      item.style.borderColor = 'var(--accent)';
      item.style.color = 'var(--accent)';
    }

    item.textContent = String(message ?? '');
    container.appendChild(item);

    requestAnimationFrame(() => {
      item.classList.remove('translate-y-2', 'opacity-0');
    });

    if (global.spatialAudio) {
      if (normalizedTone === 'success') global.spatialAudio.playSuccess();
      else global.spatialAudio.playClick(normalizedTone === 'danger' ? 320 : 520, 0.04);
    }

    setTimeout(() => {
      item.classList.add('translate-y-2', 'opacity-0');
      setTimeout(() => item.remove(), 220);
    }, 3600);
  }

  /* ========================================================================
     کلاینت یکپارچه API و مدیریت نشست
     ======================================================================== */
  async function api(path, options = {}) {
    const { skipAuthRedirect = false, headers: customHeaders, body, ...rest } = options || {};
    const headers = { ...(customHeaders || {}) };

    let finalBody = body;
    if (body !== undefined && body !== null && !(body instanceof FormData) && typeof body !== 'string') {
      finalBody = JSON.stringify(body);
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
    } else if (!(body instanceof FormData) && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(path, {
      credentials: 'same-origin',
      ...rest,
      headers,
      body: finalBody
    });

    let data = {};
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        data = await res.json();
      } catch {
        data = {};
      }
    } else {
      try {
        const text = await res.text();
        if (text) {
          try {
            data = JSON.parse(text);
          } catch {
            data = { message: text };
          }
        }
      } catch {
        data = {};
      }
    }

    if (res.status === 401 && !skipAuthRedirect) {
      global.location.href = 'login.html';
      const err = new Error(data.message || 'نشست کاربری منقضی شده است.');
      err.status = 401;
      err.code = data.error || 'UNAUTHORIZED';
      throw err;
    }

    if (res.status === 403 && data && data.error === 'PASSWORD_CHANGE_REQUIRED' && !skipAuthRedirect) {
      global.location.href = 'login.html?forcePassword=1';
      const err = new Error(data.message || 'لطفاً ابتدا کلمه عبور خود را تغییر دهید.');
      err.status = 403;
      err.code = 'PASSWORD_CHANGE_REQUIRED';
      throw err;
    }

    if (!res.ok) {
      const err = new Error(data.message || 'خطا در ارتباط با سرور');
      err.status = res.status;
      err.code = data.error || 'REQUEST_FAILED';
      err.data = data;
      throw err;
    }

    return data;
  }

  async function requireAuth(expectedRole) {
    const data = await api('/api/auth/me');
    const user = data && data.user;
    if (!user) {
      global.location.href = 'login.html';
      throw new Error('نیاز به ورود مجدد');
    }
    if (user.mustChangePassword) {
      global.location.href = 'login.html?forcePassword=1';
      throw new Error('تغییر کلمه عبور الزامی است');
    }
    if (expectedRole && user.role !== expectedRole) {
      global.location.href = user.role === 'instructor' ? 'instructor.html' : 'student.html';
      throw new Error('عدم تطابق نقش کاربری');
    }
    return {
      user,
      storageInfo: data.storageInfo || { persistent: true, driver: 'file' }
    };
  }

  async function logout() {
    try {
      await api('/api/auth/logout', { method: 'POST', skipAuthRedirect: true });
    } catch {
      // ادامه به صفحه ورود
    }
    global.location.href = 'login.html';
  }

  /* ========================================================================
     ویجت تعاملی تقویم جلالی (نمای ماهانه + لیست زمان‌بندی + مودال جزئیات)
     ======================================================================== */
  function getEventStart(ev) {
    return ev?.start || ev?.startAt || ev?.startTime || '';
  }

  function getEventEnd(ev) {
    return ev?.end || ev?.endAt || ev?.endTime || '';
  }

  function getEventStudentName(ev) {
    return ev?.studentName || ev?.matchedUserName || ev?.matchedStudentName || '';
  }

  function isEventMine(ev, currentUserId) {
    if (!currentUserId || !ev) return false;
    return ev.matchedUserId === currentUserId || ev.userId === currentUserId || ev.studentUserId === currentUserId;
  }

  function openBuiltInEventModal(ev, { showStudentName = true, currentUserId = null, onBookSlot = null } = {}) {
    const existing = document.getElementById('portal-calendar-event-modal');
    if (existing) existing.remove();

    const startIso = getEventStart(ev);
    const endIso = getEventEnd(ev);
    const phase = Number(ev.phase || 1);
    const phaseInfo = PHASE_META[phase] || PHASE_META[1];
    const modeInfo = MODE_META[ev.mode] || MODE_META.online_meet;
    const mine = isEventMine(ev, currentUserId);
    const isAvailable = Boolean(ev.isAvailable || (!ev.matchedUserId && ev.isAvailableSlot));
    const isPrivateOther = !showStudentName && !mine && !isAvailable;
    const freezeText = !isPrivateOther ? computeCodeFreeze(startIso) : '';
    const studentName = showStudentName ? getEventStudentName(ev) : '';
    const meetingHref = !isPrivateOther ? safeHref(ev.meetingUrl || ev.url || '') : '';
    const titleText = isPrivateOther
      ? 'زمان رزروشده'
      : isAvailable
        ? (ev.title || `تایم خالی ارائه — ${phaseInfo.shortLabel}`)
        : (ev.title || 'جلسه ارائه پروژه');

    const backdrop = document.createElement('div');
    backdrop.id = 'portal-calendar-event-modal';
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal-card space-y-4" role="dialog" aria-modal="true" aria-label="جزئیات نوبت ارائه">
        <div class="flex items-start justify-between gap-3 pb-3 hairline-b">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="phase-pill" data-phase="${esc(phase)}">${esc(phaseInfo.shortLabel)}</span>
              <span class="status-badge" data-tone="${esc(modeInfo.tone)}">${esc(modeInfo.label)}</span>
              ${mine ? '<span class="status-badge" data-tone="accent">نوبت شما</span>' : ''}
              ${isAvailable ? '<span class="status-badge" data-tone="accent">تایم خالی (قابل رزرو)</span>' : ''}
              ${isPrivateOther ? '<span class="status-badge" data-tone="neutral">رزروشده توسط دانشجو</span>' : ''}
            </div>
            <h3 class="type-subheading text-base m-0 pt-1">${esc(titleText)}</h3>
          </div>
          <button type="button" data-close-cal-modal class="btn-quiet py-1 px-2 text-xs">✕</button>
        </div>

        <dl class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs m-0">
          ${showStudentName && studentName ? `
            <div class="surface-well rounded-lg p-3">
              <dt class="type-kicker">دانشجو</dt>
              <dd class="font-bold m-0 mt-0.5">${esc(studentName)}</dd>
            </div>
          ` : ''}
          <div class="surface-well rounded-lg p-3">
            <dt class="type-kicker">تاریخ و ساعت ارائه</dt>
            <dd class="font-bold m-0 mt-0.5">${esc(formatJalaliDate(startIso))} · ${esc(formatTime(startIso))}${endIso ? ` تا ${esc(formatTime(endIso))}` : ''}</dd>
          </div>
          ${freezeText ? `
            <div class="portal-alert sm:col-span-2" data-tone="warn">
              <div class="font-bold">مهلت فریز کد (۴ ساعت پیش از ارائه):</div>
              <div class="mt-0.5">${esc(freezeText)}</div>
            </div>
          ` : ''}
          ${!isPrivateOther && ev.location ? `
            <div class="surface-well rounded-lg p-3 sm:col-span-2">
              <dt class="type-kicker">مکان / توضیحات دسترسی</dt>
              <dd class="font-medium m-0 mt-0.5">${esc(ev.location)}</dd>
            </div>
          ` : ''}
          ${meetingHref ? `
            <div class="sm:col-span-2">
              <a href="${esc(meetingHref)}" target="_blank" rel="noopener noreferrer" class="btn-solid w-full no-underline">ورود به لینک جلسه آنلاین ↗</a>
            </div>
          ` : ''}
          ${!isPrivateOther && (ev.note || ev.description) ? `
            <div class="surface-well rounded-lg p-3 sm:col-span-2">
              <dt class="type-kicker">توضیحات</dt>
              <dd class="m-0 mt-0.5 whitespace-pre-line">${esc(ev.note || ev.description)}</dd>
            </div>
          ` : ''}
          ${isPrivateOther ? `
            <div class="portal-alert sm:col-span-2" data-tone="neutral">
              این بازه زمانی قبلاً توسط یکی از دانشجویان رزرو شده است.
            </div>
          ` : ''}
          ${isAvailable && typeof onBookSlot === 'function' ? `
            <div class="sm:col-span-2 pt-1">
              <button type="button" data-book-cal-slot class="btn-solid w-full text-xs">رزرو این نوبت ارائه</button>
            </div>
          ` : ''}
        </dl>
      </div>
    `;

    function close() {
      backdrop.remove();
      document.removeEventListener('keydown', onKey);
    }

    function onKey(e) {
      if (e.key === 'Escape') close();
    }

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });
    backdrop.querySelector('[data-close-cal-modal]')?.addEventListener('click', close);
    backdrop.querySelector('[data-book-cal-slot]')?.addEventListener('click', () => {
      if (typeof onBookSlot === 'function') onBookSlot(ev, close);
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(backdrop);
  }

  function renderCalendarWidget(containerEl, opts = {}) {
    if (!containerEl) return null;

    let events = Array.isArray(opts.events) ? opts.events : [];
    let selectedPhase = opts.initialPhase ? String(opts.initialPhase) : 'all';
    let viewMode = opts.initialView === 'list' ? 'list' : 'month';
    const showStudentName = opts.showStudentName !== false;
    const currentUserId = opts.currentUserId || null;
    const onEventClick = typeof opts.onEventClick === 'function' ? opts.onEventClick : null;
    const onBookSlot = typeof opts.onBookSlot === 'function' ? opts.onBookSlot : null;

    const today = getTodayJalali();
    let curYear = today.jy;
    let curMonth = today.jm;

    // اگر در ماه جاری رویدادی نیست و رویدادی در آینده وجود دارد، ماه اولین رویداد آتی را نشان بده
    function alignInitialMonth() {
      const nowMs = Date.now();
      const sorted = events
        .map((ev) => ({ ev, parts: getTehranDateParts(getEventStart(ev)) }))
        .filter((x) => x.parts)
        .sort((a, b) => a.parts.date.getTime() - b.parts.date.getTime());

      const target = sorted.find((x) => x.parts.date.getTime() >= nowMs - 86400000) || sorted[0];
      if (target) {
        const j = gregorianToJalali(target.parts.gy, target.parts.gm, target.parts.gd);
        curYear = j.jy;
        curMonth = j.jm;
      }
    }
    alignInitialMonth();

    function getFilteredEvents() {
      return events.filter((ev) => {
        if (selectedPhase === 'all') return true;
        return String(ev.phase || 1) === String(selectedPhase);
      });
    }

    function handleEventSelect(ev) {
      if (onEventClick) {
        onEventClick(ev);
      } else {
        openBuiltInEventModal(ev, { showStudentName, currentUserId, onBookSlot });
      }
    }

    function render() {
      const filtered = getFilteredEvents();
      const byDate = new Map();
      const eventById = new Map();

      filtered.forEach((ev, idx) => {
        const eid = String(ev.id || `ev_${idx}`);
        eventById.set(eid, ev);
        const parts = getTehranDateParts(getEventStart(ev));
        if (!parts) return;
        const key = `${parts.gy}-${pad2(parts.gm)}-${pad2(parts.gd)}`;
        if (!byDate.has(key)) byDate.set(key, []);
        byDate.get(key).push({ ev, eid, parts });
      });

      byDate.forEach((list) => {
        list.sort((a, b) => a.parts.date.getTime() - b.parts.date.getTime());
      });

      const gridCells = getJalaliMonthGrid(curYear, curMonth);
      const monthEvents = filtered
        .map((ev, idx) => ({ ev, eid: String(ev.id || `ev_${idx}`), parts: getTehranDateParts(getEventStart(ev)) }))
        .filter((x) => x.parts)
        .sort((a, b) => a.parts.date.getTime() - b.parts.date.getTime());

      const phaseChips = [
        { key: 'all', label: 'همه فازها' },
        { key: '1', label: 'فاز ۱' },
        { key: '2', label: 'فاز ۲' },
        { key: '3', label: 'فاز ۳' },
        { key: '4', label: 'فاز ۴' }
      ];

      containerEl.innerHTML = `
        <div class="jalali-cal-wrap">
          <div class="jalali-cal-toolbar">
            <div class="flex flex-wrap items-center gap-2">
              <button type="button" data-cal-prev class="btn-quiet py-1.5 px-2.5 text-xs" title="ماه قبل">→</button>
              <div class="text-sm font-extrabold min-w-[120px] text-center">
                ${esc(JALALI_MONTHS[curMonth - 1])} ${esc(toFaDigits(curYear))}
              </div>
              <button type="button" data-cal-next class="btn-quiet py-1.5 px-2.5 text-xs" title="ماه بعد">←</button>
              <button type="button" data-cal-today class="btn-ghost-accent py-1 px-2.5 text-xs">امروز</button>
            </div>

            <div class="flex flex-wrap items-center gap-1.5">
              ${phaseChips.map((chip) => `
                <button type="button" data-cal-phase="${esc(chip.key)}" class="sim-mode-btn ${selectedPhase === chip.key ? 'is-active' : ''}">
                  ${esc(chip.label)}
                </button>
              `).join('')}
            </div>

            <div class="inline-flex items-center gap-1">
              <button type="button" data-cal-view="month" class="${viewMode === 'month' ? 'btn-solid' : 'btn-quiet'} py-1.5 px-3 text-xs">نمای ماهانه</button>
              <button type="button" data-cal-view="list" class="${viewMode === 'list' ? 'btn-solid' : 'btn-quiet'} py-1.5 px-3 text-xs">لیست زمان‌بندی</button>
            </div>
          </div>

          ${viewMode === 'month' ? `
            <div class="jalali-cal-weekdays">
              ${JALALI_WEEKDAYS.map((w, i) => `<div class="jalali-cal-weekday" title="${esc(JALALI_WEEKDAYS_FULL[i])}">${esc(w)}</div>`).join('')}
            </div>
            <div class="jalali-cal-grid">
              ${gridCells.map((cell) => {
                const items = byDate.get(cell.dateKey) || [];
                return `
                  <div class="jalali-cal-cell ${cell.inMonth ? '' : 'is-outside'} ${cell.isToday ? 'is-today' : ''}">
                    <div class="jalali-cal-day-head">
                      <span class="jalali-cal-day-num">${esc(toFaDigits(cell.jd))}</span>
                      ${items.length ? `<span class="text-[10px] font-medium" style="color:var(--ink-3)">${esc(toFaDigits(items.length))}</span>` : ''}
                    </div>
                    <div class="jalali-cal-events">
                      ${items.map(({ ev, eid }) => {
                        const phase = Number(ev.phase || 1);
                        const modeInfo = MODE_META[ev.mode] || MODE_META.online_meet;
                        const sName = getEventStudentName(ev);
                        const mine = isEventMine(ev, currentUserId);
                        const isAvail = Boolean(ev.isAvailable || (!ev.matchedUserId && ev.isAvailableSlot));
                        const isOtherBooked = !showStudentName && !mine && !isAvail;
                        const pillCls = mine ? 'is-mine' : isAvail ? 'is-available' : isOtherBooked ? 'is-booked-other' : '';
                        const titleText = mine
                          ? 'نوبت شما'
                          : isAvail
                            ? 'تایم خالی'
                            : isOtherBooked
                              ? 'رزروشده'
                              : (showStudentName && sName ? sName : (ev.title || 'ارائه'));
                        return `
                          <button type="button" data-cal-event-id="${esc(eid)}" class="jalali-cal-pill ${pillCls}" data-phase="${esc(phase)}">
                            <span class="font-bold truncate">${esc(titleText)}</span>
                            <span class="flex items-center justify-between gap-1 text-[10px]" style="color:var(--ink-2)">
                              <span>${esc(formatTime(getEventStart(ev)))}</span>
                              <span>${esc(modeInfo.shortLabel)}</span>
                            </span>
                          </button>
                        `;
                      }).join('')}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          ` : `
            <div class="p-4 space-y-2.5">
              ${monthEvents.length === 0 ? `
                <div class="empty-state text-xs">رویدادی مطابق فیلتر انتخاب‌شده ثبت نشده است.</div>
              ` : monthEvents.map(({ ev, eid }) => {
                const startIso = getEventStart(ev);
                const endIso = getEventEnd(ev);
                const phase = Number(ev.phase || 1);
                const phaseInfo = PHASE_META[phase] || PHASE_META[1];
                const modeInfo = MODE_META[ev.mode] || MODE_META.online_meet;
                const sName = getEventStudentName(ev);
                const mine = isEventMine(ev, currentUserId);
                const isAvail = Boolean(ev.isAvailable || (!ev.matchedUserId && ev.isAvailableSlot));
                const isOtherBooked = !showStudentName && !mine && !isAvail;
                const freeze = !isOtherBooked ? computeCodeFreeze(startIso) : '';
                const rowTitle = isOtherBooked
                  ? 'زمان رزروشده توسط یکی از دانشجویان'
                  : isAvail
                    ? (ev.title || `تایم خالی ارائه — ${phaseInfo.shortLabel}`)
                    : `${showStudentName && sName ? `${sName} — ` : ''}${ev.title || 'جلسه ارائه پروژه'}`;
                return `
                  <button type="button" data-cal-event-id="${esc(eid)}" class="w-full text-right surface-well hover:border-[var(--accent)] rounded-xl p-3.5 transition flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer ${mine ? 'ring-1 ring-[var(--accent)]' : ''}">
                    <div class="space-y-1">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span class="phase-pill" data-phase="${esc(phase)}">${esc(phaseInfo.shortLabel)}</span>
                        <span class="status-badge" data-tone="${esc(modeInfo.tone)}">${esc(modeInfo.label)}</span>
                        ${mine ? '<span class="status-badge" data-tone="accent">نوبت شما</span>' : ''}
                        ${isAvail ? '<span class="status-badge" data-tone="accent">تایم خالی (قابل رزرو)</span>' : ''}
                        ${isOtherBooked ? '<span class="status-badge" data-tone="neutral">رزروشده</span>' : ''}
                      </div>
                      <div class="text-sm font-bold">${esc(rowTitle)}</div>
                      ${freeze ? `<div class="text-[11px]" style="color:var(--warm)">فریز کد: ${esc(freeze)}</div>` : ''}
                    </div>
                    <div class="text-xs font-medium shrink-0" style="color:var(--ink-2)">
                      ${esc(formatJalaliDate(startIso))} · ${esc(formatTime(startIso))}${endIso ? ` تا ${esc(formatTime(endIso))}` : ''}
                    </div>
                  </button>
                `;
              }).join('')}
            </div>
          `}
        </div>
      `;

      containerEl.querySelector('[data-cal-prev]')?.addEventListener('click', () => {
        if (curMonth === 1) {
          curMonth = 12;
          curYear -= 1;
        } else {
          curMonth -= 1;
        }
        render();
      });

      containerEl.querySelector('[data-cal-next]')?.addEventListener('click', () => {
        if (curMonth === 12) {
          curMonth = 1;
          curYear += 1;
        } else {
          curMonth += 1;
        }
        render();
      });

      containerEl.querySelector('[data-cal-today]')?.addEventListener('click', () => {
        const t = getTodayJalali();
        curYear = t.jy;
        curMonth = t.jm;
        render();
      });

      containerEl.querySelectorAll('[data-cal-phase]').forEach((btn) => {
        btn.addEventListener('click', () => {
          selectedPhase = btn.getAttribute('data-cal-phase') || 'all';
          render();
        });
      });

      containerEl.querySelectorAll('[data-cal-view]').forEach((btn) => {
        btn.addEventListener('click', () => {
          viewMode = btn.getAttribute('data-cal-view') === 'list' ? 'list' : 'month';
          render();
        });
      });

      containerEl.querySelectorAll('[data-cal-event-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const eid = btn.getAttribute('data-cal-event-id');
          const ev = eventById.get(eid);
          if (ev) handleEventSelect(ev);
        });
      });
    }

    render();

    return {
      setEvents(nextEvents) {
        events = Array.isArray(nextEvents) ? nextEvents : [];
        render();
      },
      setPhase(nextPhase) {
        selectedPhase = nextPhase ? String(nextPhase) : 'all';
        render();
      },
      setView(nextView) {
        viewMode = nextView === 'list' ? 'list' : 'month';
        render();
      }
    };
  }

  global.PortalCommon = {
    THEME_KEY,
    VALID_THEMES,
    JALALI_MONTHS,
    JALALI_WEEKDAYS,
    JALALI_WEEKDAYS_FULL,
    PHASE_META,
    DELIVERY_STATUS_META,
    MODE_META,
    PRIORITY_META,
    api,
    initThemeAndAudio,
    toast,
    esc,
    safeHref,
    toFaDigits,
    toEnDigits,
    gregorianToJalali,
    jalaliToGregorian,
    isJalaliLeap,
    getJalaliMonthDays,
    getJalaliMonthGrid,
    getTodayJalali,
    formatJalaliDate,
    formatJalaliDateTime,
    formatTime,
    computeCodeFreeze,
    requireAuth,
    logout,
    renderCalendarWidget
  };
})(window);
