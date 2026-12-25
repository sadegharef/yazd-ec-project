/**
 * منطق کامل پنل استاد و دستیار تدریس — پرتال درس تجارت الکترونیکی دانشگاه یزد
 */
(function (global) {
  'use strict';

  const PC = global.PortalCommon;
  if (!PC) {
    console.error('PortalCommon یافت نشد.');
    return;
  }

  const {
    api,
    initThemeAndAudio,
    toast,
    esc,
    safeHref,
    toFaDigits,
    toEnDigits,
    formatJalaliDate,
    formatJalaliDateTime,
    formatTime,
    computeCodeFreeze,
    requireAuth,
    logout,
    renderCalendarWidget,
    PHASE_META,
    DELIVERY_STATUS_META,
    MODE_META,
    PRIORITY_META
  } = PC;

  const state = {
    user: null,
    storageInfo: { driver: 'file', persistent: true },
    stats: null,
    students: [],
    staff: [],
    rubric: [],
    rubricDraft: [],
    rubricDirty: false,
    rubricEditMode: false,
    rubricPhaseFilter: 'all',
    announcements: [],
    comments: [],
    calendarEvents: [],
    calendarConfig: {},
    courseInfo: null,
    activities: [],
    activeView: 'overview',
    studentSearch: '',
    studentFilter: 'all',
    studentsViewMode: 'table',
    quickPhase: 1,
    quickPhaseInitialized: false,
    quickPhaseFilter: 'all',
    quickPhaseSearch: '',
    quickPhaseDraft: {},
    calendarStudentFilter: 'all',
    unmatchedExpanded: false,
    viewingEventId: null,
    calendarWidget: null,
    drawer: {
      open: false,
      studentId: null,
      activeTab: 'info',
      student: null,
      comments: [],
      activities: [],
      events: [],
      commentPhaseFilter: 'all',
      editingCommentId: null,
      draftCriteriaScores: {},
      draftBonusScore: 0,
      draftFinalOverride: '',
      draftOverallNote: '',
      draftPublished: false
    }
  };

  /* ========================================================================
     ابزارهای کمکی عمومی
     ======================================================================== */
  function normalizeText(str) {
    return toEnDigits(String(str || ''))
      .replace(/\u064A/g, 'ی')
      .replace(/\u0643/g, 'ک')
      .toLowerCase()
      .trim();
  }

  function fullName(u) {
    return `${u?.firstName || ''} ${u?.lastName || ''}`.trim() || u?.username || '';
  }

  function cloneRubric(list) {
    return (Array.isArray(list) ? list : []).map((item) => ({
      ...item,
      levels: {
        excellent: item.levels?.excellent || '',
        good: item.levels?.good || '',
        acceptable: item.levels?.acceptable || '',
        needs_work: item.levels?.needs_work || ''
      }
    }));
  }

  function toLocalDatetimeInput(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fromLocalDatetimeInput(val) {
    const clean = String(val || '').trim();
    if (!clean) return null;
    const d = new Date(clean);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString();
  }

  function formatScore(val) {
    if (val === null || val === undefined || val === '') return '—';
    const num = Number(val);
    if (!Number.isFinite(num)) return '—';
    return toFaDigits(num.toFixed(2));
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('is-hidden');
    el.setAttribute('aria-hidden', 'false');
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('is-hidden');
    el.setAttribute('aria-hidden', 'true');
  }

  function confirmAction({ title = 'تایید عملیات', message = '', okLabel = 'تایید و ادامه', danger = true }) {
    return new Promise((resolve) => {
      const modal = document.getElementById('confirm-modal');
      const titleEl = document.getElementById('confirm-modal-title');
      const msgEl = document.getElementById('confirm-modal-message');
      const okBtn = document.getElementById('confirm-modal-ok');
      const cancelBtn = document.getElementById('confirm-modal-cancel');
      const closeBtn = document.getElementById('confirm-modal-close');

      titleEl.textContent = title;
      msgEl.textContent = message;
      okBtn.textContent = okLabel;
      okBtn.className = danger ? 'btn-danger-soft text-xs' : 'btn-solid text-xs';

      function cleanup(result) {
        okBtn.removeEventListener('click', onOk);
        cancelBtn.removeEventListener('click', onCancel);
        closeBtn.removeEventListener('click', onCancel);
        modal.removeEventListener('click', onBackdrop);
        document.removeEventListener('keydown', onKey);
        closeModal('confirm-modal');
        resolve(result);
      }

      function onOk() { cleanup(true); }
      function onCancel() { cleanup(false); }
      function onBackdrop(e) { if (e.target === modal) cleanup(false); }
      function onKey(e) { if (e.key === 'Escape') cleanup(false); }

      okBtn.addEventListener('click', onOk);
      cancelBtn.addEventListener('click', onCancel);
      closeBtn.addEventListener('click', onCancel);
      modal.addEventListener('click', onBackdrop);
      document.addEventListener('keydown', onKey);
      openModal('confirm-modal');
    });
  }

  /* ========================================================================
     ناوبری و سایدبار موبایل
     ======================================================================== */
  function setMobileSidebarOpen(isOpen) {
    const sidebar = document.getElementById('site-vertical-sidebar');
    const backdrop = document.getElementById('sidebar-backdrop');
    if (sidebar) sidebar.classList.toggle('is-open', isOpen);
    if (backdrop) backdrop.classList.toggle('is-open', isOpen);
  }

  function switchView(viewName) {
    const valid = ['overview', 'students', 'rubric', 'announcements', 'calendar', 'settings'];
    const target = valid.includes(viewName) ? viewName : 'overview';
    state.activeView = target;

    valid.forEach((v) => {
      const sec = document.getElementById(`view-${v}`);
      if (sec) sec.classList.toggle('is-hidden', v !== target);
    });

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-view') === target);
    });

    setMobileSidebarOpen(false);
    renderActiveView();
  }

  function renderActiveView() {
    switch (state.activeView) {
      case 'overview':
        renderOverview();
        break;
      case 'students':
        renderStudentsView();
        break;
      case 'rubric':
        renderRubricDesigner();
        break;
      case 'announcements':
        renderAnnouncementsView();
        break;
      case 'calendar':
        renderCalendarView();
        break;
      case 'settings':
        renderSettingsView();
        break;
      default:
        renderOverview();
    }
  }

  /* ========================================================================
     دریافت داده‌های داشبورد و به‌روزرسانی سربرگ/ناوبری
     ======================================================================== */
  async function loadDashboard({ preserveRubricDraft = false } = {}) {
    const res = await api('/api/instructor/dashboard');
    state.user = res.user;
    state.storageInfo = res.storageInfo || { driver: 'file', persistent: true };
    state.stats = res.stats || {};
    state.students = Array.isArray(res.students) ? res.students : [];
    state.staff = Array.isArray(res.staff) ? res.staff : [];
    state.rubric = Array.isArray(res.rubric) ? res.rubric : [];
    if (!preserveRubricDraft || !state.rubricDirty) {
      state.rubricDraft = cloneRubric(state.rubric);
      state.rubricDirty = false;
    }
    state.announcements = Array.isArray(res.announcements) ? res.announcements : [];
    state.comments = Array.isArray(res.comments) ? res.comments : [];
    state.calendarEvents = Array.isArray(res.calendarEvents) ? res.calendarEvents : [];
    state.calendarConfig = res.calendarConfig || {};
    state.courseInfo = res.courseInfo || state.courseInfo;
    state.activities = Array.isArray(res.activities) ? res.activities : [];

    renderShellHeader();
    renderStorageBanner();
    renderActiveView();
  }

  function renderShellHeader() {
    const nameEl = document.getElementById('instructor-user-name');
    const roleEl = document.getElementById('instructor-role-badge');
    const metaEl = document.getElementById('instructor-user-meta');
    const mobileBadge = document.getElementById('mobile-user-badge');

    if (state.courseInfo) {
      const ci = state.courseInfo;
      const sideCourse = document.getElementById('sidebar-course-title');
      const sideTerm = document.getElementById('sidebar-term-badge');
      if (sideCourse && ci.courseTitle) {
        sideCourse.textContent = ci.courseTitle;
      }
      if (sideTerm) {
        if (ci.termTitle) {
          sideTerm.textContent = ci.termTitle;
          sideTerm.classList.remove('is-hidden');
        } else {
          sideTerm.classList.add('is-hidden');
        }
      }
      if (ci.courseTitle) {
        document.title = `پنل استاد | درس ${ci.courseTitle}${ci.termTitle ? ` (${ci.termTitle})` : ''}`;
      }
    }

    if (nameEl) nameEl.textContent = fullName(state.user);
    const titleText = state.user?.title || 'استاد درس';
    if (roleEl) roleEl.textContent = titleText;
    if (mobileBadge) mobileBadge.textContent = titleText;
    if (metaEl) metaEl.textContent = state.user?.email || state.user?.username || '';

    const stuCountEl = document.getElementById('nav-students-count');
    if (stuCountEl) stuCountEl.textContent = toFaDigits(state.students.length);

    const annCountEl = document.getElementById('nav-announcements-count');
    if (annCountEl) annCountEl.textContent = toFaDigits(state.announcements.length);

    const unmatchedCount = state.calendarEvents.filter((e) => !e.matchedUserId).length;
    const unmatchedEl = document.getElementById('nav-unmatched-count');
    if (unmatchedEl) {
      unmatchedEl.textContent = toFaDigits(unmatchedCount);
      unmatchedEl.classList.toggle('is-hidden', unmatchedCount === 0);
    }
  }

  function renderStorageBanner() {
    const banner = document.getElementById('storage-warning-banner');
    if (!banner) return;
    if (state.storageInfo && state.storageInfo.persistent === false) {
      banner.classList.remove('is-hidden');
      banner.innerHTML = `
        <div class="font-bold">هشدار پایداری ذخیره‌سازی (حالت موقت روی Vercel)</div>
        <p class="m-0 text-xs leading-relaxed">
          در حال حاضر سامانه روی حافظه موقت سرور (<code>/tmp</code>) اجرا می‌شود و ممکن است در راه‌اندازی مجدد Vercel پاک شود.
          برای ذخیره‌سازی دائمی و رایگان، در تنظیمات پروژه Vercel یک پایگاه داده <strong>Upstash Redis</strong> رایگان بسازید و متغیرهای
          <code dir="ltr">UPSTASH_REDIS_REST_URL</code> و <code dir="ltr">UPSTASH_REDIS_REST_TOKEN</code>
          (یا <code dir="ltr">KV_REST_API_URL</code> و <code dir="ltr">KV_REST_API_TOKEN</code>) را تنظیم کنید.
        </p>
      `;
    } else {
      banner.classList.add('is-hidden');
      banner.innerHTML = '';
    }
  }

  /* ========================================================================
     نمای ۱: نمای کلی کلاس (Overview)
     ======================================================================== */
  function renderOverviewCourseBanner() {
    const banner = document.getElementById('overview-course-banner');
    if (!banner) return;
    const ci = state.courseInfo;
    if (!ci || (!ci.courseTitle && !ci.termTitle)) {
      banner.classList.add('is-hidden');
      banner.innerHTML = '';
      return;
    }

    const channelHref = safeHref(ci.courseChannelUrl || '');
    const termRange =
      ci.termStartDate || ci.termEndDate
        ? `${ci.termStartDate ? formatJalaliDate(`${ci.termStartDate}T12:00:00Z`) : '…'} تا ${ci.termEndDate ? formatJalaliDate(`${ci.termEndDate}T12:00:00Z`) : '…'}`
        : '';

    const chips = [];
    if (ci.courseCode) chips.push(`<span class="status-badge status-badge--neutral font-mono" dir="ltr">کد: ${esc(ci.courseCode)}</span>`);
    if (ci.classSchedule) chips.push(`<span class="text-[11px]" style="color:var(--ink-2)">${esc(ci.classSchedule)}</span>`);
    if (termRange) chips.push(`<span class="text-[11px]" style="color:var(--ink-3)">بازه ترم: ${esc(termRange)}</span>`);

    banner.classList.remove('is-hidden');
    banner.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="space-y-1 min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-bold text-sm">${esc(ci.courseTitle || 'تجارت الکترونیکی')}</span>
            ${ci.termTitle ? `<span class="status-badge status-badge--accent">${esc(ci.termTitle)}</span>` : ''}
            ${ci.university ? `<span class="text-[11px] hidden sm:inline" style="color:var(--ink-3)">· ${esc(ci.university)}</span>` : ''}
          </div>
          ${chips.length ? `<div class="flex flex-wrap items-center gap-2.5">${chips.join('')}</div>` : ''}
        </div>
        <div class="flex flex-wrap items-center gap-2 shrink-0">
          ${channelHref ? `<a href="${esc(channelHref)}" target="_blank" rel="noopener noreferrer" class="btn-ghost-accent py-1 px-2.5 text-xs no-underline">${esc(ci.courseChannelLabel || 'کانال درس')} ↗</a>` : ''}
          <button type="button" data-jump-view="settings" class="btn-quiet py-1 px-2.5 text-xs">ویرایش اطلاعات ترم</button>
        </div>
      </div>
    `;
  }

  function renderOverview() {
    renderOverviewCourseBanner();
    const stats = state.stats || {};
    const unmatchedCount = state.calendarEvents.filter((e) => !e.matchedUserId).length;

    const kpisEl = document.getElementById('overview-kpis');
    if (kpisEl) {
      const kpis = [
        {
          label: 'تعداد دانشجویان',
          value: toFaDigits(stats.totalStudents ?? state.students.length),
          sub: `${toFaDigits(stats.submittedSelfEvalCount || 0)} خودارزیابی ثبت‌شده`
        },
        {
          label: 'میانگین نمرات ثبت‌شده',
          value: stats.averageScore > 0 ? toFaDigits(Number(stats.averageScore).toFixed(2)) : '—',
          sub: `${toFaDigits(stats.publishedGradesCount || 0)} نمره منتشرشده`
        },
        {
          label: 'نوبت‌های ارائه پیش‌رو',
          value: toFaDigits(stats.upcomingEventsCount || 0),
          sub: unmatchedCount > 0
            ? `${toFaDigits(unmatchedCount)} رویداد نیازمند تخصیص`
            : 'همه نوبت‌ها متصل به دانشجو'
        },
        {
          label: 'نرخ تحویل فازها',
          value: `${toFaDigits(stats.deliveryRatePercent || 0)}٪`,
          sub: 'در مجموع ۴ فاز نیم‌سال'
        }
      ];

      kpisEl.innerHTML = kpis.map((k) => `
        <div class="kpi-card">
          <div class="kpi-card-label">${esc(k.label)}</div>
          <div class="kpi-card-value">${esc(k.value)}</div>
          <div class="kpi-card-sub">${esc(k.sub)}</div>
        </div>
      `).join('');
    }

    const breakdownEl = document.getElementById('overview-phase-breakdown');
    if (breakdownEl) {
      const total = Math.max(1, state.students.length);
      const countsMap = stats.phaseDeliveryCounts || {};
      breakdownEl.innerHTML = [1, 2, 3, 4].map((p) => {
        const c = countsMap[p] || { submitted: 0, late: 0, missed: 0, pending: 0 };
        const subPct = Math.round(((c.submitted || 0) / total) * 100);
        const latePct = Math.round(((c.late || 0) / total) * 100);
        const missPct = Math.round(((c.missed || 0) / total) * 100);
        const meta = PHASE_META[p];
        return `
          <div class="space-y-1.5">
            <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div class="flex items-center gap-2">
                <span class="phase-pill" data-phase="${esc(p)}">${esc(meta.shortLabel)}</span>
                <span class="font-medium">${esc(meta.label)}</span>
              </div>
              <div class="flex flex-wrap items-center gap-2.5 text-[11px]" style="color:var(--ink-2)">
                <span>تحویل: <strong style="color:var(--accent)">${esc(toFaDigits(c.submitted || 0))}</strong></span>
                <span>تأخیر: <strong style="color:var(--warm)">${esc(toFaDigits(c.late || 0))}</strong></span>
                <span>تحویل‌نشده: <strong style="color:var(--danger)">${esc(toFaDigits(c.missed || 0))}</strong></span>
                <span>در انتظار: <strong>${esc(toFaDigits(c.pending || 0))}</strong></span>
              </div>
            </div>
            <div class="portal-progress-track flex">
              <div style="width:${subPct}%;background:var(--accent)"></div>
              <div style="width:${latePct}%;background:var(--warm)"></div>
              <div style="width:${missPct}%;background:var(--danger)"></div>
            </div>
          </div>
        `;
      }).join('');
    }

    const upcomingEl = document.getElementById('overview-upcoming-events');
    if (upcomingEl) {
      const now = Date.now() - 3600000;
      const upcoming = state.calendarEvents
        .filter((e) => new Date(e.startAt || 0).getTime() >= now)
        .sort((a, b) => new Date(a.startAt) - new Date(b.startAt))
        .slice(0, 5);

      if (upcoming.length === 0) {
        upcomingEl.innerHTML = '<div class="empty-state text-xs py-6">نوبت ارائه پیش‌رویی ثبت نشده است.</div>';
      } else {
        upcomingEl.innerHTML = upcoming.map((ev) => {
          const p = Number(ev.phase || 1);
          const modeInfo = MODE_META[ev.mode] || MODE_META.online_meet;
          return `
            <button type="button" data-overview-event-id="${esc(ev.id)}" class="w-full text-right surface-well hover:border-[var(--accent)] rounded-lg p-3 transition space-y-1 cursor-pointer">
              <div class="flex items-center justify-between gap-2">
                <span class="phase-pill" data-phase="${esc(p)}">${esc(PHASE_META[p]?.shortLabel || `فاز ${p}`)}</span>
                <span class="status-badge" data-tone="${esc(modeInfo.tone)}">${esc(modeInfo.shortLabel)}</span>
              </div>
              <div class="text-xs font-bold truncate">${esc(ev.studentName || ev.title || 'جلسه ارائه')}</div>
              <div class="text-[11px]" style="color:var(--ink-3)">${esc(formatJalaliDateTime(ev.startAt))}</div>
            </button>
          `;
        }).join('');

        upcomingEl.querySelectorAll('[data-overview-event-id]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const id = btn.getAttribute('data-overview-event-id');
            const ev = state.calendarEvents.find((x) => x.id === id);
            if (ev) openCalendarEventDetailModal(ev);
          });
        });
      }
    }

    const feedEl = document.getElementById('overview-activity-feed');
    if (feedEl) {
      const items = state.activities.slice(0, 12);
      if (items.length === 0) {
        feedEl.innerHTML = '<div class="empty-state text-xs py-6">هنوز فعالیتی در سامانه ثبت نشده است.</div>';
      } else {
        feedEl.innerHTML = items.map((act) => `
          <div class="timeline-item space-y-1">
            <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]" style="color:var(--ink-3)">
              <div class="flex items-center gap-2">
                <span class="font-bold" style="color:var(--ink-1)">${esc(act.actorName || 'سیستم')}</span>
                ${act.phase > 0 ? `<span class="phase-pill" data-phase="${esc(act.phase)}">${esc(PHASE_META[act.phase]?.shortLabel || '')}</span>` : ''}
              </div>
              <span>${esc(formatJalaliDateTime(act.createdAt))}</span>
            </div>
            <div class="text-xs">${esc(act.summary)}</div>
          </div>
        `).join('');
      }
    }
  }

  /* ========================================================================
     نمای ۲: مدیریت دانشجویان و جدول کلاس
     ======================================================================== */
  function getFilteredStudents() {
    const q = normalizeText(state.studentSearch);
    const filter = state.studentFilter;

    return state.students.filter((stu) => {
      if (q) {
        const hay = normalizeText(
          `${stu.firstName} ${stu.lastName} ${stu.studentId} ${stu.project?.title || ''} ${stu.project?.domain || ''}`
        );
        if (!hay.includes(q)) return false;
      }

      if (filter === 'has_links') {
        const hasGh = Boolean(safeHref(stu.project?.githubUrl));
        const hasLive = Boolean(safeHref(stu.project?.liveSiteUrl));
        if (!hasGh && !hasLive) return false;
      } else if (filter === 'self_eval_submitted') {
        if (!stu.selfEvaluation?.submittedAt) return false;
      } else if (filter === 'grade_published') {
        if (!stu.evaluation?.published) return false;
      } else if (filter === 'has_missed') {
        const deliveries = stu.phaseDeliveries || {};
        const anyMissed = ['1', '2', '3', '4'].some((p) => deliveries[p]?.status === 'missed');
        if (!anyMissed) return false;
      } else if (filter === 'has_pending') {
        const deliveries = stu.phaseDeliveries || {};
        const anyPending = ['1', '2', '3', '4'].some((p) => (deliveries[p]?.status || 'pending') === 'pending');
        if (!anyPending) return false;
      }

      return true;
    });
  }

  function getTehranTodayDateKey() {
    try {
      const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Tehran',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
      return fmt.format(new Date());
    } catch {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
  }

  function getEventTehranDateKey(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    try {
      const fmt = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Tehran',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      });
      return fmt.format(d);
    } catch {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
  }

  function setStudentsViewMode(mode) {
    const target = mode === 'quick-phases' ? 'quick-phases' : 'table';
    state.studentsViewMode = target;

    if (target === 'quick-phases' && !state.quickPhaseInitialized) {
      const todayKey = getTehranTodayDateKey();
      const sorted = [...state.calendarEvents]
        .filter((e) => e.matchedUserId)
        .sort((a, b) => new Date(a.startAt) - new Date(b.startAt));
      const todayEvt = sorted.find((e) => getEventTehranDateKey(e.startAt) === todayKey);
      const nextEvt = sorted.find((e) => new Date(e.startAt).getTime() >= Date.now() - 3600000);
      const chosen = todayEvt || nextEvt || sorted[0];
      if (chosen && chosen.phase) {
        state.quickPhase = Math.min(4, Math.max(1, Number(chosen.phase) || 1));
      }
      state.quickPhaseInitialized = true;
    }

    document.querySelectorAll('[data-students-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-students-mode') === target);
    });
    document.getElementById('students-table-mode')?.classList.toggle('is-hidden', target !== 'table');
    document.getElementById('students-quick-phases-mode')?.classList.toggle('is-hidden', target !== 'quick-phases');

    renderStudentsView();
  }

  function getQuickPhaseKey(studentId, phase) {
    return `${studentId}:${phase}`;
  }

  function getEffectiveQuickPhaseValue(stu, phase) {
    const key = getQuickPhaseKey(stu.id, phase);
    const saved = stu.phaseDeliveries?.[phase] || { status: 'pending', note: '' };
    if (state.quickPhaseDraft[key]) {
      return state.quickPhaseDraft[key];
    }
    return {
      studentId: stu.id,
      phase: Number(phase),
      status: saved.status || 'pending',
      note: saved.note || ''
    };
  }

  function isQuickPhaseEntryDirty(stu, phase, candidate) {
    const saved = stu.phaseDeliveries?.[phase] || { status: 'pending', note: '' };
    const savedStatus = saved.status || 'pending';
    const savedNote = String(saved.note || '').trim();
    const nextStatus = candidate?.status || 'pending';
    const nextNote = String(candidate?.note || '').trim();
    return savedStatus !== nextStatus || savedNote !== nextNote;
  }

  function updateQuickPhaseSaveBar() {
    const bar = document.getElementById('quick-phase-save-bar');
    const countEl = document.getElementById('quick-phase-dirty-count');
    const saveBtn = document.getElementById('quick-phase-save-btn');
    const keys = Object.keys(state.quickPhaseDraft);
    const count = keys.length;
    if (bar) bar.classList.toggle('is-hidden', count === 0);
    if (countEl) countEl.textContent = `${toFaDigits(count)} تغییر`;
    if (saveBtn) saveBtn.textContent = count > 0 ? `ذخیره تغییرات (${toFaDigits(count)} مورد)` : 'ذخیره تغییرات';
  }

  function getStudentEventForPhase(studentId, phase) {
    const matches = state.calendarEvents
      .filter((e) => e.matchedUserId === studentId && Number(e.phase) === Number(phase))
      .sort((a, b) => new Date(a.startAt) - new Date(b.startAt));
    return matches[0] || null;
  }

  function getQuickPhaseRows() {
    const phase = Number(state.quickPhase || 1);
    const filter = state.quickPhaseFilter || 'all';
    const q = normalizeText(state.quickPhaseSearch);
    const todayKey = getTehranTodayDateKey();

    const rows = state.students.map((stu) => {
      const ev = getStudentEventForPhase(stu.id, phase);
      const effective = getEffectiveQuickPhaseValue(stu, phase);
      return { stu, ev, effective };
    }).filter(({ stu, ev, effective }) => {
      if (q) {
        const hay = normalizeText(`${stu.firstName} ${stu.lastName} ${stu.studentId} ${stu.project?.title || ''}`);
        if (!hay.includes(q)) return false;
      }
      if (filter === 'scheduled') return Boolean(ev);
      if (filter === 'today') return Boolean(ev && getEventTehranDateKey(ev.startAt) === todayKey);
      if (filter === 'pending') return (effective.status || 'pending') === 'pending';
      return true;
    });

    rows.sort((a, b) => {
      const aTime = a.ev ? new Date(a.ev.startAt).getTime() : Infinity;
      const bTime = b.ev ? new Date(b.ev.startAt).getTime() : Infinity;
      if (aTime !== bTime) return aTime - bTime;
      return (a.stu.lastName || '').localeCompare(b.stu.lastName || '', 'fa');
    });

    return rows;
  }

  function syncQuickPhaseRowDom(rowEl, stu, phase) {
    if (!rowEl) return;
    const key = getQuickPhaseKey(stu.id, phase);
    const draft = state.quickPhaseDraft[key];
    const effective = draft || getEffectiveQuickPhaseValue(stu, phase);
    const dirty = Boolean(draft);
    rowEl.classList.toggle('is-dirty', dirty);

    const dirtyBadge = rowEl.querySelector('[data-qp-dirty-badge]');
    if (dirtyBadge) dirtyBadge.classList.toggle('is-hidden', !dirty);

    rowEl.querySelectorAll('[data-qp-set-status]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-qp-set-status') === effective.status);
    });
  }

  function renderQuickPhasesView() {
    const listEl = document.getElementById('quick-phases-list');
    const summaryEl = document.getElementById('quick-phase-summary-line');
    if (!listEl) return;

    const phase = Number(state.quickPhase || 1);
    document.querySelectorAll('[data-quick-phase]').forEach((btn) => {
      btn.classList.toggle('is-active', Number(btn.getAttribute('data-quick-phase')) === phase);
    });
    const filterEl = document.getElementById('quick-phase-filter');
    if (filterEl) filterEl.value = state.quickPhaseFilter || 'all';

    const rows = getQuickPhaseRows();
    const scheduledCount = rows.filter((r) => Boolean(r.ev)).length;
    const hasPenaltyNote = phase <= 3 ? ' · تحویل‌نشدن در این فاز = کسر ۰.۵ نمره' : '';
    if (summaryEl) {
      summaryEl.textContent = `${PHASE_META[phase]?.label || `فاز ${phase}`} · ${toFaDigits(rows.length)} دانشجو در لیست (${toFaDigits(scheduledCount)} دارای نوبت تقویم)${hasPenaltyNote}`;
    }

    updateQuickPhaseSaveBar();

    if (rows.length === 0) {
      listEl.innerHTML = '<div class="empty-state text-xs">دانشجویی مطابق فیلتر انتخاب‌شده در این فاز یافت نشد.</div>';
      return;
    }

    const STATUS_BTNS = [
      { key: 'pending', label: 'در انتظار' },
      { key: 'submitted', label: 'تحویل ✓' },
      { key: 'late', label: 'تأخیر' },
      { key: 'missed', label: 'تحویل نشده' }
    ];

    listEl.innerHTML = rows.map(({ stu, ev, effective }) => {
      const key = getQuickPhaseKey(stu.id, phase);
      const isDirty = Boolean(state.quickPhaseDraft[key]);
      const meetHref = ev ? safeHref(ev.meetingUrl) : '';
      const modeInfo = ev ? (MODE_META[ev.mode] || MODE_META.online_meet) : null;

      return `
        <div class="quick-phase-row ${isDirty ? 'is-dirty' : ''}" data-qp-row="${esc(stu.id)}">
          <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" data-qp-open-student="${esc(stu.id)}" class="font-bold text-xs hover:underline bg-transparent border-0 p-0 cursor-pointer" style="color:var(--ink-1)">
                  ${esc(fullName(stu))}
                </button>
                <span class="font-mono text-[11px]" dir="ltr" style="color:var(--ink-3)">${esc(stu.studentId)}</span>
                <span data-qp-dirty-badge class="status-badge status-badge--accent text-[10px] px-1.5 py-0 ${isDirty ? '' : 'is-hidden'}">تغییر داده‌شده</span>
              </div>
              <div class="flex flex-wrap items-center gap-2 text-[11px]" style="color:var(--ink-3)">
                ${ev ? `
                  <span class="status-badge status-badge--neutral text-[10px] px-2 py-0">
                    ${esc(formatJalaliDate(ev.startAt))} · ${esc(formatTime(ev.startAt))}
                  </span>
                  <span class="status-badge text-[10px] px-1.5 py-0" data-tone="${esc(modeInfo.tone)}">${esc(modeInfo.shortLabel)}</span>
                  ${meetHref ? `<a href="${esc(meetHref)}" target="_blank" rel="noopener noreferrer" class="btn-ghost-accent py-0 px-2 text-[10px] no-underline">ورود به Meet ↗</a>` : ''}
                ` : '<span>بدون نوبت ثبت‌شده در این فاز</span>'}
                ${stu.project?.title ? `<span class="truncate max-w-[240px]">· ${esc(stu.project.title)}</span>` : ''}
              </div>
            </div>

            <div class="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
              <div class="quick-status-group" role="group" aria-label="وضعیت ارائه ${esc(fullName(stu))}">
                ${STATUS_BTNS.map((b) => `
                  <button
                    type="button"
                    data-qp-student="${esc(stu.id)}"
                    data-qp-set-status="${esc(b.key)}"
                    class="quick-status-btn ${effective.status === b.key ? 'is-active' : ''}"
                    data-status="${esc(b.key)}"
                  >${esc(b.label)}</button>
                `).join('')}
              </div>
              <input
                type="text"
                data-qp-note-input="${esc(stu.id)}"
                class="field-input py-1.5 text-xs sm:w-44"
                value="${esc(effective.note || '')}"
                placeholder="یادداشت کوتاه..."
              />
            </div>
          </div>
        </div>
      `;
    }).join('');

    listEl.querySelectorAll('[data-qp-open-student]').forEach((btn) => {
      btn.addEventListener('click', () => openStudentDrawer(btn.getAttribute('data-qp-open-student'), 'info'));
    });

    listEl.querySelectorAll('[data-qp-set-status]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const studentId = btn.getAttribute('data-qp-student');
        const status = btn.getAttribute('data-qp-set-status');
        const stu = state.students.find((s) => s.id === studentId);
        if (!stu) return;

        const key = getQuickPhaseKey(studentId, phase);
        const cur = getEffectiveQuickPhaseValue(stu, phase);
        const next = { studentId, phase, status, note: cur.note };
        if (isQuickPhaseEntryDirty(stu, phase, next)) {
          state.quickPhaseDraft[key] = next;
        } else {
          delete state.quickPhaseDraft[key];
        }
        const rowEl = listEl.querySelector(`[data-qp-row="${CSS.escape(studentId)}"]`);
        syncQuickPhaseRowDom(rowEl, stu, phase);
        updateQuickPhaseSaveBar();
      });
    });

    listEl.querySelectorAll('[data-qp-note-input]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const studentId = inp.getAttribute('data-qp-note-input');
        const stu = state.students.find((s) => s.id === studentId);
        if (!stu) return;

        const key = getQuickPhaseKey(studentId, phase);
        const cur = getEffectiveQuickPhaseValue(stu, phase);
        const next = { studentId, phase, status: cur.status, note: inp.value };
        if (isQuickPhaseEntryDirty(stu, phase, next)) {
          state.quickPhaseDraft[key] = next;
        } else {
          delete state.quickPhaseDraft[key];
        }
        const rowEl = listEl.querySelector(`[data-qp-row="${CSS.escape(studentId)}"]`);
        syncQuickPhaseRowDom(rowEl, stu, phase);
        updateQuickPhaseSaveBar();
      });
    });
  }

  function renderStudentsView() {
    document.querySelectorAll('[data-students-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-students-mode') === state.studentsViewMode);
    });
    document.getElementById('students-table-mode')?.classList.toggle('is-hidden', state.studentsViewMode !== 'table');
    document.getElementById('students-quick-phases-mode')?.classList.toggle('is-hidden', state.studentsViewMode !== 'quick-phases');

    if (state.studentsViewMode === 'quick-phases') {
      renderQuickPhasesView();
      return;
    }

    const tbody = document.getElementById('students-table-body');
    if (!tbody) return;

    const list = getFilteredStudents();
    if (list.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="6" class="p-8 text-center text-xs" style="color:var(--ink-3)">
            دانشجویی مطابق جستجو یا فیلتر انتخاب‌شده یافت نشد.
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = list.map((stu) => {
      const gh = safeHref(stu.project?.githubUrl);
      const live = safeHref(stu.project?.liveSiteUrl);
      const deliveries = stu.phaseDeliveries || {};
      const selfSub = stu.selfEvaluation?.submittedAt;
      const hasDraft = !selfSub && Object.keys(stu.selfEvaluation?.items || {}).length > 0;
      const evalObj = stu.evaluation || {};
      const hasGrade = evalObj.gradedAt || typeof evalObj.finalScore === 'number';

      const phaseChips = [1, 2, 3, 4].map((p) => {
        const st = deliveries[p]?.status || 'pending';
        const meta = DELIVERY_STATUS_META[st] || DELIVERY_STATUS_META.pending;
        return `<button type="button" data-open-student-phases="${esc(stu.id)}" class="status-badge px-2 py-0.5 text-[10px] cursor-pointer hover:opacity-85 transition" data-tone="${esc(meta.tone)}" title="فاز ${esc(toFaDigits(p))}: ${esc(meta.label)} (کلیک برای ویرایش)">${esc(toFaDigits(p))}</button>`;
      }).join('');

      return `
        <tr class="hover:bg-[var(--bg-hover)] transition">
          <td class="py-3 px-4 align-top">
            <div class="font-bold text-xs">${esc(fullName(stu))}</div>
            <div class="flex flex-wrap items-center gap-1.5 mt-1">
              <span class="font-mono text-[11px]" dir="ltr" style="color:var(--ink-3)">${esc(stu.studentId)}</span>
              ${stu.mustChangePassword ? '<span class="status-badge status-badge--warm text-[10px] px-1.5 py-0">رمز اولیه</span>' : ''}
            </div>
          </td>
          <td class="py-3 px-4 align-top">
            <div class="font-medium text-xs">${stu.project?.title ? esc(stu.project.title) : '<span style="color:var(--ink-3)">عنوان پروژه ثبت نشده</span>'}</div>
            ${stu.project?.domain ? `<div class="text-[11px] mt-0.5" style="color:var(--ink-3)">${esc(stu.project.domain)}</div>` : ''}
            <div class="flex flex-wrap items-center gap-1.5 mt-1.5">
              ${gh ? `<a href="${esc(gh)}" target="_blank" rel="noopener noreferrer" class="btn-ghost-accent py-0.5 px-2 text-[10px] no-underline">GitHub ↗</a>` : '<span class="text-[10px]" style="color:var(--ink-3)">بدون GitHub</span>'}
              ${live ? `<a href="${esc(live)}" target="_blank" rel="noopener noreferrer" class="btn-ghost-accent py-0.5 px-2 text-[10px] no-underline">Live ↗</a>` : '<span class="text-[10px]" style="color:var(--ink-3)">بدون سایت</span>'}
            </div>
          </td>
          <td class="py-3 px-4 align-top">
            <div class="flex items-center gap-1">${phaseChips}</div>
            ${evalObj.milestonePenalty > 0 ? `<div class="text-[10px] mt-1 font-semibold" style="color:var(--danger)">جریمه فاز: -${esc(toFaDigits(evalObj.milestonePenalty))}</div>` : ''}
          </td>
          <td class="py-3 px-4 align-top">
            ${selfSub
              ? `<span class="status-badge status-badge--accent">ثبت نهایی</span><div class="text-[10px] mt-1" style="color:var(--ink-3)">${esc(formatJalaliDate(selfSub))}</div>`
              : hasDraft
                ? '<span class="status-badge status-badge--warm">پیش‌نویس</span>'
                : '<span class="status-badge status-badge--neutral">ثبت نشده</span>'}
          </td>
          <td class="py-3 px-4 align-top">
            <div class="font-bold text-sm font-mono">${hasGrade ? esc(formatScore(evalObj.finalScore)) : '—'}</div>
            <div class="mt-1">
              ${evalObj.published
                ? '<span class="status-badge status-badge--accent text-[10px]">منتشرشده</span>'
                : hasGrade
                  ? '<span class="status-badge status-badge--warm text-[10px]">پیش‌نویس</span>'
                  : '<span class="status-badge status-badge--neutral text-[10px]">ارزیابی‌نشده</span>'}
            </div>
          </td>
          <td class="py-3 px-4 align-top text-left">
            <button type="button" data-open-student="${esc(stu.id)}" class="btn-solid py-1.5 px-3 text-xs">
              پرونده و ارزیابی
            </button>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-open-student]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openStudentDrawer(btn.getAttribute('data-open-student'), 'info');
      });
    });

    tbody.querySelectorAll('[data-open-student-phases]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openStudentDrawer(btn.getAttribute('data-open-student-phases'), 'phases');
      });
    });
  }

  /* ========================================================================
     کشوی پرونده و ارزیابی دانشجو (۵ تب)
     ======================================================================== */
  async function openStudentDrawer(studentId, initialTab = 'info') {
    const backdrop = document.getElementById('student-drawer-backdrop');
    if (!backdrop) return;

    state.drawer.open = true;
    state.drawer.studentId = studentId;
    state.drawer.activeTab = initialTab;
    state.drawer.editingCommentId = null;

    backdrop.classList.add('is-open');
    backdrop.setAttribute('aria-hidden', 'false');

    const bodyEl = document.getElementById('drawer-tab-content');
    if (bodyEl) {
      bodyEl.innerHTML = '<div class="text-xs py-8 text-center" style="color:var(--ink-3)">در حال بارگذاری پرونده دانشجو...</div>';
    }

    try {
      await refreshStudentDrawerData();
    } catch (err) {
      toast(err.message || 'خطا در دریافت اطلاعات دانشجو', 'danger');
    }
  }

  async function refreshStudentDrawerData() {
    const res = await api(`/api/instructor/students/${encodeURIComponent(state.drawer.studentId)}`);
    state.drawer.student = res.student;
    state.drawer.comments = Array.isArray(res.comments) ? res.comments : [];
    state.drawer.activities = Array.isArray(res.activities) ? res.activities : [];
    state.drawer.events = Array.isArray(res.events) ? res.events : [];

    // همگام‌سازی پیش‌نویس نمره‌دهی از روی داده سرور
    const evalObj = res.student?.evaluation || {};
    state.drawer.draftCriteriaScores = {};
    for (const item of state.rubric) {
      const existing = evalObj.criteriaScores?.[item.id];
      state.drawer.draftCriteriaScores[item.id] = {
        score: existing && existing.score !== undefined && existing.score !== null ? existing.score : '',
        note: existing?.note || ''
      };
    }
    state.drawer.draftBonusScore = evalObj.bonusScore || 0;
    state.drawer.draftFinalOverride =
      evalObj.finalScoreOverride !== null && evalObj.finalScoreOverride !== undefined
        ? String(evalObj.finalScoreOverride)
        : '';
    state.drawer.draftOverallNote = evalObj.overallNote || '';
    state.drawer.draftPublished = Boolean(evalObj.published);

    renderDrawerHeader();
    renderDrawerTabs();
  }

  function closeStudentDrawer() {
    const backdrop = document.getElementById('student-drawer-backdrop');
    if (!backdrop) return;
    state.drawer.open = false;
    backdrop.classList.remove('is-open');
    backdrop.setAttribute('aria-hidden', 'true');
  }

  function renderDrawerHeader() {
    const stu = state.drawer.student;
    if (!stu) return;
    const nameEl = document.getElementById('drawer-student-name');
    const metaEl = document.getElementById('drawer-student-meta');
    if (nameEl) nameEl.textContent = fullName(stu);
    if (metaEl) metaEl.textContent = `${stu.studentId} · ${stu.email || ''}`;
  }

  function renderDrawerTabs() {
    document.querySelectorAll('[data-student-tab]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-student-tab') === state.drawer.activeTab);
    });

    const container = document.getElementById('drawer-tab-content');
    if (!container || !state.drawer.student) return;

    switch (state.drawer.activeTab) {
      case 'info':
        renderDrawerInfoTab(container);
        break;
      case 'phases':
        renderDrawerPhasesTab(container);
        break;
      case 'rubric':
        renderDrawerRubricTab(container);
        break;
      case 'comments':
        renderDrawerCommentsTab(container);
        break;
      case 'calendar':
        renderDrawerCalendarTab(container);
        break;
      default:
        renderDrawerInfoTab(container);
    }
  }

  function renderDrawerInfoTab(container) {
    const stu = state.drawer.student;
    const proj = stu.project || {};
    const gh = safeHref(proj.githubUrl);
    const live = safeHref(proj.liveSiteUrl);

    container.innerHTML = `
      <div class="surface-sheet rounded-xl p-4 space-y-3">
        <div class="flex items-center justify-between gap-2 pb-2 hairline-b">
          <h3 class="type-subheading text-sm m-0">اطلاعات و لینک‌های پروژه</h3>
          ${stu.mustChangePassword
            ? '<span class="status-badge status-badge--warm">هنوز رمز اولیه را تغییر نداده است</span>'
            : '<span class="status-badge status-badge--accent">حساب فعال</span>'}
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div class="surface-well rounded-lg p-3">
            <div class="type-kicker">عنوان پروژه</div>
            <div class="font-bold mt-0.5">${proj.title ? esc(proj.title) : '<span style="color:var(--ink-3)">ثبت نشده</span>'}</div>
          </div>
          <div class="surface-well rounded-lg p-3">
            <div class="type-kicker">دامنه کسب‌وکار</div>
            <div class="font-bold mt-0.5">${proj.domain ? esc(proj.domain) : '<span style="color:var(--ink-3)">ثبت نشده</span>'}</div>
          </div>
          <div class="surface-well rounded-lg p-3 sm:col-span-2">
            <div class="type-kicker">خلاصه پروژه</div>
            <div class="mt-1 whitespace-pre-line">${proj.summary ? esc(proj.summary) : '<span style="color:var(--ink-3)">توضیحی ثبت نشده است.</span>'}</div>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2 pt-1">
          ${gh
            ? `<a href="${esc(gh)}" target="_blank" rel="noopener noreferrer" class="btn-solid text-xs no-underline">مشاهده مخزن GitHub ↗</a>`
            : '<span class="status-badge status-badge--neutral">لینک GitHub ثبت نشده</span>'}
          ${live
            ? `<a href="${esc(live)}" target="_blank" rel="noopener noreferrer" class="btn-ghost-accent text-xs no-underline">مشاهده وب‌سایت مستقرشده ↗</a>`
            : '<span class="status-badge status-badge--neutral">لینک سایت ثبت نشده</span>'}
        </div>
      </div>

      <form id="drawer-edit-student-form" class="surface-sheet rounded-xl p-4 space-y-3">
        <h3 class="type-subheading text-sm m-0 pb-2 hairline-b">ویرایش مشخصات دانشجو</h3>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label for="ds-first-name" class="field-label">نام</label>
            <input id="ds-first-name" type="text" class="field-input" value="${esc(stu.firstName)}" required />
          </div>
          <div>
            <label for="ds-last-name" class="field-label">نام خانوادگی</label>
            <input id="ds-last-name" type="text" class="field-input" value="${esc(stu.lastName)}" required />
          </div>
          <div>
            <label for="ds-email" class="field-label">ایمیل</label>
            <input id="ds-email" type="email" dir="ltr" class="field-input text-left font-mono" value="${esc(stu.email || '')}" />
          </div>
          <div>
            <label for="ds-phone" class="field-label">شماره تماس</label>
            <input id="ds-phone" type="text" dir="ltr" class="field-input text-left font-mono" value="${esc(stu.phone || '')}" />
          </div>
        </div>
        <div class="flex justify-end">
          <button type="submit" class="btn-solid text-xs">ذخیره مشخصات</button>
        </div>
      </form>

      <div class="surface-sheet rounded-xl p-4 space-y-3">
        <h3 class="type-subheading text-sm m-0 pb-2 hairline-b">مدیریت دسترسی و پرونده</h3>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <button type="button" id="ds-reset-pass-btn" class="btn-quiet text-xs">بازنشانی کلمه عبور به شماره دانشجویی</button>
          <button type="button" id="ds-delete-student-btn" class="btn-danger-soft text-xs">حذف پرونده دانشجو</button>
        </div>
      </div>
    `;

    container.querySelector('#drawer-edit-student-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await api(`/api/instructor/students/${encodeURIComponent(stu.id)}`, {
          method: 'PUT',
          body: {
            firstName: container.querySelector('#ds-first-name').value.trim(),
            lastName: container.querySelector('#ds-last-name').value.trim(),
            email: container.querySelector('#ds-email').value.trim(),
            phone: container.querySelector('#ds-phone').value.trim()
          }
        });
        toast('مشخصات دانشجو ذخیره شد.', 'success');
        await refreshStudentDrawerData();
        await loadDashboard({ preserveRubricDraft: true });
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    container.querySelector('#ds-reset-pass-btn')?.addEventListener('click', async () => {
      const ok = await confirmAction({
        title: 'بازنشانی کلمه عبور',
        message: `کلمه عبور ${fullName(stu)} (${stu.studentId}) به شماره دانشجویی بازنشانی شود و تغییر رمز در ورود بعدی الزامی گردد؟`,
        okLabel: 'بازنشانی کلمه عبور',
        danger: false
      });
      if (!ok) return;
      try {
        const res = await api(`/api/instructor/students/${encodeURIComponent(stu.id)}/reset-password`, {
          method: 'POST'
        });
        toast(res.message || 'کلمه عبور بازنشانی شد.', 'success');
        await refreshStudentDrawerData();
        await loadDashboard({ preserveRubricDraft: true });
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    container.querySelector('#ds-delete-student-btn')?.addEventListener('click', async () => {
      const ok = await confirmAction({
        title: 'حذف دائمی پرونده دانشجو',
        message: `آیا از حذف کامل پرونده «${fullName(stu)}» با شماره دانشجویی ${stu.studentId} مطمئن هستید؟ تمامی کامنت‌ها و نمرات او حذف خواهد شد.`,
        okLabel: 'حذف پرونده',
        danger: true
      });
      if (!ok) return;
      try {
        await api(`/api/instructor/students/${encodeURIComponent(stu.id)}`, { method: 'DELETE' });
        toast('پرونده دانشجو حذف شد.', 'success');
        closeStudentDrawer();
        await loadDashboard({ preserveRubricDraft: true });
      } catch (err) {
        toast(err.message, 'danger');
      }
    });
  }

  function renderDrawerPhasesTab(container) {
    const stu = state.drawer.student;
    const deliveries = stu.phaseDeliveries || {};

    function calcPenaltyFromDom() {
      let missed = 0;
      for (const p of ['1', '2', '3']) {
        const sel = container.querySelector(`[data-phase-status="${p}"]`);
        if (sel && sel.value === 'missed') missed += 1;
      }
      return Number((missed * 0.5).toFixed(2));
    }

    container.innerHTML = `
      <form id="drawer-phases-form" class="space-y-4">
        <div id="phases-penalty-banner" class="portal-alert text-xs" data-tone="warn"></div>
        <div class="grid grid-cols-1 gap-3">
          ${[1, 2, 3, 4].map((p) => {
            const cur = deliveries[p] || { status: 'pending', note: '', updatedAt: null };
            const hasPenaltyRisk = p <= 3;
            return `
              <div class="surface-sheet rounded-xl p-4 space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span class="phase-pill" data-phase="${esc(p)}">${esc(PHASE_META[p].shortLabel)}</span>
                    <span class="text-xs font-bold">${esc(PHASE_META[p].label)}</span>
                  </div>
                  ${hasPenaltyRisk ? '<span class="text-[11px]" style="color:var(--warm)">تحویل‌نشدن = کسر ۰.۵ نمره</span>' : '<span class="text-[11px]" style="color:var(--ink-3)">فاز نهایی</span>'}
                </div>

                <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label class="field-label">وضعیت تحویل</label>
                    <select data-phase-status="${esc(p)}" class="field-input">
                      <option value="pending" ${cur.status === 'pending' ? 'selected' : ''}>در انتظار</option>
                      <option value="submitted" ${cur.status === 'submitted' ? 'selected' : ''}>تحویل داده شده</option>
                      <option value="late" ${cur.status === 'late' ? 'selected' : ''}>تحویل با تأخیر</option>
                      <option value="missed" ${cur.status === 'missed' ? 'selected' : ''}>تحویل نشده ${hasPenaltyRisk ? '(-۰.۵)' : ''}</option>
                    </select>
                  </div>
                  <div class="sm:col-span-2">
                    <label class="field-label">توضیح تحویل (نمایش برای دانشجو)</label>
                    <input type="text" data-phase-note="${esc(p)}" class="field-input" value="${esc(cur.note || '')}" placeholder="مثلاً تحویل در جلسه حضوری با تاخیر جزئی..." />
                  </div>
                </div>
                ${cur.updatedAt ? `<div class="text-[10px]" style="color:var(--ink-3)">آخرین تغییر: ${esc(formatJalaliDateTime(cur.updatedAt))}</div>` : ''}
              </div>
            `;
          }).join('')}
        </div>
        <div class="flex justify-end">
          <button type="submit" class="btn-solid text-xs">ذخیره وضعیت تحویل فازها</button>
        </div>
      </form>
    `;

    function updatePenaltyBanner() {
      const pen = calcPenaltyFromDom();
      const banner = container.querySelector('#phases-penalty-banner');
      if (!banner) return;
      if (pen > 0) {
        banner.setAttribute('data-tone', 'danger');
        banner.innerHTML = `<strong>جریمه تحویل‌نشدن فازهای ۱ تا ۳:</strong> کسر <strong>${esc(toFaDigits(pen))} نمره</strong> از نمره قطعی پروژه اعمال خواهد شد.`;
      } else {
        banner.setAttribute('data-tone', 'accent');
        banner.textContent = 'در حال حاضر جریمه‌ای بابت تحویل‌نشدن فازهای ۱ تا ۳ برای این دانشجو وجود ندارد.';
      }
    }

    updatePenaltyBanner();
    container.querySelectorAll('[data-phase-status]').forEach((sel) => {
      sel.addEventListener('change', updatePenaltyBanner);
    });

    container.querySelector('#drawer-phases-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const phaseDeliveries = {};
      for (const p of ['1', '2', '3', '4']) {
        phaseDeliveries[p] = {
          status: container.querySelector(`[data-phase-status="${p}"]`).value,
          note: container.querySelector(`[data-phase-note="${p}"]`).value.trim()
        };
      }
      try {
        await api(`/api/instructor/students/${encodeURIComponent(stu.id)}/phases`, {
          method: 'PUT',
          body: { phaseDeliveries }
        });
        toast('وضعیت تحویل فازها ذخیره و نمره بازمحاسبه شد.', 'success');
        await refreshStudentDrawerData();
        await loadDashboard({ preserveRubricDraft: true });
      } catch (err) {
        toast(err.message, 'danger');
      }
    });
  }

  function renderDrawerRubricTab(container) {
    const stu = state.drawer.student;
    const selfEval = stu.selfEvaluation || { items: {}, submittedAt: null };
    const evalObj = stu.evaluation || {};
    const milestonePenalty = Number(evalObj.milestonePenalty || 0);
    const hasRubricBonusItems = state.rubric.some((r) => r.isBonus);

    const LEVEL_LABELS = {
      excellent: 'عالی',
      good: 'خوب',
      acceptable: 'قابل قبول',
      needs_work: 'نیازمند بهبود'
    };

    function computeLiveSummary() {
      let coreScore = 0;
      let rubricBonus = 0;
      for (const item of state.rubric) {
        const entry = state.drawer.draftCriteriaScores[item.id];
        if (entry && entry.score !== '' && entry.score !== null && entry.score !== undefined) {
          const val = Math.min(Number(item.maxScore || 0), Math.max(0, Number(entry.score) || 0));
          if (item.isBonus) rubricBonus += val;
          else coreScore += val;
        }
      }
      coreScore = Number(coreScore.toFixed(2));
      rubricBonus = Number(rubricBonus.toFixed(2));
      const bonusScore = rubricBonus > 0
        ? rubricBonus
        : Math.min(2, Math.max(0, Number(state.drawer.draftBonusScore) || 0));
      const computedFinal = Number((Math.max(0, coreScore - milestonePenalty) + bonusScore).toFixed(2));
      const rawOv = String(state.drawer.draftFinalOverride ?? '').trim();
      const hasOverride = rawOv !== '' && Number.isFinite(Number(rawOv));
      const finalScore = hasOverride ? Number(Number(rawOv).toFixed(2)) : computedFinal;
      return { coreScore, rubricBonus, bonusScore, computedFinal, hasOverride, finalScore };
    }

    container.innerHTML = `
      <div class="space-y-4">
        <div class="surface-sheet rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div class="space-y-0.5">
            <div class="text-xs font-bold">
              وضعیت خودارزیابی دانشجو:
              ${selfEval.submittedAt
                ? `<span class="status-badge status-badge--accent mr-1">ثبت نهایی در ${esc(formatJalaliDate(selfEval.submittedAt))}</span>`
                : Object.keys(selfEval.items || {}).length > 0
                  ? '<span class="status-badge status-badge--warm mr-1">پیش‌نویس ذخیره شده</span>'
                  : '<span class="status-badge status-badge--neutral mr-1">هنوز ثبت نشده</span>'}
            </div>
            <div class="type-caption">می‌توانید نمرات خودارزیابی را کپی کرده و سپس به صلاحدید خود تعدیل کنید.</div>
          </div>
          <button type="button" id="copy-self-eval-btn" class="btn-ghost-accent text-xs">کپی نمرات خودارزیابی</button>
        </div>

        <div class="space-y-3" id="drawer-rubric-criteria">
          ${state.rubric.map((item) => {
            const selfItem = selfEval.items?.[item.id];
            const draftItem = state.drawer.draftCriteriaScores[item.id] || { score: '', note: '' };
            const pMeta = PHASE_META[item.phase] || PHASE_META[1];
            return `
              <div class="surface-sheet rounded-xl p-4 space-y-3">
                <div class="flex flex-wrap items-start justify-between gap-2 pb-2 hairline-b">
                  <div class="space-y-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="phase-pill" data-phase="${esc(item.phase)}">${esc(pMeta.shortLabel)}</span>
                      ${item.isBonus ? '<span class="status-badge status-badge--warm">تشویقی (Bonus)</span>' : ''}
                      ${item.source ? `<span class="text-[11px]" style="color:var(--ink-3)">${esc(item.source)}</span>` : ''}
                    </div>
                    <h4 class="type-subheading text-sm m-0">${esc(item.title)}</h4>
                  </div>
                  <div class="text-xs text-left shrink-0 space-y-0.5">
                    <div>حداکثر نمره: <strong>${esc(toFaDigits(item.maxScore))}</strong></div>
                    <div class="text-[11px]" style="color:var(--ink-3)">حداقل قبولی: ${esc(toFaDigits(item.passThreshold))}</div>
                  </div>
                </div>

                ${item.passCriteria ? `<div class="text-[11px]" style="color:var(--ink-2)"><strong>معیار قبولی:</strong> ${esc(item.passCriteria)}</div>` : ''}

                <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <!-- خودارزیابی دانشجو -->
                  <div class="surface-well rounded-lg p-3 space-y-1.5 text-xs">
                    <div class="type-kicker">خودارزیابی دانشجو</div>
                    ${selfItem ? `
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="font-bold font-mono text-sm">${esc(formatScore(selfItem.score))}</span>
                        ${selfItem.level ? `<span class="rubric-level-pill" data-level="${esc(selfItem.level)}" data-static="1">${esc(LEVEL_LABELS[selfItem.level] || selfItem.level)}</span>` : ''}
                        <span class="status-badge" data-tone="${selfItem.metPass ? 'accent' : 'neutral'}">${selfItem.metPass ? 'معیار قبولی احراز شده' : 'احراز نشده'}</span>
                      </div>
                      ${selfItem.note ? `<p class="m-0 text-[11px] whitespace-pre-line" style="color:var(--ink-2)">${esc(selfItem.note)}</p>` : '<div class="text-[11px]" style="color:var(--ink-3)">بدون توضیح</div>'}
                    ` : '<div class="text-[11px]" style="color:var(--ink-3)">خودارزیابی برای این معیار ثبت نشده است.</div>'}
                  </div>

                  <!-- نمره استاد -->
                  <div class="space-y-2">
                    <div>
                      <label class="field-label">نمره استاد (از ${esc(toFaDigits(item.maxScore))})</label>
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        max="${esc(item.maxScore)}"
                        data-grade-score="${esc(item.id)}"
                        class="field-input text-left font-mono"
                        dir="ltr"
                        value="${esc(draftItem.score)}"
                        placeholder="0.00"
                      />
                    </div>
                    <div>
                      <label class="field-label">یادداشت استاد برای این معیار</label>
                      <input
                        type="text"
                        data-grade-note="${esc(item.id)}"
                        class="field-input"
                        value="${esc(draftItem.note || '')}"
                        placeholder="نکات قوت یا موارد نیازمند اصلاح..."
                      />
                    </div>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>

        <!-- جمع‌بندی و انتشار نمره نهایی -->
        <form id="drawer-grade-summary-form" class="surface-sheet rounded-xl p-4 space-y-4">
          <h3 class="type-subheading text-sm m-0 pb-2 hairline-b">جمع‌بندی و انتشار نمره نهایی</h3>

          <div id="grade-live-summary" class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs"></div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div id="manual-bonus-wrap">
              <label for="grade-bonus-input" class="field-label">نمره تشویقی دستی (در صورت صفر بودن معیار تشویقی روبریک)</label>
              <input id="grade-bonus-input" type="number" step="0.05" min="0" max="2" dir="ltr" class="field-input text-left font-mono" value="${esc(state.drawer.draftBonusScore)}" />
            </div>
            <div>
              <label for="grade-override-input" class="field-label">تعدیل دستی نمره نهایی (اختیاری)</label>
              <input id="grade-override-input" type="number" step="0.05" min="0" max="20" dir="ltr" class="field-input text-left font-mono" value="${esc(state.drawer.draftFinalOverride)}" placeholder="خالی = نمره محاسبه‌شده" />
            </div>
          </div>

          <div>
            <label for="grade-overall-note" class="field-label">جمع‌بندی و نظر کلی استاد (نمایش در کارنامه دانشجو)</label>
            <textarea id="grade-overall-note" rows="3" class="field-input" placeholder="بازخورد کلی عملکرد دانشجو در پروژه...">${esc(state.drawer.draftOverallNote)}</textarea>
          </div>

          <label class="inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
            <input id="grade-published-checkbox" type="checkbox" ${state.drawer.draftPublished ? 'checked' : ''} />
            <span>انتشار نمره نهایی برای دانشجو (در کارنامه دانشجو قابل مشاهده باشد)</span>
          </label>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div class="text-[11px]" style="color:var(--ink-3)">
              ${evalObj.gradedAt ? `آخرین ثبت توسط ${esc(evalObj.gradedByName || 'استاد')} در ${esc(formatJalaliDateTime(evalObj.gradedAt))}` : 'هنوز نمره‌ای ثبت نشده است.'}
            </div>
            <button type="submit" class="btn-solid text-xs">ذخیره و ثبت ارزیابی</button>
          </div>
        </form>
      </div>
    `;

    function refreshSummaryBoxes() {
      const s = computeLiveSummary();
      const summaryEl = container.querySelector('#grade-live-summary');
      const bonusInput = container.querySelector('#grade-bonus-input');
      if (bonusInput) {
        bonusInput.disabled = s.rubricBonus > 0;
      }
      if (!summaryEl) return;
      summaryEl.innerHTML = `
        <div class="surface-well rounded-lg p-3">
          <div class="type-kicker">جمع بخش اصلی</div>
          <div class="text-base font-extrabold font-mono mt-0.5">${esc(toFaDigits(s.coreScore.toFixed(2)))}</div>
        </div>
        <div class="surface-well rounded-lg p-3">
          <div class="type-kicker">کسر جریمه فاز ۱..۳</div>
          <div class="text-base font-extrabold font-mono mt-0.5" style="color:${milestonePenalty > 0 ? 'var(--danger)' : 'var(--ink-2)'}">
            ${milestonePenalty > 0 ? `-${esc(toFaDigits(milestonePenalty.toFixed(2)))}` : '۰.۰۰'}
          </div>
        </div>
        <div class="surface-well rounded-lg p-3">
          <div class="type-kicker">نمره تشویقی</div>
          <div class="text-base font-extrabold font-mono mt-0.5" style="color:var(--accent)">+${esc(toFaDigits(s.bonusScore.toFixed(2)))}</div>
        </div>
        <div class="surface-well rounded-lg p-3" style="border-color:var(--accent-border)">
          <div class="type-kicker">${s.hasOverride ? 'نمره نهایی (دستی)' : 'نمره نهایی محاسبه‌شده'}</div>
          <div class="text-lg font-black font-mono mt-0.5" style="color:var(--accent)">${esc(toFaDigits(s.finalScore.toFixed(2)))}</div>
        </div>
      `;
    }

    refreshSummaryBoxes();

    container.querySelectorAll('[data-grade-score]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const cid = inp.getAttribute('data-grade-score');
        if (!state.drawer.draftCriteriaScores[cid]) {
          state.drawer.draftCriteriaScores[cid] = { score: '', note: '' };
        }
        state.drawer.draftCriteriaScores[cid].score = inp.value;
        refreshSummaryBoxes();
      });
    });

    container.querySelectorAll('[data-grade-note]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const cid = inp.getAttribute('data-grade-note');
        if (!state.drawer.draftCriteriaScores[cid]) {
          state.drawer.draftCriteriaScores[cid] = { score: '', note: '' };
        }
        state.drawer.draftCriteriaScores[cid].note = inp.value;
      });
    });

    container.querySelector('#grade-bonus-input')?.addEventListener('input', (e) => {
      state.drawer.draftBonusScore = e.target.value;
      refreshSummaryBoxes();
    });

    container.querySelector('#grade-override-input')?.addEventListener('input', (e) => {
      state.drawer.draftFinalOverride = e.target.value;
      refreshSummaryBoxes();
    });

    container.querySelector('#grade-overall-note')?.addEventListener('input', (e) => {
      state.drawer.draftOverallNote = e.target.value;
    });

    container.querySelector('#grade-published-checkbox')?.addEventListener('change', (e) => {
      state.drawer.draftPublished = e.target.checked;
    });

    container.querySelector('#copy-self-eval-btn')?.addEventListener('click', () => {
      let copied = 0;
      for (const item of state.rubric) {
        const selfItem = selfEval.items?.[item.id];
        if (selfItem && selfItem.score !== undefined && selfItem.score !== null) {
          const clamped = Math.min(Number(item.maxScore || 0), Math.max(0, Number(selfItem.score) || 0));
          if (!state.drawer.draftCriteriaScores[item.id]) {
            state.drawer.draftCriteriaScores[item.id] = { score: '', note: '' };
          }
          state.drawer.draftCriteriaScores[item.id].score = String(clamped);
          const inputEl = container.querySelector(`[data-grade-score="${CSS.escape(item.id)}"]`);
          if (inputEl) inputEl.value = String(clamped);
          copied += 1;
        }
      }
      refreshSummaryBoxes();
      if (copied > 0) {
        toast(`${toFaDigits(copied)} نمره از خودارزیابی دانشجو کپی شد.`, 'success');
      } else {
        toast('نمره‌ای در خودارزیابی این دانشجو ثبت نشده است.', 'warn');
      }
    });

    container.querySelector('#drawer-grade-summary-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const criteriaScores = {};
      for (const item of state.rubric) {
        const entry = state.drawer.draftCriteriaScores[item.id];
        if (entry && entry.score !== '' && entry.score !== null && entry.score !== undefined) {
          criteriaScores[item.id] = {
            score: Number(entry.score),
            note: String(entry.note || '').trim()
          };
        }
      }
      const rawOv = String(state.drawer.draftFinalOverride ?? '').trim();
      const finalScoreOverride = rawOv !== '' && Number.isFinite(Number(rawOv)) ? Number(rawOv) : null;
      const summary = computeLiveSummary();

      try {
        await api(`/api/instructor/students/${encodeURIComponent(stu.id)}/grade`, {
          method: 'PUT',
          body: {
            criteriaScores,
            bonusScore: hasRubricBonusItems && summary.rubricBonus > 0 ? summary.rubricBonus : Number(state.drawer.draftBonusScore || 0),
            finalScoreOverride,
            overallNote: String(state.drawer.draftOverallNote || '').trim(),
            published: Boolean(state.drawer.draftPublished)
          }
        });
        toast(
          state.drawer.draftPublished
            ? 'ارزیابی ثبت و نمره نهایی برای دانشجو منتشر شد.'
            : 'پیش‌نویس ارزیابی ذخیره شد.',
          'success'
        );
        await refreshStudentDrawerData();
        await loadDashboard({ preserveRubricDraft: true });
      } catch (err) {
        toast(err.message, 'danger');
      }
    });
  }

  function renderDrawerCommentsTab(container) {
    const stu = state.drawer.student;
    const filter = state.drawer.commentPhaseFilter;
    const filtered = state.drawer.comments.filter((c) => (filter === 'all' ? true : String(c.phase) === String(filter)));

    container.innerHTML = `
      <form id="drawer-add-comment-form" class="surface-sheet rounded-xl p-4 space-y-3">
        <h3 class="type-subheading text-sm m-0 pb-2 hairline-b">ثبت کامنت / بازخورد جدید</h3>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label for="new-cmt-phase" class="field-label">مربوط به فاز</label>
            <select id="new-cmt-phase" class="field-input">
              <option value="0">عمومی</option>
              <option value="1">فاز ۱</option>
              <option value="2">فاز ۲</option>
              <option value="3">فاز ۳</option>
              <option value="4">فاز ۴</option>
            </select>
          </div>
          <div class="sm:col-span-2">
            <label for="new-cmt-text" class="field-label">متن بازخورد</label>
            <textarea id="new-cmt-text" rows="2" class="field-input" placeholder="نکته یا بازخورد برای دانشجو..." required></textarea>
          </div>
        </div>
        <div class="flex justify-end">
          <button type="submit" class="btn-solid text-xs">ثبت کامنت</button>
        </div>
      </form>

      <div class="flex flex-wrap items-center gap-1.5">
        ${[
          { k: 'all', l: 'همه' },
          { k: '0', l: 'عمومی' },
          { k: '1', l: 'فاز ۱' },
          { k: '2', l: 'فاز ۲' },
          { k: '3', l: 'فاز ۳' },
          { k: '4', l: 'فاز ۴' }
        ].map((chip) => `
          <button type="button" data-cmt-filter="${esc(chip.k)}" class="sim-mode-btn ${String(filter) === chip.k ? 'is-active' : ''}">${esc(chip.l)}</button>
        `).join('')}
      </div>

      <div class="space-y-2.5">
        ${filtered.length === 0
          ? '<div class="empty-state text-xs py-6">کامنتی در این بخش ثبت نشده است.</div>'
          : filtered.map((c) => {
              const pMeta = PHASE_META[c.phase] || PHASE_META[0];
              const isEditing = state.drawer.editingCommentId === c.id;
              return `
                <div class="surface-sheet rounded-xl p-4 space-y-2">
                  <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="font-bold">${esc(c.authorName)}</span>
                      <span class="status-badge status-badge--neutral text-[10px]">${esc(c.authorRoleTitle || 'کادر آموزشی')}</span>
                      <span class="phase-pill" data-phase="${esc(c.phase)}">${esc(pMeta.shortLabel)}</span>
                    </div>
                    <span class="text-[11px]" style="color:var(--ink-3)">${esc(formatJalaliDateTime(c.createdAt))}</span>
                  </div>
                  ${isEditing ? `
                    <form data-edit-cmt-form="${esc(c.id)}" class="space-y-2 pt-1">
                      <div class="grid grid-cols-1 sm:grid-cols-4 gap-2">
                        <select data-edit-cmt-phase class="field-input">
                          <option value="0" ${c.phase === 0 ? 'selected' : ''}>عمومی</option>
                          <option value="1" ${c.phase === 1 ? 'selected' : ''}>فاز ۱</option>
                          <option value="2" ${c.phase === 2 ? 'selected' : ''}>فاز ۲</option>
                          <option value="3" ${c.phase === 3 ? 'selected' : ''}>فاز ۳</option>
                          <option value="4" ${c.phase === 4 ? 'selected' : ''}>فاز ۴</option>
                        </select>
                        <textarea data-edit-cmt-text rows="2" class="field-input sm:col-span-3" required>${esc(c.text)}</textarea>
                      </div>
                      <div class="flex justify-end gap-2">
                        <button type="button" data-cancel-edit-cmt class="btn-quiet py-1 px-2.5 text-xs">انصراف</button>
                        <button type="submit" class="btn-solid py-1 px-3 text-xs">ذخیره تغییرات</button>
                      </div>
                    </form>
                  ` : `
                    <p class="type-body text-xs m-0 whitespace-pre-line">${esc(c.text)}</p>
                    <div class="flex items-center justify-end gap-2 pt-1">
                      <button type="button" data-edit-cmt="${esc(c.id)}" class="btn-quiet py-1 px-2.5 text-[11px]">ویرایش</button>
                      <button type="button" data-delete-cmt="${esc(c.id)}" class="btn-danger-soft py-1 px-2.5 text-[11px]">حذف</button>
                    </div>
                  `}
                </div>
              `;
            }).join('')}
      </div>
    `;

    container.querySelector('#drawer-add-comment-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const phase = Number(container.querySelector('#new-cmt-phase').value || 0);
      const text = container.querySelector('#new-cmt-text').value.trim();
      if (!text) return;
      try {
        await api(`/api/instructor/students/${encodeURIComponent(stu.id)}/comments`, {
          method: 'POST',
          body: { phase, text }
        });
        toast('کامنت ثبت شد.', 'success');
        await refreshStudentDrawerData();
        await loadDashboard({ preserveRubricDraft: true });
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    container.querySelectorAll('[data-cmt-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.drawer.commentPhaseFilter = btn.getAttribute('data-cmt-filter');
        renderDrawerCommentsTab(container);
      });
    });

    container.querySelectorAll('[data-edit-cmt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.drawer.editingCommentId = btn.getAttribute('data-edit-cmt');
        renderDrawerCommentsTab(container);
      });
    });

    container.querySelector('[data-cancel-edit-cmt]')?.addEventListener('click', () => {
      state.drawer.editingCommentId = null;
      renderDrawerCommentsTab(container);
    });

    container.querySelectorAll('[data-edit-cmt-form]').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const cid = form.getAttribute('data-edit-cmt-form');
        const phase = Number(form.querySelector('[data-edit-cmt-phase]').value || 0);
        const text = form.querySelector('[data-edit-cmt-text]').value.trim();
        try {
          await api(`/api/instructor/comments/${encodeURIComponent(cid)}`, {
            method: 'PUT',
            body: { phase, text }
          });
          state.drawer.editingCommentId = null;
          toast('کامنت ویرایش شد.', 'success');
          await refreshStudentDrawerData();
        } catch (err) {
          toast(err.message, 'danger');
        }
      });
    });

    container.querySelectorAll('[data-delete-cmt]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const cid = btn.getAttribute('data-delete-cmt');
        const ok = await confirmAction({
          title: 'حذف کامنت',
          message: 'آیا این کامنت حذف شود؟',
          okLabel: 'حذف',
          danger: true
        });
        if (!ok) return;
        try {
          await api(`/api/instructor/comments/${encodeURIComponent(cid)}`, { method: 'DELETE' });
          toast('کامنت حذف شد.', 'success');
          await refreshStudentDrawerData();
        } catch (err) {
          toast(err.message, 'danger');
        }
      });
    });
  }

  function renderDrawerCalendarTab(container) {
    const stu = state.drawer.student;
    const events = state.drawer.events || [];

    container.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="text-xs font-bold">نوبت‌های ارائه ${esc(fullName(stu))}</div>
        <button type="button" id="drawer-schedule-slot-btn" class="btn-solid text-xs">+ ثبت نوبت ارائه برای این دانشجو</button>
      </div>

      <div class="space-y-3">
        ${events.length === 0
          ? '<div class="empty-state text-xs py-6">هنوز نوبت ارائه‌ای برای این دانشجو ثبت نشده است.</div>'
          : events.map((ev) => {
              const p = Number(ev.phase || 1);
              const modeInfo = MODE_META[ev.mode] || MODE_META.online_meet;
              const freeze = computeCodeFreeze(ev.startAt);
              const href = safeHref(ev.meetingUrl);
              return `
                <div class="surface-sheet rounded-xl p-4 space-y-2 text-xs">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex items-center gap-1.5">
                      <span class="phase-pill" data-phase="${esc(p)}">${esc(PHASE_META[p]?.shortLabel || `فاز ${p}`)}</span>
                      <span class="status-badge" data-tone="${esc(modeInfo.tone)}">${esc(modeInfo.label)}</span>
                    </div>
                    <button type="button" data-drawer-edit-evt="${esc(ev.id)}" class="btn-quiet py-1 px-2.5 text-[11px]">ویرایش / حذف</button>
                  </div>
                  <div class="font-bold text-sm">${esc(ev.title)}</div>
                  <div>تاریخ و ساعت: <strong>${esc(formatJalaliDate(ev.startAt))} · ${esc(formatTime(ev.startAt))}${ev.endAt ? ` تا ${esc(formatTime(ev.endAt))}` : ''}</strong></div>
                  ${freeze ? `<div class="portal-alert py-2 px-3" data-tone="warn">مهلت فریز کد (۴ ساعت قبل): <strong>${esc(freeze)}</strong></div>` : ''}
                  ${ev.location ? `<div>مکان: ${esc(ev.location)}</div>` : ''}
                  ${href ? `<div><a href="${esc(href)}" target="_blank" rel="noopener noreferrer" class="btn-ghost-accent py-1 px-2.5 text-xs no-underline">ورود به لینک جلسه ↗</a></div>` : ''}
                </div>
              `;
            }).join('')}
      </div>
    `;

    container.querySelector('#drawer-schedule-slot-btn')?.addEventListener('click', () => {
      openCalendarEventModal(null, stu.id);
    });

    container.querySelectorAll('[data-drawer-edit-evt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const eid = btn.getAttribute('data-drawer-edit-evt');
        const ev = events.find((x) => x.id === eid);
        if (ev) openCalendarEventModal(ev);
      });
    });
  }

  /* ========================================================================
     نمای ۳: ماتریس روبریک (مشاهده در حالت پیش‌فرض + حالت ویرایش جداگانه)
     ======================================================================== */
  function renderRubricDesigner() {
    const listEl = document.getElementById('rubric-designer-list');
    const summaryEl = document.getElementById('rubric-summary-bar');
    const unsavedEl = document.getElementById('rubric-unsaved-banner');
    const titleEl = document.getElementById('rubric-view-title');
    const editBtn = document.getElementById('rubric-edit-btn');
    const editActions = document.getElementById('rubric-edit-actions');
    if (!listEl) return;

    const isEditing = Boolean(state.rubricEditMode);
    if (titleEl) {
      titleEl.textContent = isEditing ? 'ویرایش ماتریس روبریک' : 'ماتریس روبریک ارزیابی';
    }
    if (editBtn) editBtn.classList.toggle('is-hidden', isEditing);
    if (editActions) editActions.classList.toggle('is-hidden', !isEditing);

    document.querySelectorAll('[data-rubric-phase]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-rubric-phase') === String(state.rubricPhaseFilter));
    });

    if (unsavedEl) unsavedEl.classList.toggle('is-hidden', !(isEditing && state.rubricDirty));

    const sourceList = isEditing ? state.rubricDraft : state.rubric;

    let coreSum = 0;
    let bonusSum = 0;
    sourceList.forEach((item) => {
      const val = Number(item.maxScore || 0);
      if (item.isBonus) bonusSum += val;
      else coreSum += val;
    });

    if (summaryEl) {
      summaryEl.innerHTML = `
        <span class="status-badge status-badge--neutral">تعداد معیارها: ${esc(toFaDigits(sourceList.length))}</span>
        <span class="status-badge status-badge--accent">جمع بارم اصلی: ${esc(toFaDigits(coreSum.toFixed(2)))}</span>
        <span class="status-badge status-badge--warm">جمع بارم تشویقی: ${esc(toFaDigits(bonusSum.toFixed(2)))}</span>
      `;
    }

    const visibleItems = sourceList
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) =>
        state.rubricPhaseFilter === 'all' ? true : String(item.phase) === String(state.rubricPhaseFilter)
      );

    if (visibleItems.length === 0) {
      listEl.innerHTML = isEditing
        ? '<div class="empty-state text-xs">معیاری برای این فاز ثبت نشده است. برای افزودن، دکمه «+ افزودن معیار جدید» را بزنید.</div>'
        : '<div class="empty-state text-xs">معیاری برای این فاز ثبت نشده است.</div>';
      return;
    }

    // حالت مشاهده (خوانا و بدون فرم)
    if (!isEditing) {
      const LEVEL_DEFS = [
        { key: 'excellent', label: 'عالی (Excellent)' },
        { key: 'good', label: 'خوب (Good)' },
        { key: 'acceptable', label: 'قابل قبول (Acceptable)' },
        { key: 'needs_work', label: 'نیازمند بهبود (Needs Work)' }
      ];

      listEl.innerHTML = visibleItems.map(({ item, idx }) => `
        <article class="surface-sheet rounded-xl p-5 space-y-3.5">
          <div class="flex flex-wrap items-start justify-between gap-3 pb-3 hairline-b">
            <div class="space-y-1.5 min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span class="type-numeral-xl text-xl">${esc(toFaDigits(idx + 1))}</span>
                <span class="phase-pill" data-phase="${esc(item.phase)}">${esc(PHASE_META[item.phase]?.shortLabel || `فاز ${item.phase}`)}</span>
                ${item.isBonus ? '<span class="status-badge status-badge--warm">معیار تشویقی</span>' : ''}
                ${item.source ? `<span class="text-[11px]" style="color:var(--ink-3)">${esc(item.source)}</span>` : ''}
              </div>
              <h2 class="type-subheading text-base m-0">${esc(item.title || `معیار ${idx + 1}`)}</h2>
            </div>
            <div class="flex flex-wrap items-center gap-1.5 shrink-0">
              <span class="status-badge status-badge--accent">بارم: ${esc(toFaDigits(item.maxScore ?? 0))}</span>
              <span class="status-badge status-badge--neutral">حداقل قبولی: ${esc(toFaDigits(item.passThreshold ?? 0))}</span>
            </div>
          </div>

          ${item.passCriteria ? `
            <div class="text-xs leading-relaxed" style="color:var(--ink-2)">
              <strong>حداقل معیار قبولی:</strong> ${esc(item.passCriteria)}
            </div>
          ` : ''}

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            ${LEVEL_DEFS.map((lvl) => `
              <div class="rubric-read-level space-y-1.5" data-level="${esc(lvl.key)}">
                <div class="font-bold text-[11px]" style="color:var(--ink-1)">${esc(lvl.label)}</div>
                <p class="m-0 text-[11px] leading-relaxed" style="color:var(--ink-2)">
                  ${item.levels?.[lvl.key] ? esc(item.levels[lvl.key]) : '<span style="color:var(--ink-3)">—</span>'}
                </p>
              </div>
            `).join('')}
          </div>
        </article>
      `).join('');
      return;
    }

    listEl.innerHTML = visibleItems.map(({ item, idx }) => `
      <div class="surface-sheet rounded-xl p-5 space-y-4" data-rubric-card="${esc(idx)}">
        <div class="flex flex-wrap items-center justify-between gap-2 pb-3 hairline-b">
          <div class="flex items-center gap-2">
            <span class="type-numeral-xl text-xl">${esc(toFaDigits(idx + 1))}</span>
            <span class="phase-pill" data-phase="${esc(item.phase)}">${esc(PHASE_META[item.phase]?.shortLabel || `فاز ${item.phase}`)}</span>
            ${item.isBonus ? '<span class="status-badge status-badge--warm">معیار تشویقی</span>' : ''}
          </div>
          <div class="flex items-center gap-1.5">
            <button type="button" data-rub-move="up" data-rub-idx="${esc(idx)}" class="btn-quiet py-1 px-2 text-xs" ${idx === 0 ? 'disabled' : ''}>↑ بالا</button>
            <button type="button" data-rub-move="down" data-rub-idx="${esc(idx)}" class="btn-quiet py-1 px-2 text-xs" ${idx === state.rubricDraft.length - 1 ? 'disabled' : ''}>↓ پایین</button>
            <button type="button" data-rub-delete="${esc(idx)}" class="btn-danger-soft py-1 px-2.5 text-xs">حذف</button>
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div class="md:col-span-5">
            <label class="field-label">عنوان معیار</label>
            <input type="text" data-rub-field="title" data-rub-idx="${esc(idx)}" class="field-input" value="${esc(item.title || '')}" />
          </div>
          <div class="md:col-span-3">
            <label class="field-label">منبع / بخش تحویل</label>
            <input type="text" data-rub-field="source" data-rub-idx="${esc(idx)}" class="field-input" value="${esc(item.source || '')}" />
          </div>
          <div class="md:col-span-2">
            <label class="field-label">فاز</label>
            <select data-rub-field="phase" data-rub-idx="${esc(idx)}" class="field-input">
              <option value="1" ${Number(item.phase) === 1 ? 'selected' : ''}>فاز ۱</option>
              <option value="2" ${Number(item.phase) === 2 ? 'selected' : ''}>فاز ۲</option>
              <option value="3" ${Number(item.phase) === 3 ? 'selected' : ''}>فاز ۳</option>
              <option value="4" ${Number(item.phase) === 4 ? 'selected' : ''}>فاز ۴</option>
            </select>
          </div>
          <div class="md:col-span-1">
            <label class="field-label">بارم</label>
            <input type="number" step="0.05" min="0" dir="ltr" data-rub-field="maxScore" data-rub-idx="${esc(idx)}" class="field-input text-left font-mono" value="${esc(item.maxScore ?? 0)}" />
          </div>
          <div class="md:col-span-1">
            <label class="field-label">قبولی</label>
            <input type="number" step="0.05" min="0" dir="ltr" data-rub-field="passThreshold" data-rub-idx="${esc(idx)}" class="field-input text-left font-mono" value="${esc(item.passThreshold ?? 0)}" />
          </div>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div class="md:col-span-9">
            <label class="field-label">شرح حداقل معیار قبولی (Pass Criteria)</label>
            <input type="text" data-rub-field="passCriteria" data-rub-idx="${esc(idx)}" class="field-input" value="${esc(item.passCriteria || '')}" />
          </div>
          <div class="md:col-span-3 pb-2">
            <label class="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input type="checkbox" data-rub-field="isBonus" data-rub-idx="${esc(idx)}" ${item.isBonus ? 'checked' : ''} />
              <span>معیار تشویقی (Bonus)</span>
            </label>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div>
            <label class="field-label">سطح عالی (Excellent)</label>
            <textarea rows="2" data-rub-level="excellent" data-rub-idx="${esc(idx)}" class="field-input text-xs">${esc(item.levels?.excellent || '')}</textarea>
          </div>
          <div>
            <label class="field-label">سطح خوب (Good)</label>
            <textarea rows="2" data-rub-level="good" data-rub-idx="${esc(idx)}" class="field-input text-xs">${esc(item.levels?.good || '')}</textarea>
          </div>
          <div>
            <label class="field-label">سطح قابل قبول (Acceptable)</label>
            <textarea rows="2" data-rub-level="acceptable" data-rub-idx="${esc(idx)}" class="field-input text-xs">${esc(item.levels?.acceptable || '')}</textarea>
          </div>
          <div>
            <label class="field-label">نیازمند بهبود (Needs Work)</label>
            <textarea rows="2" data-rub-level="needs_work" data-rub-idx="${esc(idx)}" class="field-input text-xs">${esc(item.levels?.needs_work || '')}</textarea>
          </div>
        </div>
      </div>
    `).join('');

    listEl.querySelectorAll('[data-rub-field]').forEach((el) => {
      const eventName = el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(eventName, () => {
        const idx = Number(el.getAttribute('data-rub-idx'));
        const field = el.getAttribute('data-rub-field');
        const item = state.rubricDraft[idx];
        if (!item) return;

        if (field === 'isBonus') item.isBonus = el.checked;
        else if (field === 'phase') item.phase = Number(el.value || 1);
        else if (field === 'maxScore' || field === 'passThreshold') item[field] = Number(el.value || 0);
        else item[field] = el.value;

        state.rubricDirty = true;
        if (field === 'isBonus' || field === 'phase' || field === 'maxScore') {
          renderRubricDesigner();
        } else {
          document.getElementById('rubric-unsaved-banner')?.classList.remove('is-hidden');
        }
      });
    });

    listEl.querySelectorAll('[data-rub-level]').forEach((el) => {
      el.addEventListener('input', () => {
        const idx = Number(el.getAttribute('data-rub-idx'));
        const lvl = el.getAttribute('data-rub-level');
        if (!state.rubricDraft[idx]) return;
        if (!state.rubricDraft[idx].levels) state.rubricDraft[idx].levels = {};
        state.rubricDraft[idx].levels[lvl] = el.value;
        state.rubricDirty = true;
        document.getElementById('rubric-unsaved-banner')?.classList.remove('is-hidden');
      });
    });

    listEl.querySelectorAll('[data-rub-move]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-rub-idx'));
        const dir = btn.getAttribute('data-rub-move');
        const target = dir === 'up' ? idx - 1 : idx + 1;
        if (target < 0 || target >= state.rubricDraft.length) return;
        const copy = state.rubricDraft[idx];
        state.rubricDraft[idx] = state.rubricDraft[target];
        state.rubricDraft[target] = copy;
        state.rubricDirty = true;
        renderRubricDesigner();
      });
    });

    listEl.querySelectorAll('[data-rub-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.rubricDraft.length <= 1) {
          toast('ماتریس روبریک باید حداقل یک معیار داشته باشد.', 'warn');
          return;
        }
        const idx = Number(btn.getAttribute('data-rub-delete'));
        state.rubricDraft.splice(idx, 1);
        state.rubricDirty = true;
        renderRubricDesigner();
      });
    });
  }

  /* ========================================================================
     نمای ۴: اطلاعیه‌های مهم فازها (Announcements)
     ======================================================================== */
  function resetAnnouncementForm() {
    document.getElementById('ann-edit-id').value = '';
    document.getElementById('ann-form-title').textContent = 'انتشار اطلاعیه جدید';
    document.getElementById('ann-submit-btn').textContent = 'انتشار اطلاعیه';
    document.getElementById('ann-cancel-edit-btn').classList.add('is-hidden');
    document.getElementById('announcement-form').reset();
  }

  function renderAnnouncementsView() {
    const listEl = document.getElementById('announcements-list');
    if (!listEl) return;

    if (state.announcements.length === 0) {
      listEl.innerHTML = '<div class="empty-state text-xs">هنوز اطلاعیه‌ای منتشر نشده است.</div>';
      return;
    }

    listEl.innerHTML = state.announcements.map((ann) => {
      const pMeta = PHASE_META[ann.phase] || PHASE_META[0];
      const prMeta = PRIORITY_META[ann.priority] || PRIORITY_META.normal;
      const readCount = Array.isArray(ann.readBy) ? ann.readBy.length : 0;
      return `
        <article class="surface-sheet rounded-xl p-5 space-y-3" style="${ann.pinned ? 'border-color:var(--accent-border)' : ''}">
          <div class="flex flex-wrap items-start justify-between gap-2">
            <div class="space-y-1.5">
              <div class="flex flex-wrap items-center gap-1.5">
                ${ann.pinned ? '<span class="status-badge status-badge--accent">سنجاق‌شده</span>' : ''}
                <span class="phase-pill" data-phase="${esc(ann.phase)}">${esc(pMeta.shortLabel)}</span>
                <span class="status-badge" data-tone="${esc(prMeta.tone)}">${esc(prMeta.label)}</span>
              </div>
              <h3 class="type-subheading text-base m-0">${esc(ann.title)}</h3>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" data-ann-pin="${esc(ann.id)}" class="btn-quiet py-1 px-2 text-xs">${ann.pinned ? 'برداشتن سنجاق' : 'سنجاق'}</button>
              <button type="button" data-ann-edit="${esc(ann.id)}" class="btn-quiet py-1 px-2 text-xs">ویرایش</button>
              <button type="button" data-ann-delete="${esc(ann.id)}" class="btn-danger-soft py-1 px-2 text-xs">حذف</button>
            </div>
          </div>
          <p class="type-body text-xs md:text-sm m-0 whitespace-pre-line">${esc(ann.content)}</p>
          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 hairline-t text-[11px]" style="color:var(--ink-3)">
            <div class="flex flex-wrap items-center gap-3">
              <span>منتشرکننده: ${esc(ann.authorName || 'استاد')}</span>
              <span>تاریخ انتشار: ${esc(formatJalaliDateTime(ann.createdAt))}</span>
              ${ann.dueDate ? `<span style="color:var(--warm)">مهلت: <strong>${esc(formatJalaliDateTime(ann.dueDate))}</strong></span>` : ''}
            </div>
            <span>مشاهده توسط ${esc(toFaDigits(readCount))} کاربر</span>
          </div>
        </article>
      `;
    }).join('');

    listEl.querySelectorAll('[data-ann-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const ann = state.announcements.find((a) => a.id === btn.getAttribute('data-ann-edit'));
        if (!ann) return;
        document.getElementById('ann-edit-id').value = ann.id;
        document.getElementById('ann-title-input').value = ann.title || '';
        document.getElementById('ann-phase-select').value = String(ann.phase ?? 0);
        document.getElementById('ann-priority-select').value = ann.priority || 'normal';
        document.getElementById('ann-due-input').value = toLocalDatetimeInput(ann.dueDate);
        document.getElementById('ann-content-input').value = ann.content || '';
        document.getElementById('ann-pinned-checkbox').checked = Boolean(ann.pinned);
        document.getElementById('ann-form-title').textContent = 'ویرایش اطلاعیه';
        document.getElementById('ann-submit-btn').textContent = 'ذخیره تغییرات اطلاعیه';
        document.getElementById('ann-cancel-edit-btn').classList.remove('is-hidden');
        document.getElementById('announcement-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    listEl.querySelectorAll('[data-ann-pin]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ann = state.announcements.find((a) => a.id === btn.getAttribute('data-ann-pin'));
        if (!ann) return;
        try {
          await api(`/api/instructor/announcements/${encodeURIComponent(ann.id)}`, {
            method: 'PUT',
            body: { pinned: !ann.pinned }
          });
          toast(!ann.pinned ? 'اطلاعیه سنجاق شد.' : 'سنجاق اطلاعیه برداشته شد.', 'success');
          await loadDashboard({ preserveRubricDraft: true });
        } catch (err) {
          toast(err.message, 'danger');
        }
      });
    });

    listEl.querySelectorAll('[data-ann-delete]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-ann-delete');
        const ok = await confirmAction({
          title: 'حذف اطلاعیه',
          message: 'آیا این اطلاعیه از فهرست اطلاعیه‌های کلاس حذف شود؟',
          okLabel: 'حذف اطلاعیه',
          danger: true
        });
        if (!ok) return;
        try {
          await api(`/api/instructor/announcements/${encodeURIComponent(id)}`, { method: 'DELETE' });
          toast('اطلاعیه حذف شد.', 'success');
          await loadDashboard({ preserveRubricDraft: true });
        } catch (err) {
          toast(err.message, 'danger');
        }
      });
    });
  }

  /* ========================================================================
     نمای ۵: تقویم ارائه‌ها و Google Calendar (نسخه خلوت و منظم)
     ======================================================================== */
  function closeCalMoreMenu() {
    const menu = document.getElementById('cal-more-menu');
    const btn = document.getElementById('cal-more-btn');
    if (menu) menu.classList.add('is-hidden');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function renderCalendarView() {
    const statusEl = document.getElementById('calendar-sync-status');
    const cfg = state.calendarConfig || {};

    if (statusEl) {
      const report = cfg.lastSyncReport;
      const dotTone = cfg.icsUrl || (cfg.calendarId && cfg.hasApiKey) ? 'var(--accent)' : 'var(--ink-3)';
      const connLabel = cfg.icsUrl
        ? 'متصل به iCal گوگل'
        : cfg.calendarId && cfg.hasApiKey
          ? 'متصل به Google API'
          : 'همگام‌سازی خودکار تنظیم نشده';
      const syncLabel = cfg.lastSyncAt ? `آخرین همگام‌سازی: ${formatJalaliDateTime(cfg.lastSyncAt)}` : 'هنوز همگام‌سازی نشده';
      const reportSummary = report
        ? `${toFaDigits(report.totalParsed || 0)} رویداد · ${toFaDigits(report.matched || 0)} متصل به دانشجو`
        : '';

      statusEl.innerHTML = `
        <span class="inline-flex items-center gap-1.5">
          <span style="width:7px;height:7px;border-radius:9999px;background:${dotTone};display:inline-block"></span>
          <span>${esc(connLabel)}</span>
        </span>
        <span>·</span>
        <span>${esc(syncLabel)}</span>
        ${reportSummary ? `<span>·</span><span>${esc(reportSummary)}</span>` : ''}
      `;
    }

    const bookingLinkItem = document.getElementById('cal-booking-link-item');
    if (bookingLinkItem) {
      const bookingHref = safeHref(cfg.appointmentBookingUrl);
      if (bookingHref) {
        bookingLinkItem.href = bookingHref;
        bookingLinkItem.classList.remove('is-hidden');
      } else {
        bookingLinkItem.classList.add('is-hidden');
      }
    }

    // صف جمع‌شونده رویدادهای تخصیص‌نیافته
    const unmatchedSection = document.getElementById('calendar-unmatched-section');
    const unmatched = state.calendarEvents.filter(
      (e) => !e.matchedUserId && e.source !== 'manual' && !e.isAvailableSlot
    );
    if (unmatchedSection) {
      if (unmatched.length === 0) {
        unmatchedSection.classList.add('is-hidden');
        unmatchedSection.innerHTML = '';
      } else {
        unmatchedSection.classList.remove('is-hidden');
        const expanded = Boolean(state.unmatchedExpanded);
        const stuOptions = state.students
          .map((s) => `<option value="${esc(s.id)}">${esc(fullName(s))} (${esc(s.studentId)})</option>`)
          .join('');
        unmatchedSection.innerHTML = `
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-xs font-bold">
              ${esc(toFaDigits(unmatched.length))} رویداد گوگل نیازمند تخصیص به دانشجو
            </div>
            <button type="button" id="toggle-unmatched-btn" class="btn-quiet py-1 px-2.5 text-[11px]">
              ${expanded ? 'بستن فهرست ▴' : 'مشاهده و تخصیص ▾'}
            </button>
          </div>
          ${expanded ? `
            <div class="space-y-2.5 pt-1">
              ${unmatched.map((ev) => `
                <div class="surface-sheet rounded-xl p-3 grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-center text-xs" data-unmatched-row="${esc(ev.id)}">
                  <div class="lg:col-span-4 space-y-0.5">
                    <div class="font-bold">${esc(ev.title || 'رویداد بدون عنوان')}</div>
                    <div class="text-[11px]" style="color:var(--ink-3)">${esc(formatJalaliDateTime(ev.startAt))}</div>
                  </div>
                  <div class="lg:col-span-3">
                    <select data-assign-student class="field-input py-1.5 text-xs">
                      <option value="">انتخاب دانشجو...</option>
                      ${stuOptions}
                    </select>
                  </div>
                  <div class="lg:col-span-2">
                    <select data-assign-phase class="field-input py-1.5 text-xs">
                      <option value="1" ${Number(ev.phase) === 1 ? 'selected' : ''}>فاز ۱</option>
                      <option value="2" ${Number(ev.phase) === 2 ? 'selected' : ''}>فاز ۲</option>
                      <option value="3" ${Number(ev.phase) === 3 ? 'selected' : ''}>فاز ۳</option>
                      <option value="4" ${Number(ev.phase) === 4 ? 'selected' : ''}>فاز ۴</option>
                    </select>
                  </div>
                  <div class="lg:col-span-2">
                    <select data-assign-mode class="field-input py-1.5 text-xs">
                      <option value="online_meet" ${ev.mode === 'online_meet' ? 'selected' : ''}>Google Meet</option>
                      <option value="in_person" ${ev.mode === 'in_person' ? 'selected' : ''}>حضوری</option>
                      <option value="online_alocome" ${ev.mode === 'online_alocome' ? 'selected' : ''}>الوکام</option>
                    </select>
                  </div>
                  <div class="lg:col-span-1 flex items-center justify-end gap-1">
                    <button type="button" data-assign-save="${esc(ev.id)}" class="btn-solid py-1 px-2.5 text-[11px]">تخصیص</button>
                    <button type="button" data-assign-del="${esc(ev.id)}" class="btn-danger-soft py-1 px-2 text-[11px]" title="حذف رویداد">✕</button>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : ''}
        `;

        unmatchedSection.querySelector('#toggle-unmatched-btn')?.addEventListener('click', () => {
          state.unmatchedExpanded = !state.unmatchedExpanded;
          renderCalendarView();
        });

        unmatchedSection.querySelectorAll('[data-assign-save]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const eid = btn.getAttribute('data-assign-save');
            const row = unmatchedSection.querySelector(`[data-unmatched-row="${CSS.escape(eid)}"]`);
            const matchedUserId = row.querySelector('[data-assign-student]').value;
            if (!matchedUserId) {
              toast('ابتدا دانشجوی مورد نظر را انتخاب کنید.', 'warn');
              return;
            }
            const phase = Number(row.querySelector('[data-assign-phase]').value || 1);
            const mode = row.querySelector('[data-assign-mode]').value;
            try {
              await api(`/api/instructor/calendar/events/${encodeURIComponent(eid)}`, {
                method: 'PUT',
                body: { matchedUserId, phase, mode }
              });
              toast('رویداد به دانشجو تخصیص یافت.', 'success');
              await loadDashboard({ preserveRubricDraft: true });
            } catch (err) {
              toast(err.message, 'danger');
            }
          });
        });

        unmatchedSection.querySelectorAll('[data-assign-del]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const eid = btn.getAttribute('data-assign-del');
            try {
              await api(`/api/instructor/calendar/events/${encodeURIComponent(eid)}`, { method: 'DELETE' });
              toast('رویداد حذف شد.', 'success');
              await loadDashboard({ preserveRubricDraft: true });
            } catch (err) {
              toast(err.message, 'danger');
            }
          });
        });
      }
    }

    // فیلتر دانشجو در ویجت تقویم
    const stuFilterEl = document.getElementById('calendar-student-filter');
    const clearBtn = document.getElementById('calendar-clear-filter-btn');
    const countEl = document.getElementById('calendar-filter-count');
    if (stuFilterEl) {
      const currentVal = state.calendarStudentFilter || 'all';
      stuFilterEl.innerHTML = `
        <option value="all">همه دانشجویان و رویدادها</option>
        ${state.students.map((s) => `<option value="${esc(s.id)}">${esc(fullName(s))} (${esc(s.studentId)})</option>`).join('')}
      `;
      stuFilterEl.value = currentVal;
    }

    const isFiltered = state.calendarStudentFilter !== 'all';
    const filteredEvents = isFiltered
      ? state.calendarEvents.filter((e) => e.matchedUserId === state.calendarStudentFilter)
      : state.calendarEvents;

    if (clearBtn) clearBtn.classList.toggle('is-hidden', !isFiltered);
    if (countEl) {
      countEl.textContent = isFiltered
        ? `${toFaDigits(filteredEvents.length)} رویداد برای دانشجوی انتخاب‌شده`
        : '';
    }

    const calMount = document.getElementById('instructor-calendar-widget');
    if (calMount) {
      state.calendarWidget = renderCalendarWidget(calMount, {
        events: filteredEvents,
        showStudentName: true,
        onEventClick: (ev) => openCalendarEventDetailModal(ev)
      });
    }
  }

  function getAdjacentEvents(currentEv) {
    const sorted = [...state.calendarEvents].sort(
      (a, b) => new Date(a.startAt || 0) - new Date(b.startAt || 0)
    );
    const sameDayKey = getEventTehranDateKey(currentEv.startAt);
    const sameDay = sorted.filter((e) => getEventTehranDateKey(e.startAt) === sameDayKey);
    const pool = sameDay.length > 1 ? sameDay : sorted;
    const idx = pool.findIndex((e) => e.id === currentEv.id);
    return {
      prev: idx > 0 ? pool[idx - 1] : null,
      next: idx >= 0 && idx < pool.length - 1 ? pool[idx + 1] : null
    };
  }

  function openCalendarEventDetailModal(ev) {
    if (!ev || !ev.id) return;
    state.viewingEventId = ev.id;

    const badgesEl = document.getElementById('cal-detail-badges');
    const titleEl = document.getElementById('cal-detail-title');
    const bodyEl = document.getElementById('cal-detail-body');
    const prevBtn = document.getElementById('cal-detail-prev-btn');
    const nextBtn = document.getElementById('cal-detail-next-btn');

    const phase = Number(ev.phase || 1);
    const phaseMeta = PHASE_META[phase] || PHASE_META[1];
    const modeInfo = MODE_META[ev.mode] || MODE_META.online_meet;
    const meetHref = safeHref(ev.meetingUrl);
    const freeze = computeCodeFreeze(ev.startAt);
    const stu = ev.matchedUserId
      ? state.students.find((s) => s.id === ev.matchedUserId)
      : null;

    if (badgesEl) {
      badgesEl.innerHTML = `
        <span class="phase-pill" data-phase="${esc(phase)}">${esc(phaseMeta.shortLabel)}</span>
        <span class="status-badge" data-tone="${esc(modeInfo.tone)}">${esc(modeInfo.label)}</span>
        ${!stu && ev.isAvailableSlot ? '<span class="status-badge status-badge--neutral">تایم خالی قابل رزرو</span>' : ''}
        ${!stu && !ev.isAvailableSlot ? '<span class="status-badge status-badge--warm">تخصیص‌نیافته</span>' : ''}
      `;
    }
    if (titleEl) {
      titleEl.textContent = ev.title || (stu ? `ارائه ${phaseMeta.shortLabel} — ${fullName(stu)}` : 'جزئیات نوبت ارائه');
    }

    const { prev, next } = getAdjacentEvents(ev);
    if (prevBtn) {
      prevBtn.disabled = !prev;
      prevBtn.onclick = prev ? () => openCalendarEventDetailModal(prev) : null;
    }
    if (nextBtn) {
      nextBtn.disabled = !next;
      nextBtn.onclick = next ? () => openCalendarEventDetailModal(next) : null;
    }

    const stuOptions = state.students
      .map((s) => `<option value="${esc(s.id)}">${esc(fullName(s))} (${esc(s.studentId)})</option>`)
      .join('');

    const STATUS_BTNS = [
      { key: 'pending', label: 'در انتظار' },
      { key: 'submitted', label: 'تحویل ✓' },
      { key: 'late', label: 'تأخیر' },
      { key: 'missed', label: 'تحویل نشده' }
    ];

    const stuPhaseStatus = stu ? (stu.phaseDeliveries?.[phase]?.status || 'pending') : 'pending';
    const stuGh = stu ? safeHref(stu.project?.githubUrl) : '';
    const stuLive = stu ? safeHref(stu.project?.liveSiteUrl) : '';

    if (bodyEl) {
      bodyEl.innerHTML = `
        ${meetHref ? `
          <div class="flex flex-wrap items-center gap-2">
            <a href="${esc(meetHref)}" target="_blank" rel="noopener noreferrer" class="btn-solid flex-1 no-underline text-xs py-2.5">
              ورود به جلسه آنلاین (${esc(modeInfo.shortLabel)}) ↗
            </a>
            <button type="button" id="cal-detail-copy-meet" class="btn-quiet text-xs py-2.5 px-3 shrink-0">کپی لینک</button>
          </div>
        ` : ''}

        ${stu ? `
          <div class="surface-well rounded-xl p-4 space-y-3">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="space-y-0.5 min-w-0">
                <div class="type-kicker">دانشجوی متناظر</div>
                <div class="font-bold text-sm">${esc(fullName(stu))}</div>
                <div class="flex flex-wrap items-center gap-2 text-[11px]" style="color:var(--ink-3)">
                  <span class="font-mono" dir="ltr">${esc(stu.studentId)}</span>
                  ${stu.project?.title ? `<span>· ${esc(stu.project.title)}</span>` : ''}
                </div>
              </div>
              <button type="button" id="cal-detail-open-student" class="btn-solid py-1.5 px-3 text-xs shrink-0">
                ورود به پرونده دانشجو ←
              </button>
            </div>
            ${(stuGh || stuLive) ? `
              <div class="flex flex-wrap items-center gap-1.5">
                ${stuGh ? `<a href="${esc(stuGh)}" target="_blank" rel="noopener noreferrer" class="btn-ghost-accent py-0.5 px-2 text-[11px] no-underline">GitHub ↗</a>` : ''}
                ${stuLive ? `<a href="${esc(stuLive)}" target="_blank" rel="noopener noreferrer" class="btn-ghost-accent py-0.5 px-2 text-[11px] no-underline">وب‌سایت مستقرشده ↗</a>` : ''}
              </div>
            ` : ''}
            <div class="pt-2.5 hairline-t space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <span class="font-bold">ثبت سریع وضعیت ارائه ${esc(phaseMeta.shortLabel)}:</span>
                ${phase <= 3 ? '<span style="color:var(--ink-3)">عدم تحویل = کسر ۰.۵ نمره</span>' : ''}
              </div>
              <div class="quick-status-group w-full justify-start" role="group" aria-label="وضعیت ارائه این فاز">
                ${STATUS_BTNS.map((b) => `
                  <button type="button" data-detail-set-phase="${esc(b.key)}" class="quick-status-btn flex-1 ${stuPhaseStatus === b.key ? 'is-active' : ''}" data-status="${esc(b.key)}">
                    ${esc(b.label)}
                  </button>
                `).join('')}
              </div>
            </div>
          </div>
        ` : `
          <div class="portal-alert space-y-2.5" data-tone="${ev.isAvailableSlot ? 'neutral' : 'warn'}">
            <div class="text-xs font-bold">
              ${ev.isAvailableSlot ? 'این تایم هنوز توسط دانشجویی رزرو نشده است.' : 'این رویداد به دانشجویی متصل نشده است.'}
            </div>
            <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <select id="cal-detail-assign-select" class="field-input text-xs flex-1">
                <option value="">انتخاب دانشجو برای اتصال به این رویداد...</option>
                ${stuOptions}
              </select>
              <button type="button" id="cal-detail-assign-btn" class="btn-solid text-xs shrink-0">اتصال به دانشجو</button>
            </div>
          </div>
        `}

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div class="surface-well rounded-lg p-3">
            <div class="type-kicker">زمان برگزاری</div>
            <div class="font-bold mt-0.5">${esc(formatJalaliDate(ev.startAt))}</div>
            <div class="text-[11px] mt-0.5" style="color:var(--ink-2)">ساعت ${esc(formatTime(ev.startAt))}${ev.endAt ? ` تا ${esc(formatTime(ev.endAt))}` : ''}</div>
          </div>
          <div class="surface-well rounded-lg p-3">
            <div class="type-kicker">مکان / نحوه برگزاری</div>
            <div class="font-bold mt-0.5">${esc(modeInfo.label)}</div>
            <div class="text-[11px] mt-0.5" style="color:var(--ink-2)">${ev.location ? esc(ev.location) : 'مکان ثبت نشده'}</div>
          </div>
          ${freeze ? `
            <div class="portal-alert sm:col-span-2 py-2 px-3" data-tone="warn">
              مهلت فریز کد (۴ ساعت پیش از ارائه): <strong>${esc(freeze)}</strong>
            </div>
          ` : ''}
          ${ev.note ? `
            <div class="surface-well rounded-lg p-3 sm:col-span-2">
              <div class="type-kicker">یادداشت</div>
              <div class="mt-1 whitespace-pre-line">${esc(ev.note)}</div>
            </div>
          ` : ''}
        </div>
      `;

      bodyEl.querySelector('#cal-detail-copy-meet')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(meetHref);
          toast('لینک جلسه کپی شد.', 'success');
        } catch {
          toast('امکان کپی خودکار وجود ندارد؛ لینک را مستقیم باز کنید.', 'warn');
        }
      });

      bodyEl.querySelector('#cal-detail-open-student')?.addEventListener('click', () => {
        closeModal('calendar-event-detail-modal');
        openStudentDrawer(stu.id, 'info');
      });

      bodyEl.querySelectorAll('[data-detail-set-phase]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const status = btn.getAttribute('data-detail-set-phase');
          try {
            const res = await api(`/api/instructor/students/${encodeURIComponent(stu.id)}/phases`, {
              method: 'PUT',
              body: { phase, status }
            });
            const idx = state.students.findIndex((s) => s.id === stu.id);
            if (idx >= 0 && res.student) {
              state.students[idx] = res.student;
            } else if (stu.phaseDeliveries) {
              stu.phaseDeliveries[phase] = {
                ...(stu.phaseDeliveries[phase] || {}),
                status,
                updatedAt: new Date().toISOString()
              };
            }
            toast(`وضعیت ${phaseMeta.shortLabel} برای ${fullName(stu)} به «${DELIVERY_STATUS_META[status]?.label || status}» ثبت شد.`, 'success');
            openCalendarEventDetailModal(ev);
          } catch (err) {
            toast(err.message, 'danger');
          }
        });
      });

      bodyEl.querySelector('#cal-detail-assign-btn')?.addEventListener('click', async () => {
        const selectedId = bodyEl.querySelector('#cal-detail-assign-select')?.value;
        if (!selectedId) {
          toast('ابتدا دانشجوی مورد نظر را انتخاب کنید.', 'warn');
          return;
        }
        try {
          const res = await api(`/api/instructor/calendar/events/${encodeURIComponent(ev.id)}`, {
            method: 'PUT',
            body: { matchedUserId: selectedId }
          });
          toast('رویداد با موفقیت به دانشجو متصل شد.', 'success');
          await loadDashboard({ preserveRubricDraft: true });
          const updated = state.calendarEvents.find((x) => x.id === ev.id) || res.event;
          if (updated) openCalendarEventDetailModal(updated);
        } catch (err) {
          toast(err.message, 'danger');
        }
      });
    }

    openModal('calendar-event-detail-modal');
  }

  function populateEventModalStudents(selectedId = '') {
    const sel = document.getElementById('cal-evt-student');
    if (!sel) return;
    sel.innerHTML = `
      <option value="">— بدون تخصیص (عمومی / نیازمند تطبیق) —</option>
      ${state.students.map((s) => `<option value="${esc(s.id)}">${esc(fullName(s))} (${esc(s.studentId)})</option>`).join('')}
    `;
    sel.value = selectedId || '';
  }

  function updateEventFreezePreview() {
    const startVal = document.getElementById('cal-evt-start')?.value;
    const previewEl = document.getElementById('cal-evt-freeze-preview');
    if (!previewEl) return;
    const iso = fromLocalDatetimeInput(startVal);
    if (!iso) {
      previewEl.classList.add('is-hidden');
      return;
    }
    const freeze = computeCodeFreeze(iso);
    previewEl.classList.remove('is-hidden');
    previewEl.innerHTML = `مهلت فریز کد (۴ ساعت پیش از ارائه): <strong>${esc(freeze)}</strong>`;
  }

  function openCalendarEventModal(ev = null, presetStudentId = '') {
    const isEdit = Boolean(ev && ev.id);
    document.getElementById('cal-evt-modal-title').textContent = isEdit ? 'ویرایش / مدیریت نوبت ارائه' : 'ثبت نوبت ارائه جدید';
    document.getElementById('cal-evt-id').value = isEdit ? ev.id : '';

    populateEventModalStudents(isEdit ? (ev.matchedUserId || '') : presetStudentId);
    document.getElementById('cal-evt-phase').value = String(isEdit ? (ev.phase || 1) : 1);
    document.getElementById('cal-evt-title').value = isEdit ? (ev.title || '') : '';
    document.getElementById('cal-evt-start').value = isEdit ? toLocalDatetimeInput(ev.startAt) : '';
    document.getElementById('cal-evt-end').value = isEdit && ev.endAt ? toLocalDatetimeInput(ev.endAt) : '';
    document.getElementById('cal-evt-mode').value = isEdit ? (ev.mode || 'online_meet') : 'online_meet';
    document.getElementById('cal-evt-location').value = isEdit ? (ev.location || '') : '';
    document.getElementById('cal-evt-url').value = isEdit ? (ev.meetingUrl || '') : '';
    document.getElementById('cal-evt-note').value = isEdit ? (ev.note || '') : '';

    const delBtn = document.getElementById('cal-evt-delete-btn');
    if (delBtn) delBtn.classList.toggle('is-hidden', !isEdit);

    updateEventFreezePreview();
    openModal('calendar-event-modal');
  }

  function updateTermDatePreviews() {
    const sVal = document.getElementById('cal-cfg-term-start')?.value || '';
    const eVal = document.getElementById('cal-cfg-term-end')?.value || '';
    const sEl = document.getElementById('cal-cfg-term-start-jalali');
    const eEl = document.getElementById('cal-cfg-term-end-jalali');
    if (sEl) sEl.textContent = sVal ? `معادل شمسی: ${formatJalaliDate(`${sVal}T12:00:00Z`)}` : 'بدون محدودیت شروع';
    if (eEl) eEl.textContent = eVal ? `معادل شمسی: ${formatJalaliDate(`${eVal}T12:00:00Z`)}` : 'بدون محدودیت پایان';
  }

  function renderIgnoredEventsBox(cfg) {
    const ignoredWrap = document.getElementById('cal-cfg-ignored-wrap');
    const ignoredCountEl = document.getElementById('cal-cfg-ignored-count');
    const count = Array.isArray(cfg?.ignoredExternalUids) ? cfg.ignoredExternalUids.length : 0;
    if (ignoredWrap && ignoredCountEl) {
      ignoredWrap.classList.toggle('is-hidden', count === 0);
      ignoredCountEl.textContent = `${toFaDigits(count)} رویداد حذف‌شده از تقویم گوگل در همگام‌سازی‌های بعدی نادیده گرفته می‌شوند.`;
    }
  }

  function updatePhaseWindowPreviews() {
    [1, 2, 3, 4].forEach((p) => {
      const s = document.getElementById(`cal-cfg-p${p}-start`)?.value || '';
      const e = document.getElementById(`cal-cfg-p${p}-end`)?.value || '';
      const lbl = document.getElementById(`cal-cfg-p${p}-jalali`);
      if (lbl) {
        lbl.textContent = s && e
          ? `(${formatJalaliDate(`${s}T12:00:00Z`)} تا ${formatJalaliDate(`${e}T12:00:00Z`)})`
          : '';
      }
    });
  }

  function openCalendarConfigModal() {
    const cfg = state.calendarConfig || {};
    document.getElementById('cal-cfg-ics-url').value = cfg.icsUrl || '';
    document.getElementById('cal-cfg-id').value = cfg.calendarId || '';
    document.getElementById('cal-cfg-booking-url').value = cfg.appointmentBookingUrl || '';
    document.getElementById('cal-cfg-term-start').value = cfg.termStartDate || '';
    document.getElementById('cal-cfg-term-end').value = cfg.termEndDate || '';
    const pw = cfg.phaseWindows || {};
    [1, 2, 3, 4].forEach((p) => {
      const win = pw[p] || pw[String(p)] || {};
      const sEl = document.getElementById(`cal-cfg-p${p}-start`);
      const eEl = document.getElementById(`cal-cfg-p${p}-end`);
      if (sEl) sEl.value = win.start || '';
      if (eEl) eEl.value = win.end || '';
    });
    updateTermDatePreviews();
    updatePhaseWindowPreviews();
    renderIgnoredEventsBox(cfg);

    const keyNote = document.getElementById('cal-cfg-apikey-note');
    if (keyNote) {
      keyNote.textContent = cfg.hasApiKey
        ? 'کلید GOOGLE_CALENDAR_API_KEY در محیط سرور فعال است.'
        : 'توجه: کلید GOOGLE_CALENDAR_API_KEY در سرور تنظیم نشده است (استفاده از لینک iCal یا آپلود .ics بدون نیاز به کلید API کار می‌کند).';
    }

    const reportEl = document.getElementById('cal-cfg-last-report');
    if (reportEl) {
      if (cfg.lastSyncAt && cfg.lastSyncReport) {
        const r = cfg.lastSyncReport;
        const extra = [];
        if (r.skippedOutOfRange) extra.push(`خارج از بازه ترم ${toFaDigits(r.skippedOutOfRange)}`);
        if (r.skippedIgnored) extra.push(`نادیده‌گرفته‌شده ${toFaDigits(r.skippedIgnored)}`);
        const extraStr = extra.length ? `، ${extra.join('، ')}` : '';
        reportEl.innerHTML = `آخرین گزارش همگام‌سازی (${esc(formatJalaliDateTime(cfg.lastSyncAt))}): کل ${esc(toFaDigits(r.totalParsed))}، جدید ${esc(toFaDigits(r.added))}، به‌روز ${esc(toFaDigits(r.updated))}، تطبیق خودکار ${esc(toFaDigits(r.matched))}، نیازمند تخصیص ${esc(toFaDigits(r.unmatched))}${esc(extraStr)}.`;
      } else {
        reportEl.textContent = 'هنوز همگام‌سازی یا ورود فایل .ics انجام نشده است.';
      }
    }

    openModal('calendar-config-modal');
  }

  async function importIcsFile(file) {
    if (!file) return;
    try {
      const icsText = await file.text();
      if (!icsText.trim()) {
        toast('فایل انتخاب‌شده خالی است.', 'warn');
        return;
      }
      const res = await api('/api/instructor/calendar/import-ics', {
        method: 'POST',
        body: { icsText }
      });
      const r = res.report || {};
      toast(
        `فایل .ics وارد شد: ${toFaDigits(r.totalParsed || 0)} رویداد (${toFaDigits(r.matched || 0)} تطبیق، ${toFaDigits(r.unmatched || 0)} نیازمند تخصیص).`,
        'success'
      );
      await loadDashboard({ preserveRubricDraft: true });
      if (!document.getElementById('calendar-config-modal')?.classList.contains('is-hidden')) {
        openCalendarConfigModal();
      }
    } catch (err) {
      toast(err.message, 'danger');
    }
  }

  function updateCourseTermPreviews() {
    const sVal = document.getElementById('ci-term-start')?.value || '';
    const eVal = document.getElementById('ci-term-end')?.value || '';
    const sEl = document.getElementById('ci-term-start-jalali');
    const eEl = document.getElementById('ci-term-end-jalali');
    if (sEl) sEl.textContent = sVal ? `معادل شمسی: ${formatJalaliDate(`${sVal}T12:00:00Z`)}` : '';
    if (eEl) eEl.textContent = eVal ? `معادل شمسی: ${formatJalaliDate(`${eVal}T12:00:00Z`)}` : '';
  }

  /* ========================================================================
     نمای ۶: تنظیمات درس، ترم، کادر آموزشی، رمز عبور و پشتیبان (Settings)
     ======================================================================== */
  function renderSettingsView() {
    const ci = state.courseInfo || {};
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.value = v || '';
    };
    setVal('ci-course-title', ci.courseTitle);
    setVal('ci-term-title', ci.termTitle);
    setVal('ci-course-code', ci.courseCode);
    setVal('ci-university', ci.university);
    setVal('ci-instructor-name', ci.instructorName);
    setVal('ci-ta-names', ci.taNames);
    setVal('ci-class-schedule', ci.classSchedule);
    setVal('ci-term-start', ci.termStartDate);
    setVal('ci-term-end', ci.termEndDate);
    setVal('ci-channel-label', ci.courseChannelLabel);
    setVal('ci-channel-url', ci.courseChannelUrl);
    setVal('ci-description', ci.description);
    updateCourseTermPreviews();

    const staffEl = document.getElementById('staff-list-container');
    if (!staffEl) return;

    staffEl.innerHTML = state.staff.map((st) => `
      <div class="surface-well rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="space-y-0.5">
          <div class="flex items-center gap-2">
            <span class="font-bold">${esc(fullName(st))}</span>
            <span class="status-badge status-badge--accent">${esc(st.title || 'کادر آموزشی')}</span>
            ${st.id === state.user?.id ? '<span class="status-badge status-badge--neutral">حساب فعلی شما</span>' : ''}
          </div>
          <div class="font-mono text-[11px]" dir="ltr" style="color:var(--ink-3)">
            ${esc(st.username)}${st.email ? ` · ${esc(st.email)}` : ''}
          </div>
        </div>
        <div>
          ${st.mustChangePassword
            ? '<span class="status-badge status-badge--warm">رمز اولیه تغییر نکرده</span>'
            : '<span class="status-badge status-badge--accent">فعال</span>'}
        </div>
      </div>
    `).join('');
  }

  /* ========================================================================
     اتصال رویدادهای ثابت صفحه
     ======================================================================== */
  function bindStaticEvents() {
    document.getElementById('open-mobile-sidebar')?.addEventListener('click', () => setMobileSidebarOpen(true));
    document.getElementById('close-mobile-sidebar')?.addEventListener('click', () => setMobileSidebarOpen(false));
    document.getElementById('sidebar-backdrop')?.addEventListener('click', () => setMobileSidebarOpen(false));

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.getAttribute('data-view')));
    });

    document.querySelectorAll('[data-jump-view]').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.getAttribute('data-jump-view')));
    });

    document.querySelectorAll('[data-logout-btn]').forEach((btn) => {
      btn.addEventListener('click', () => logout());
    });

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
    });

    ['add-student-modal', 'calendar-config-modal', 'calendar-event-modal', 'calendar-event-detail-modal', 'batch-slots-modal'].forEach((mid) => {
      const m = document.getElementById(mid);
      m?.addEventListener('click', (e) => {
        if (e.target === m) closeModal(mid);
      });
    });

    // کشوی دانشجو
    document.getElementById('close-student-drawer')?.addEventListener('click', closeStudentDrawer);
    document.getElementById('student-drawer-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'student-drawer-backdrop') closeStudentDrawer();
    });
    document.querySelectorAll('[data-student-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.drawer.activeTab = btn.getAttribute('data-student-tab');
        renderDrawerTabs();
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeCalMoreMenu();
        if (state.drawer.open) closeStudentDrawer();
        ['add-student-modal', 'calendar-config-modal', 'calendar-event-modal', 'calendar-event-detail-modal', 'batch-slots-modal'].forEach(closeModal);
      }
    });

    document.addEventListener('click', (e) => {
      const dropdown = e.target.closest('.portal-dropdown');
      if (!dropdown) closeCalMoreMenu();
    });

    // منوی ابزارهای تقویم
    document.getElementById('cal-more-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const menu = document.getElementById('cal-more-menu');
      const btn = document.getElementById('cal-more-btn');
      if (!menu) return;
      const opening = menu.classList.contains('is-hidden');
      menu.classList.toggle('is-hidden', !opening);
      if (btn) btn.setAttribute('aria-expanded', opening ? 'true' : 'false');
    });
    document.getElementById('cal-more-menu')?.querySelectorAll('.portal-dropdown-item').forEach((item) => {
      item.addEventListener('click', () => closeCalMoreMenu());
    });

    // دکمه‌های فوتر مودال مشاهده جزئیات رویداد
    document.getElementById('cal-detail-edit-btn')?.addEventListener('click', () => {
      const ev = state.calendarEvents.find((x) => x.id === state.viewingEventId);
      closeModal('calendar-event-detail-modal');
      if (ev) openCalendarEventModal(ev);
    });
    document.getElementById('cal-detail-delete-btn')?.addEventListener('click', async () => {
      const evId = state.viewingEventId;
      if (!evId) return;
      const ok = await confirmAction({
        title: 'حذف نوبت ارائه',
        message: 'آیا این نوبت ارائه از تقویم حذف شود؟',
        okLabel: 'حذف نوبت',
        danger: true
      });
      if (!ok) return;
      try {
        await api(`/api/instructor/calendar/events/${encodeURIComponent(evId)}`, { method: 'DELETE' });
        toast('نوبت ارائه حذف شد.', 'success');
        closeModal('calendar-event-detail-modal');
        await loadDashboard({ preserveRubricDraft: true });
        if (state.drawer.open && state.drawer.studentId) {
          await refreshStudentDrawerData();
        }
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    // سوییچ نمای دانشجویان (جدول / ثبت سریع ارائه‌ها)
    document.querySelectorAll('[data-students-mode]').forEach((btn) => {
      btn.addEventListener('click', () => setStudentsViewMode(btn.getAttribute('data-students-mode')));
    });

    document.querySelectorAll('[data-quick-phase]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.quickPhase = Number(btn.getAttribute('data-quick-phase') || 1);
        renderQuickPhasesView();
      });
    });

    document.getElementById('quick-phase-search')?.addEventListener('input', (e) => {
      state.quickPhaseSearch = e.target.value;
      renderQuickPhasesView();
    });

    document.getElementById('quick-phase-filter')?.addEventListener('change', (e) => {
      state.quickPhaseFilter = e.target.value || 'all';
      renderQuickPhasesView();
    });

    document.getElementById('quick-mark-pending-submitted-btn')?.addEventListener('click', () => {
      const phase = Number(state.quickPhase || 1);
      const rows = getQuickPhaseRows();
      let changed = 0;
      rows.forEach(({ stu, effective }) => {
        if ((effective.status || 'pending') === 'pending') {
          const key = getQuickPhaseKey(stu.id, phase);
          const next = { studentId: stu.id, phase, status: 'submitted', note: effective.note || '' };
          if (isQuickPhaseEntryDirty(stu, phase, next)) {
            state.quickPhaseDraft[key] = next;
            changed += 1;
          }
        }
      });
      if (changed > 0) {
        renderQuickPhasesView();
        toast(`${toFaDigits(changed)} دانشجوی در انتظار به «تحویل ✓» تغییر یافت. برای ثبت نهایی دکمه ذخیره را بزنید.`, 'info');
      } else {
        toast('دانشجوی در انتظاری در لیست فعلی وجود ندارد.', 'warn');
      }
    });

    document.getElementById('quick-phase-discard-btn')?.addEventListener('click', () => {
      state.quickPhaseDraft = {};
      renderQuickPhasesView();
      toast('تغییرات ذخیره‌نشده لغو شد.', 'info');
    });

    document.getElementById('quick-phase-save-btn')?.addEventListener('click', async () => {
      const updates = Object.values(state.quickPhaseDraft);
      if (updates.length === 0) return;
      const btn = document.getElementById('quick-phase-save-btn');
      if (btn) btn.disabled = true;
      try {
        const res = await api('/api/instructor/phases/batch', {
          method: 'PUT',
          body: { updates }
        });
        state.quickPhaseDraft = {};
        toast(`وضعیت ارائه ${toFaDigits(res.updatedCount || updates.length)} دانشجو با موفقیت ثبت شد.`, 'success');
        const scrollY = window.scrollY;
        await loadDashboard({ preserveRubricDraft: true });
        window.scrollTo({ top: scrollY });
      } catch (err) {
        toast(err.message, 'danger');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById('calendar-clear-filter-btn')?.addEventListener('click', () => {
      state.calendarStudentFilter = 'all';
      renderCalendarView();
    });

    // فرم مشخصات درس و ترم جاری
    document.getElementById('ci-term-start')?.addEventListener('input', updateCourseTermPreviews);
    document.getElementById('ci-term-end')?.addEventListener('input', updateCourseTermPreviews);
    document.getElementById('course-info-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        courseTitle: document.getElementById('ci-course-title').value.trim(),
        termTitle: document.getElementById('ci-term-title').value.trim(),
        courseCode: document.getElementById('ci-course-code').value.trim(),
        university: document.getElementById('ci-university').value.trim(),
        instructorName: document.getElementById('ci-instructor-name').value.trim(),
        taNames: document.getElementById('ci-ta-names').value.trim(),
        classSchedule: document.getElementById('ci-class-schedule').value.trim(),
        termStartDate: document.getElementById('ci-term-start').value.trim(),
        termEndDate: document.getElementById('ci-term-end').value.trim(),
        courseChannelLabel: document.getElementById('ci-channel-label').value.trim(),
        courseChannelUrl: document.getElementById('ci-channel-url').value.trim(),
        description: document.getElementById('ci-description').value.trim()
      };
      try {
        const res = await api('/api/instructor/course-info', {
          method: 'PUT',
          body: payload
        });
        state.courseInfo = res.courseInfo || payload;
        if (res.calendarConfig) state.calendarConfig = res.calendarConfig;
        toast('مشخصات درس و ترم جاری ذخیره شد.', 'success');
        renderShellHeader();
        renderOverviewCourseBanner();
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    // نمای کلی
    document.getElementById('overview-refresh-btn')?.addEventListener('click', async () => {
      try {
        await loadDashboard({ preserveRubricDraft: true });
        toast('اطلاعات کلاس به‌روزرسانی شد.', 'success');
      } catch (err) {
        toast(err.message, 'danger');
      }
    });
    document.getElementById('overview-add-student-btn')?.addEventListener('click', () => openModal('add-student-modal'));
    document.getElementById('open-add-student-btn')?.addEventListener('click', () => openModal('add-student-modal'));

    // جستجو و فیلتر دانشجویان
    document.getElementById('student-search-input')?.addEventListener('input', (e) => {
      state.studentSearch = e.target.value;
      renderStudentsView();
    });
    document.getElementById('student-filter-select')?.addEventListener('change', (e) => {
      state.studentFilter = e.target.value;
      renderStudentsView();
    });

    // افزودن دانشجو
    document.getElementById('add-student-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const firstName = document.getElementById('new-stu-first').value.trim();
      const lastName = document.getElementById('new-stu-last').value.trim();
      const studentId = toEnDigits(document.getElementById('new-stu-id').value).trim();
      const email = document.getElementById('new-stu-email').value.trim();

      try {
        await api('/api/instructor/students', {
          method: 'POST',
          body: { firstName, lastName, studentId, email: email || undefined }
        });
        toast(`دانشجو ${firstName} ${lastName} اضافه شد.`, 'success');
        document.getElementById('add-student-form').reset();
        closeModal('add-student-modal');
        await loadDashboard({ preserveRubricDraft: true });
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    // طراحی و مشاهده ماتریس روبریک
    document.getElementById('rubric-edit-btn')?.addEventListener('click', () => {
      state.rubricDraft = cloneRubric(state.rubric);
      state.rubricDirty = false;
      state.rubricEditMode = true;
      renderRubricDesigner();
    });

    document.getElementById('rubric-cancel-edit-btn')?.addEventListener('click', async () => {
      if (state.rubricDirty) {
        const ok = await confirmAction({
          title: 'انصراف از ویرایش روبریک',
          message: 'تغییرات ذخیره‌نشده شما از بین می‌رود. آیا مطمئن هستید؟',
          okLabel: 'انصراف و بازگشت به مشاهده',
          danger: true
        });
        if (!ok) return;
      }
      state.rubricDraft = cloneRubric(state.rubric);
      state.rubricDirty = false;
      state.rubricEditMode = false;
      renderRubricDesigner();
    });

    document.querySelectorAll('[data-rubric-phase]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.rubricPhaseFilter = btn.getAttribute('data-rubric-phase') || 'all';
        renderRubricDesigner();
      });
    });

    document.getElementById('rubric-add-btn')?.addEventListener('click', () => {
      const phase = state.rubricPhaseFilter !== 'all' ? Number(state.rubricPhaseFilter) : 1;
      state.rubricDraft.push({
        id: `rub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        phase,
        order: state.rubricDraft.length + 1,
        title: 'معیار ارزیابی جدید',
        source: 'پرونده تحلیلی و MVP',
        maxScore: 0.5,
        passThreshold: 0.25,
        passCriteria: '',
        isBonus: false,
        levels: {
          excellent: '',
          good: '',
          acceptable: '',
          needs_work: ''
        }
      });
      state.rubricDirty = true;
      renderRubricDesigner();
      toast('معیار جدید به انتهای لیست اضافه شد.', 'info');
    });

    document.getElementById('rubric-save-btn')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/instructor/rubric', {
          method: 'PUT',
          body: { rubric: state.rubricDraft }
        });
        state.rubric = res.rubric || [];
        state.rubricDraft = cloneRubric(state.rubric);
        state.rubricDirty = false;
        state.rubricEditMode = false;
        toast('ماتریس روبریک ذخیره و نمرات بازمحاسبه شد.', 'success');
        await loadDashboard();
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    document.getElementById('rubric-reset-btn')?.addEventListener('click', async () => {
      const ok = await confirmAction({
        title: 'بازگردانی روبریک پیش‌فرض درس',
        message: 'آیا ماتریس روبریک به ۷ معیار استاندارد اولیه درس (۶ نمره قطعی + ۱ نمره تشویقی) بازگردانی شود؟',
        okLabel: 'بازگردانی پیش‌فرض',
        danger: true
      });
      if (!ok) return;
      try {
        await api('/api/instructor/rubric/reset', { method: 'POST' });
        state.rubricDirty = false;
        toast('روبریک به حالت پیش‌فرض درس بازگردانی شد.', 'success');
        await loadDashboard();
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    // اطلاعیه‌ها
    document.getElementById('ann-cancel-edit-btn')?.addEventListener('click', resetAnnouncementForm);
    document.getElementById('announcement-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = document.getElementById('ann-edit-id').value;
      const payload = {
        title: document.getElementById('ann-title-input').value.trim(),
        phase: Number(document.getElementById('ann-phase-select').value || 0),
        priority: document.getElementById('ann-priority-select').value,
        dueDate: fromLocalDatetimeInput(document.getElementById('ann-due-input').value),
        content: document.getElementById('ann-content-input').value.trim(),
        pinned: document.getElementById('ann-pinned-checkbox').checked
      };
      try {
        if (editId) {
          await api(`/api/instructor/announcements/${encodeURIComponent(editId)}`, {
            method: 'PUT',
            body: payload
          });
          toast('اطلاعیه به‌روزرسانی شد.', 'success');
        } else {
          await api('/api/instructor/announcements', {
            method: 'POST',
            body: payload
          });
          toast('اطلاعیه جدید منتشر شد.', 'success');
        }
        resetAnnouncementForm();
        await loadDashboard({ preserveRubricDraft: true });
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    // تقویم و گوگل کلندر
    document.getElementById('cal-new-event-btn')?.addEventListener('click', () => openCalendarEventModal(null));

    document.getElementById('cal-batch-slots-btn')?.addEventListener('click', () => {
      const dateEl = document.getElementById('batch-slot-date');
      const jalaliEl = document.getElementById('batch-slot-date-jalali');
      if (dateEl && !dateEl.value) {
        const d = new Date(Date.now() + 86400000);
        dateEl.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }
      if (jalaliEl && dateEl?.value) {
        jalaliEl.textContent = `معادل شمسی: ${formatJalaliDate(`${dateEl.value}T12:00:00Z`)}`;
      }
      openModal('batch-slots-modal');
    });

    document.getElementById('batch-slot-date')?.addEventListener('input', (e) => {
      const jalaliEl = document.getElementById('batch-slot-date-jalali');
      if (jalaliEl) {
        jalaliEl.textContent = e.target.value
          ? `معادل شمسی: ${formatJalaliDate(`${e.target.value}T12:00:00Z`)}`
          : '';
      }
    });

    document.getElementById('batch-slots-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const res = await api('/api/instructor/calendar/slots/batch', {
          method: 'POST',
          body: {
            phase: Number(document.getElementById('batch-slot-phase').value || 1),
            durationMinutes: Number(document.getElementById('batch-slot-duration').value || 20),
            date: document.getElementById('batch-slot-date').value,
            startTime: document.getElementById('batch-slot-start').value,
            endTime: document.getElementById('batch-slot-end').value,
            mode: document.getElementById('batch-slot-mode').value,
            location: document.getElementById('batch-slot-location').value.trim(),
            meetingUrl: document.getElementById('batch-slot-url').value.trim()
          }
        });
        toast(`${toFaDigits(res.createdCount || 0)} تایم خالی ارائه ایجاد شد.`, 'success');
        closeModal('batch-slots-modal');
        await loadDashboard({ preserveRubricDraft: true });
      } catch (err) {
        toast(err.message, 'danger');
      }
    });
    document.getElementById('cal-config-btn')?.addEventListener('click', openCalendarConfigModal);
    document.getElementById('cal-evt-start')?.addEventListener('input', updateEventFreezePreview);

    document.getElementById('calendar-student-filter')?.addEventListener('change', (e) => {
      state.calendarStudentFilter = e.target.value || 'all';
      renderCalendarView();
    });

    document.getElementById('cal-upload-ics-btn')?.addEventListener('click', () => {
      const input = document.getElementById('quick-ics-file-input');
      if (input) {
        input.value = '';
        input.click();
      }
    });
    document.getElementById('quick-ics-file-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (file) await importIcsFile(file);
    });

    document.getElementById('modal-ics-upload-btn')?.addEventListener('click', async () => {
      const input = document.getElementById('modal-ics-file-input');
      const file = input?.files?.[0];
      if (!file) {
        toast('ابتدا یک فایل .ics انتخاب کنید.', 'warn');
        return;
      }
      await importIcsFile(file);
      input.value = '';
    });

    document.getElementById('cal-sync-btn')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/instructor/calendar/sync', { method: 'POST', body: {} });
        const r = res.report || {};
        toast(
          `همگام‌سازی انجام شد: ${toFaDigits(r.totalParsed || 0)} رویداد بررسی و ${toFaDigits(r.matched || 0)} مورد به دانشجویان متصل شد.`,
          'success'
        );
        await loadDashboard({ preserveRubricDraft: true });
      } catch (err) {
        toast(err.message, err.code === 'CALENDAR_NOT_CONFIGURED' ? 'warn' : 'danger');
        if (err.code === 'CALENDAR_NOT_CONFIGURED') {
          openCalendarConfigModal();
        }
      }
    });

    async function saveCalendarConfig() {
      const icsUrl = document.getElementById('cal-cfg-ics-url').value.trim();
      const calendarId = document.getElementById('cal-cfg-id').value.trim();
      const appointmentBookingUrl = document.getElementById('cal-cfg-booking-url').value.trim();
      const termStartDate = document.getElementById('cal-cfg-term-start').value.trim();
      const termEndDate = document.getElementById('cal-cfg-term-end').value.trim();
      const phaseWindows = {};
      let hasAnyWindow = false;
      [1, 2, 3, 4].forEach((p) => {
        const start = document.getElementById(`cal-cfg-p${p}-start`)?.value.trim() || '';
        const end = document.getElementById(`cal-cfg-p${p}-end`)?.value.trim() || '';
        if (start && end) {
          phaseWindows[p] = { start, end };
          hasAnyWindow = true;
        }
      });
      const res = await api('/api/instructor/calendar/config', {
        method: 'PUT',
        body: {
          icsUrl,
          calendarId,
          appointmentBookingUrl,
          termStartDate,
          termEndDate,
          phaseWindows: hasAnyWindow ? phaseWindows : null,
          phaseWindowsLocked: hasAnyWindow
        }
      });
      state.calendarConfig = res.calendarConfig || {};
      return res;
    }

    document.getElementById('cal-cfg-term-start')?.addEventListener('input', updateTermDatePreviews);
    document.getElementById('cal-cfg-term-end')?.addEventListener('input', updateTermDatePreviews);
    [1, 2, 3, 4].forEach((p) => {
      document.getElementById(`cal-cfg-p${p}-start`)?.addEventListener('input', updatePhaseWindowPreviews);
      document.getElementById(`cal-cfg-p${p}-end`)?.addEventListener('input', updatePhaseWindowPreviews);
    });

    document.getElementById('cal-cfg-auto-phases-btn')?.addEventListener('click', () => {
      const p1Start = document.getElementById('cal-cfg-p1-start')?.value.trim()
        || document.getElementById('cal-cfg-term-start')?.value.trim();
      if (!p1Start) {
        toast('ابتدا تاریخ شروع فاز ۱ (یا شروع ترم) را وارد کنید.', 'warn');
        return;
      }
      const [y, m, d] = p1Start.split('-').map(Number);
      const baseDt = new Date(Date.UTC(y, m - 1, d));
      const offsetFromSat = (baseDt.getUTCDay() + 1) % 7;
      const satMs = baseDt.getTime() - offsetFromSat * 86400000;
      const toYmd = (ms) => {
        const dt = new Date(ms);
        return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
      };
      [1, 2, 3, 4].forEach((p) => {
        const sMs = satMs + (p - 1) * 28 * 86400000;
        const eMs = sMs + 6 * 86400000;
        const sEl = document.getElementById(`cal-cfg-p${p}-start`);
        const eEl = document.getElementById(`cal-cfg-p${p}-end`);
        if (sEl) sEl.value = toYmd(sMs);
        if (eEl) eEl.value = toYmd(eMs);
      });
      updatePhaseWindowPreviews();
      toast('بازه‌های ۴ فاز (شنبه تا جمعه با فاصله ۳ هفته) محاسبه شد.', 'info');
    });

    document.getElementById('cal-cfg-clear-ignored-btn')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/instructor/calendar/config', {
          method: 'PUT',
          body: { clearIgnored: true }
        });
        state.calendarConfig = res.calendarConfig || {};
        renderIgnoredEventsBox(state.calendarConfig);
        toast('لیست رویدادهای نادیده‌گرفته‌شده پاک شد.', 'success');
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    document.getElementById('calendar-config-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await saveCalendarConfig();
        toast('تنظیمات اتصال Google Calendar ذخیره شد.', 'success');
        closeModal('calendar-config-modal');
        await loadDashboard({ preserveRubricDraft: true });
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    document.getElementById('cal-cfg-save-sync-btn')?.addEventListener('click', async () => {
      try {
        await saveCalendarConfig();
        const res = await api('/api/instructor/calendar/sync', { method: 'POST', body: {} });
        const r = res.report || {};
        toast(
          `تنظیمات ذخیره و ${toFaDigits(r.totalParsed || 0)} رویداد همگام‌سازی شد.`,
          'success'
        );
        closeModal('calendar-config-modal');
        await loadDashboard({ preserveRubricDraft: true });
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    document.getElementById('calendar-event-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const editId = document.getElementById('cal-evt-id').value;
      const startAt = fromLocalDatetimeInput(document.getElementById('cal-evt-start').value);
      if (!startAt) {
        toast('زمان شروع معتبر وارد کنید.', 'warn');
        return;
      }
      const endAt = fromLocalDatetimeInput(document.getElementById('cal-evt-end').value);
      const payload = {
        matchedUserId: document.getElementById('cal-evt-student').value || '',
        phase: Number(document.getElementById('cal-evt-phase').value || 1),
        title: document.getElementById('cal-evt-title').value.trim(),
        startAt,
        endAt: endAt || undefined,
        mode: document.getElementById('cal-evt-mode').value,
        location: document.getElementById('cal-evt-location').value.trim(),
        meetingUrl: document.getElementById('cal-evt-url').value.trim(),
        note: document.getElementById('cal-evt-note').value.trim()
      };

      try {
        if (editId) {
          await api(`/api/instructor/calendar/events/${encodeURIComponent(editId)}`, {
            method: 'PUT',
            body: payload
          });
          toast('نوبت ارائه ویرایش شد.', 'success');
        } else {
          await api('/api/instructor/calendar/events', {
            method: 'POST',
            body: payload
          });
          toast('نوبت ارائه جدید ثبت شد.', 'success');
        }
        closeModal('calendar-event-modal');
        await loadDashboard({ preserveRubricDraft: true });
        if (state.drawer.open && state.drawer.studentId) {
          await refreshStudentDrawerData();
        }
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    document.getElementById('cal-evt-delete-btn')?.addEventListener('click', async () => {
      const editId = document.getElementById('cal-evt-id').value;
      if (!editId) return;
      const ok = await confirmAction({
        title: 'حذف نوبت ارائه',
        message: 'آیا این نوبت ارائه از تقویم حذف شود؟',
        okLabel: 'حذف نوبت',
        danger: true
      });
      if (!ok) return;
      try {
        await api(`/api/instructor/calendar/events/${encodeURIComponent(editId)}`, { method: 'DELETE' });
        toast('نوبت ارائه حذف شد.', 'success');
        closeModal('calendar-event-modal');
        await loadDashboard({ preserveRubricDraft: true });
        if (state.drawer.open && state.drawer.studentId) {
          await refreshStudentDrawerData();
        }
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    // تنظیمات: کادر آموزشی
    document.getElementById('add-staff-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        firstName: document.getElementById('staff-first-name').value.trim(),
        lastName: document.getElementById('staff-last-name').value.trim(),
        username: toEnDigits(document.getElementById('staff-username').value).trim(),
        title: document.getElementById('staff-title').value.trim() || 'دستیار تدریس',
        email: document.getElementById('staff-email').value.trim(),
        password: document.getElementById('staff-password').value
      };
      try {
        await api('/api/instructor/staff', { method: 'POST', body: payload });
        toast(`${payload.firstName} ${payload.lastName} به کادر آموزشی اضافه شد.`, 'success');
        document.getElementById('add-staff-form').reset();
        document.getElementById('staff-title').value = 'دستیار تدریس';
        await loadDashboard({ preserveRubricDraft: true });
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    // تغییر رمز عبور خود استاد
    document.getElementById('instructor-password-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPassword = document.getElementById('inst-cur-pass').value;
      const newPassword = document.getElementById('inst-new-pass').value;
      const confirmPassword = document.getElementById('inst-confirm-pass').value;
      if (newPassword.length < 6) {
        toast('کلمه عبور جدید باید حداقل ۶ کاراکتر باشد.', 'warn');
        return;
      }
      if (newPassword !== confirmPassword) {
        toast('تکرار کلمه عبور جدید با آن مطابقت ندارد.', 'warn');
        return;
      }
      try {
        await api('/api/auth/change-password', {
          method: 'POST',
          body: { currentPassword, newPassword }
        });
        toast('کلمه عبور شما با موفقیت تغییر یافت.', 'success');
        document.getElementById('instructor-password-form').reset();
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    // پشتیبان‌گیری و بازیابی JSON
    document.getElementById('backup-download-btn')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/instructor/backup');
        const json = JSON.stringify(res, null, 2);
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const dateTag = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = `yazd-ec-backup-${dateTag}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        toast('فایل پشتیبان JSON دانلود شد.', 'success');
      } catch (err) {
        toast(err.message, 'danger');
      }
    });

    document.getElementById('backup-restore-btn')?.addEventListener('click', () => {
      const input = document.getElementById('backup-restore-file');
      if (input) {
        input.value = '';
        input.click();
      }
    });

    document.getElementById('backup-restore-file')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const raw = await file.text();
        const parsed = JSON.parse(raw);
        const payload = parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
        const usersCount = Array.isArray(payload.users) ? payload.users.length : 0;
        const rubricCount = Array.isArray(payload.rubric) ? payload.rubric.length : 0;

        const ok = await confirmAction({
          title: 'بازیابی نسخه پشتیبان JSON',
          message: `آیا داده‌های فعلی سامانه با فایل پشتیبان (${toFaDigits(usersCount)} کاربر و ${toFaDigits(rubricCount)} معیار روبریک) جایگزین شوند؟`,
          okLabel: 'تایید و بازیابی',
          danger: true
        });
        if (!ok) return;

        const res = await api('/api/instructor/restore', {
          method: 'POST',
          body: { data: payload }
        });
        toast(`بازیابی انجام شد (${toFaDigits(res.restoredCounts?.users || 0)} کاربر).`, 'success');
        await loadDashboard();
      } catch (err) {
        toast(err.message || 'فایل پشتیبان معتبر نیست.', 'danger');
      }
    });
  }

  /* ========================================================================
     راه‌اندازی اولیه
     ======================================================================== */
  async function boot() {
    initThemeAndAudio();
    bindStaticEvents();

    try {
      const auth = await requireAuth('instructor');
      state.user = auth.user;
      state.storageInfo = auth.storageInfo || state.storageInfo;

      await loadDashboard();
      document.getElementById('portal-loading')?.classList.add('is-hidden');

      const hashView = (global.location.hash || '').replace('#', '').trim();
      switchView(hashView || 'overview');
    } catch (err) {
      // requireAuth در صورت 401 یا تغییر نقش، ریدایرکت را انجام می‌دهد
      const loadingEl = document.getElementById('portal-loading');
      if (loadingEl) {
        loadingEl.innerHTML = `<div class="text-xs" style="color:var(--danger)">${esc(err.message || 'خطا در بارگذاری پنل')}</div>`;
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
