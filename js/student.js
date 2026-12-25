/**
 * منطق پنل دانشجو — پرتال درس تجارت الکترونیکی دانشگاه یزد
 */
(function () {
  'use strict';

  const P = window.PortalCommon;
  if (!P) return;

  const VALID_VIEWS = [
    'overview',
    'profile',
    'self-eval',
    'grade',
    'activity',
    'calendar',
    'announcements'
  ];

  const LEVEL_META = [
    { key: 'excellent', label: 'عالی', ratio: 1.0 },
    { key: 'good', label: 'خوب', ratio: 0.8 },
    { key: 'acceptable', label: 'قابل قبول', ratio: 0.6 },
    { key: 'needs_work', label: 'نیازمند اصلاح', ratio: 0.3 }
  ];

  const state = {
    user: null,
    storageInfo: { persistent: true, driver: 'file' },
    rubric: [],
    announcements: [],
    unreadAnnouncementsCount: 0,
    comments: [],
    activities: [],
    myEvents: [],
    allEvents: [],
    availableSlots: [],
    slotPhaseFilter: 'all',
    calendarConfig: { appointmentBookingUrl: '', lastSyncAt: null },
    courseInfo: null,
    activeView: 'overview',
    commentPhaseFilter: 'all',
    announcementPhaseFilter: 'all',
    selfEvalDraft: {},
    calendarWidget: null
  };

  function byId(id) {
    return document.getElementById(id);
  }

  function formatNum(val) {
    if (val === null || val === undefined || val === '') return '—';
    const num = Number(val);
    if (!Number.isFinite(num)) return P.toFaDigits(String(val));
    const rounded = Number.isInteger(num) ? String(num) : String(Number(num.toFixed(2)));
    return P.toFaDigits(rounded);
  }

  function fullName(user) {
    if (!user) return '';
    return `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username || '';
  }

  function getMilestonePenalty() {
    const deliveries = state.user?.phaseDeliveries || {};
    let missed = 0;
    for (const p of ['1', '2', '3']) {
      if (deliveries[p]?.status === 'missed') missed += 1;
    }
    const computed = Number((missed * 0.5).toFixed(2));
    const serverVal = Number(state.user?.evaluation?.milestonePenalty);
    return Number.isFinite(serverVal) ? serverVal : computed;
  }

  function buildSelfEvalDraftFromUser() {
    const existing = state.user?.selfEvaluation?.items || {};
    const draft = {};
    for (const item of state.rubric) {
      const saved = existing[item.id];
      draft[item.id] = {
        score:
          saved && saved.score !== undefined && saved.score !== null && saved.score !== ''
            ? Number(saved.score)
            : 0,
        level: saved?.level || '',
        metPass: Boolean(saved?.metPass),
        note: String(saved?.note || '')
      };
    }
    state.selfEvalDraft = draft;
  }

  function computeSelfEvalTotals() {
    let coreEst = 0;
    let bonusEst = 0;
    let coreMax = 0;
    let bonusMax = 0;
    let filledCount = 0;

    for (const item of state.rubric) {
      const max = Number(item.maxScore || 0);
      const entry = state.selfEvalDraft[item.id] || { score: 0, level: '', metPass: false, note: '' };
      const score = Math.min(max, Math.max(0, Number(entry.score) || 0));

      if (item.isBonus) {
        bonusMax += max;
        bonusEst += score;
      } else {
        coreMax += max;
        coreEst += score;
      }

      if (entry.level || score > 0 || entry.metPass || (entry.note && entry.note.trim())) {
        filledCount += 1;
      }
    }

    const penalty = getMilestonePenalty();
    const netCoreEst = Math.max(0, coreEst - penalty);
    const totalEst = netCoreEst + bonusEst;

    return {
      coreEst: Number(coreEst.toFixed(2)),
      bonusEst: Number(bonusEst.toFixed(2)),
      coreMax: Number(coreMax.toFixed(2)),
      bonusMax: Number(bonusMax.toFixed(2)),
      penalty: Number(penalty.toFixed(2)),
      netCoreEst: Number(netCoreEst.toFixed(2)),
      totalEst: Number(totalEst.toFixed(2)),
      filledCount,
      totalCriteria: state.rubric.length
    };
  }

  function getNextOrLatestPresentation() {
    const events = Array.isArray(state.myEvents) ? state.myEvents : [];
    if (!events.length) return null;
    const now = Date.now();
    const sorted = [...events].sort(
      (a, b) => new Date(a.startAt || 0).getTime() - new Date(b.startAt || 0).getTime()
    );
    return sorted.find((ev) => new Date(ev.startAt || 0).getTime() >= now - 3600000) || sorted[0];
  }

  /* ========================================================================
     مدیریت سایدبار، کشوی موبایل و ناوبری نماهای ۷گانه
     ======================================================================== */
  function setMobileSidebarOpen(open) {
    const sidebar = byId('site-vertical-sidebar');
    const backdrop = byId('sidebar-backdrop');
    if (sidebar) sidebar.classList.toggle('is-open', open);
    if (backdrop) backdrop.classList.toggle('is-open', open);
  }

  function switchView(viewName, { updateHash = true } = {}) {
    const target = VALID_VIEWS.includes(viewName) ? viewName : 'overview';
    state.activeView = target;

    document.querySelectorAll('[data-view-panel]').forEach((panel) => {
      panel.classList.toggle('is-hidden', panel.getAttribute('data-view-panel') !== target);
    });

    document.querySelectorAll('#student-nav-list [data-view]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-view') === target);
    });

    if (updateHash && window.location.hash !== `#${target}`) {
      try {
        history.replaceState(null, '', `#${target}`);
      } catch {
        window.location.hash = target;
      }
    }

    setMobileSidebarOpen(false);

    if (target === 'calendar' && state.calendarWidget) {
      state.calendarWidget.setEvents(state.allEvents);
    }

    if (window.spatialAudio) {
      window.spatialAudio.playClick(540, 0.025);
    }
  }

  function syncHeaderAndSidebar() {
    const user = state.user;
    if (!user) return;
    const name = fullName(user);
    const sid = user.studentId || user.username || '';

    const nameEl = byId('sidebar-student-name');
    const sidEl = byId('sidebar-student-id');
    const projEl = byId('sidebar-project-title');
    const mobileBadge = byId('mobile-student-badge');
    const greeting = byId('overview-greeting');

    if (state.courseInfo) {
      const ci = state.courseInfo;
      const sideCourse = byId('student-sidebar-course-title');
      const sideTerm = byId('student-sidebar-term-badge');
      if (sideCourse && ci.courseTitle) {
        sideCourse.textContent = `درس ${ci.courseTitle}`;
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
        document.title = `پنل دانشجو | درس ${ci.courseTitle}${ci.termTitle ? ` (${ci.termTitle})` : ''}`;
      }
    }

    if (nameEl) nameEl.textContent = name;
    if (sidEl) sidEl.textContent = sid;
    if (projEl) {
      projEl.textContent = user.project?.title?.trim() || 'عنوان پروژه هنوز ثبت نشده';
    }
    if (mobileBadge) {
      mobileBadge.textContent = `${name} · ${sid}`;
    }
    if (greeting) {
      greeting.textContent = `خوش آمدید، ${name}`;
    }

    const unread = Number(state.unreadAnnouncementsCount || 0);
    const navBadge = byId('nav-unread-badge');
    if (navBadge) {
      navBadge.textContent = P.toFaDigits(unread);
      navBadge.classList.toggle('is-hidden', unread <= 0);
    }

    const storageBanner = byId('storage-warning-banner');
    if (storageBanner) {
      if (state.storageInfo && state.storageInfo.persistent === false) {
        storageBanner.classList.remove('is-hidden');
        storageBanner.innerHTML =
          '<strong>هشدار محیط ذخیره‌سازی موقت:</strong> سرویس پایگاه‌داده دائمی (Redis) متصل نیست و تغییرات روی حافظه موقت سرور ذخیره می‌شوند.';
      } else {
        storageBanner.classList.add('is-hidden');
      }
    }
  }

  /* ========================================================================
     نمای ۱: پیشخوان دانشجو (overview)
     ======================================================================== */
  function renderStudentCourseCard() {
    const card = byId('student-overview-course-card');
    if (!card) return;
    const ci = state.courseInfo;
    if (!ci || (!ci.courseTitle && !ci.termTitle)) {
      card.classList.add('is-hidden');
      card.innerHTML = '';
      return;
    }

    const channelHref = P.safeHref(ci.courseChannelUrl || '');
    const termRangeText =
      ci.termStartDate || ci.termEndDate
        ? `${ci.termStartDate ? P.formatJalaliDate(`${ci.termStartDate}T12:00:00Z`) : '…'} تا ${ci.termEndDate ? P.formatJalaliDate(`${ci.termEndDate}T12:00:00Z`) : '…'}`
        : '';

    const metaItems = [];
    if (ci.instructorName) metaItems.push({ label: 'استاد درس', value: ci.instructorName });
    if (ci.taNames) metaItems.push({ label: 'دستیار تدریس', value: ci.taNames });
    if (ci.classSchedule) metaItems.push({ label: 'زمان و مکان کلاس', value: ci.classSchedule });
    if (termRangeText) metaItems.push({ label: 'بازه ترم جاری', value: termRangeText });

    card.classList.remove('is-hidden');
    card.innerHTML = `
      <div class="flex flex-col md:flex-row md:items-start justify-between gap-4">
        <div class="space-y-1.5 min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            ${ci.termTitle ? `<span class="status-badge status-badge--accent">${P.esc(ci.termTitle)}</span>` : ''}
            ${ci.courseCode ? `<span class="status-badge status-badge--neutral font-mono" dir="ltr">کد: ${P.esc(ci.courseCode)}</span>` : ''}
            ${ci.university ? `<span class="text-[11px]" style="color:var(--ink-3)">${P.esc(ci.university)}</span>` : ''}
          </div>
          <h2 class="type-subheading text-base m-0">${P.esc(ci.courseTitle || 'تجارت الکترونیکی')}</h2>
          ${ci.description ? `<p class="text-xs m-0 leading-relaxed" style="color:var(--ink-2)">${P.esc(ci.description)}</p>` : ''}
        </div>
        ${channelHref ? `
          <a href="${P.esc(channelHref)}" target="_blank" rel="noopener noreferrer" class="btn-ghost-accent text-xs shrink-0 no-underline">
            ${P.esc(ci.courseChannelLabel || 'کانال / سامانه درس')} ↗
          </a>
        ` : ''}
      </div>
      ${metaItems.length ? `
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mt-3.5 pt-3.5 hairline-t text-xs">
          ${metaItems.map((m) => `
            <div class="surface-well rounded-lg px-3 py-2">
              <div class="text-[10px]" style="color:var(--ink-3)">${P.esc(m.label)}</div>
              <div class="font-semibold mt-0.5 truncate" title="${P.esc(m.value)}">${P.esc(m.value)}</div>
            </div>
          `).join('')}
        </div>
      ` : ''}
    `;
  }

  function renderOverview() {
    const user = state.user;
    if (!user) return;
    renderStudentCourseCard();

    const evalObj = user.evaluation || {};
    const published = Boolean(evalObj.published);
    const deliveries = user.phaseDeliveries || {};
    let deliveredCount = 0;
    let missedCoreCount = 0;
    for (const p of ['1', '2', '3', '4']) {
      const st = deliveries[p]?.status || 'pending';
      if (st === 'submitted' || st === 'late') deliveredCount += 1;
      if (p !== '4' && st === 'missed') missedCoreCount += 1;
    }

    const selfSubmittedAt = user.selfEvaluation?.submittedAt;
    const selfUpdatedAt = user.selfEvaluation?.updatedAt;
    const selfTotals = computeSelfEvalTotals();
    let selfEvalLabel = 'تکمیل نشده';
    let selfEvalSub = 'هنوز خودارزیابی ثبت نشده است';
    if (selfSubmittedAt) {
      selfEvalLabel = 'ثبت نهایی شده';
      selfEvalSub = `تخمین فعلی: ${formatNum(selfTotals.totalEst)} · ${P.formatJalaliDate(selfSubmittedAt)}`;
    } else if (selfUpdatedAt) {
      selfEvalLabel = 'پیش‌نویس ذخیره شده';
      selfEvalSub = `تخمین فعلی: ${formatNum(selfTotals.totalEst)} · آماده ثبت نهایی`;
    }

    const nextEv = getNextOrLatestPresentation();
    let nextEvVal = 'نوبتی ثبت نشده';
    let nextEvSub = 'از بخش تقویم، نوبت خود را بررسی یا رزرو کنید.';
    if (nextEv) {
      const phMeta = P.PHASE_META[nextEv.phase] || P.PHASE_META[1];
      const freeze = P.computeCodeFreeze(nextEv.startAt);
      nextEvVal = `${phMeta.shortLabel} · ${P.formatJalaliDate(nextEv.startAt)}`;
      nextEvSub = `ساعت ${P.formatTime(nextEv.startAt)} · فریز کد: ${freeze || '—'}`;
    }

    const kpiGrid = byId('overview-kpi-grid');
    if (kpiGrid) {
      kpiGrid.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-card-label">نمره نهایی پروژه</div>
          <div class="kpi-card-value" style="color:${published ? 'var(--accent)' : 'var(--ink-1)'}">
            ${published ? `${P.esc(formatNum(evalObj.finalScore))} <span class="text-sm font-medium" style="color:var(--ink-3)">از ۶</span>` : 'در انتظار اعلام'}
          </div>
          <div class="kpi-card-sub">
            ${published
              ? `اصلی ${P.esc(formatNum(evalObj.coreScore))} · تشویقی +${P.esc(formatNum(evalObj.bonusScore))}${evalObj.milestonePenalty > 0 ? ` · کسر -${P.esc(formatNum(evalObj.milestonePenalty))}` : ''}`
              : 'پس از تکمیل ارزیابی توسط استاد نمایش داده می‌شود'}
          </div>
        </div>

        <div class="kpi-card">
          <div class="kpi-card-label">فازهای تحویل‌شده</div>
          <div class="kpi-card-value">${P.esc(P.toFaDigits(deliveredCount))} از ۴</div>
          <div class="kpi-card-sub">
            ${missedCoreCount > 0
              ? `<span style="color:var(--danger)">${P.esc(P.toFaDigits(missedCoreCount))} فاز تحویل‌نشده (کسر ${P.esc(formatNum(getMilestonePenalty()))} نمره)</span>`
              : 'بدون کسر جریمه تأخیر فازها'}
          </div>
        </div>

        <div class="kpi-card">
          <div class="kpi-card-label">وضعیت خودارزیابی</div>
          <div class="kpi-card-value text-lg">${P.esc(selfEvalLabel)}</div>
          <div class="kpi-card-sub">${P.esc(selfEvalSub)}</div>
        </div>

        <div class="kpi-card">
          <div class="kpi-card-label">نزدیک‌ترین نوبت ارائه و فریز کد</div>
          <div class="kpi-card-value text-base">${P.esc(nextEvVal)}</div>
          <div class="kpi-card-sub" style="color:${nextEv ? 'var(--warm)' : 'var(--ink-3)'}">${P.esc(nextEvSub)}</div>
        </div>
      `;
    }

    const penalty = getMilestonePenalty();
    const penaltyBadge = byId('overview-penalty-badge');
    if (penaltyBadge) {
      penaltyBadge.textContent =
        penalty > 0 ? `کسر تحویل‌نشده: -${formatNum(penalty)} نمره` : 'کسر تأخیر: ۰ نمره';
      penaltyBadge.setAttribute('data-tone', penalty > 0 ? 'danger' : 'accent');
    }

    const phasesStrip = byId('overview-phases-strip');
    if (phasesStrip) {
      phasesStrip.innerHTML = [1, 2, 3, 4]
        .map((p) => {
          const d = deliveries[String(p)] || { status: 'pending', note: '', updatedAt: null };
          const statusMeta = P.DELIVERY_STATUS_META[d.status] || P.DELIVERY_STATUS_META.pending;
          const phaseMeta = P.PHASE_META[p];
          const hasPenalty = p <= 3 && d.status === 'missed';
          return `
            <div class="surface-well rounded-xl p-4 flex flex-col justify-between gap-2.5">
              <div class="space-y-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="phase-pill" data-phase="${P.esc(p)}">${P.esc(phaseMeta.shortLabel)}</span>
                  <span class="status-badge" data-tone="${P.esc(statusMeta.tone)}">${P.esc(statusMeta.label)}</span>
                </div>
                <div class="text-xs font-bold">${P.esc(phaseMeta.label)}</div>
                ${hasPenalty ? '<div class="text-[11px] font-semibold" style="color:var(--danger)">کسر ۰.۵ نمره به‌دلیل عدم تحویل</div>' : ''}
                ${d.note ? `<p class="text-xs m-0 leading-relaxed" style="color:var(--ink-2)">${P.esc(d.note)}</p>` : '<p class="text-[11px] m-0" style="color:var(--ink-3)">یادداشتی از استاد ثبت نشده است.</p>'}
              </div>
              ${d.updatedAt ? `<div class="text-[11px] pt-2 hairline-t" style="color:var(--ink-3)">به‌روزرسانی: ${P.esc(P.formatJalaliDateTime(d.updatedAt))}</div>` : ''}
            </div>
          `;
        })
        .join('');
    }

    // کارت خلاصه لینک‌های GitHub و سایت
    const linksCard = byId('overview-links-card');
    if (linksCard) {
      const gh = P.safeHref(user.project?.githubUrl || '');
      const live = P.safeHref(user.project?.liveSiteUrl || '');
      const hasBoth = Boolean(gh && live);

      linksCard.innerHTML = `
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h3 class="type-subheading text-sm m-0">وضعیت لینک‌های پروژه</h3>
            <span class="status-badge" data-tone="${hasBoth ? 'accent' : 'warn'}">
              ${hasBoth ? 'تکمیل‌شده' : 'نیازمند تکمیل'}
            </span>
          </div>
          <div class="text-xs font-medium" style="color:var(--ink-2)">
            عنوان پروژه: <strong>${P.esc(user.project?.title || 'ثبت نشده')}</strong>
          </div>
          ${!hasBoth ? `
            <div class="portal-alert text-xs" data-tone="warn">
              لطفاً لینک مخزن GitHub و وب‌سایت مستقرشده خود را در بخش مشخصات ثبت کنید.
            </div>
          ` : ''}
          <div class="space-y-2 text-xs">
            <div class="surface-well rounded-lg p-2.5 flex items-center justify-between gap-2">
              <span style="color:var(--ink-3)">GitHub:</span>
              ${gh
                ? `<a href="${P.esc(gh)}" target="_blank" rel="noopener noreferrer" class="font-mono text-[11px] truncate max-w-[180px] underline" style="color:var(--accent)" dir="ltr">${P.esc(gh)}</a>`
                : '<span style="color:var(--danger)">ثبت نشده</span>'}
            </div>
            <div class="surface-well rounded-lg p-2.5 flex items-center justify-between gap-2">
              <span style="color:var(--ink-3)">وب‌سایت:</span>
              ${live
                ? `<a href="${P.esc(live)}" target="_blank" rel="noopener noreferrer" class="font-mono text-[11px] truncate max-w-[180px] underline" style="color:var(--accent)" dir="ltr">${P.esc(live)}</a>`
                : '<span style="color:var(--danger)">ثبت نشده</span>'}
            </div>
          </div>
        </div>
        <button type="button" data-jump-view="profile" class="btn-quiet w-full text-xs">ویرایش مشخصات و لینک‌ها</button>
      `;
    }

    // کارت آخرین اطلاعیه‌ها
    const annCard = byId('overview-announcements-card');
    if (annCard) {
      const topAnns = state.announcements.slice(0, 3);
      annCard.innerHTML = `
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h3 class="type-subheading text-sm m-0">آخرین اطلاعیه‌های مهم</h3>
            <span class="status-badge" data-tone="${state.unreadAnnouncementsCount > 0 ? 'danger' : 'neutral'}">
              ${P.esc(P.toFaDigits(state.unreadAnnouncementsCount))} خوانده‌نشده
            </span>
          </div>
          ${topAnns.length === 0
            ? '<div class="empty-state text-xs py-6">اطلاعیه‌ای ثبت نشده است.</div>'
            : `<div class="space-y-2">
                ${topAnns.map((ann) => {
                  const pr = P.PRIORITY_META[ann.priority] || P.PRIORITY_META.normal;
                  return `
                    <div class="surface-well rounded-lg p-2.5 space-y-1 ${!ann.isRead ? 'border-[var(--accent)]' : ''}">
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-xs font-bold truncate">${P.esc(ann.title)}</span>
                        <span class="status-badge" data-tone="${P.esc(pr.tone)}">${P.esc(pr.label)}</span>
                      </div>
                      <div class="flex items-center justify-between text-[11px]" style="color:var(--ink-3)">
                        <span>${P.esc(P.formatJalaliDate(ann.createdAt))}</span>
                        <span>${ann.isRead ? 'خوانده‌شده' : 'جدید'}</span>
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>`}
        </div>
        <button type="button" data-jump-view="announcements" class="btn-quiet w-full text-xs">مشاهده همه اطلاعیه‌ها</button>
      `;
    }

    // کارت آخرین کامنت‌های استاد
    const cmtCard = byId('overview-comments-card');
    if (cmtCard) {
      const topComments = state.comments.slice(0, 3);
      cmtCard.innerHTML = `
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h3 class="type-subheading text-sm m-0">آخرین کامنت‌های استاد</h3>
            <span class="status-badge" data-tone="neutral">${P.esc(P.toFaDigits(state.comments.length))} بازخورد</span>
          </div>
          ${topComments.length === 0
            ? '<div class="empty-state text-xs py-6">هنوز کامنتی ثبت نشده است.</div>'
            : `<div class="space-y-2">
                ${topComments.map((c) => {
                  const ph = P.PHASE_META[c.phase] || P.PHASE_META[0];
                  return `
                    <div class="surface-well rounded-lg p-2.5 space-y-1">
                      <div class="flex items-center justify-between gap-2">
                        <span class="text-[11px] font-bold">${P.esc(c.authorName || 'مدرس')}</span>
                        <span class="phase-pill" data-phase="${P.esc(c.phase)}">${P.esc(ph.shortLabel)}</span>
                      </div>
                      <p class="text-xs m-0 line-clamp-2" style="color:var(--ink-2)">${P.esc(c.text)}</p>
                    </div>
                  `;
                }).join('')}
              </div>`}
        </div>
        <button type="button" data-jump-view="activity" class="btn-quiet w-full text-xs">مشاهده تاریخچه و کامنت‌ها</button>
      `;
    }
  }

  /* ========================================================================
     نمای ۲: مشخصات و لینک‌های پروژه (profile)
     ======================================================================== */
  function syncUrlTestLink(inputId, anchorId, errorId) {
    const input = byId(inputId);
    const anchor = byId(anchorId);
    const errEl = byId(errorId);
    if (!input || !anchor) return true;

    const raw = input.value.trim();
    if (!raw) {
      anchor.setAttribute('href', '#');
      anchor.classList.add('opacity-45', 'pointer-events-none');
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('is-hidden');
      }
      return true;
    }

    const safe = P.safeHref(raw);
    if (!safe) {
      anchor.setAttribute('href', '#');
      anchor.classList.add('opacity-45', 'pointer-events-none');
      if (errEl) {
        errEl.textContent = 'لینک باید با http:// یا https:// شروع شود و ساختار معتبر داشته باشد.';
        errEl.classList.remove('is-hidden');
      }
      return false;
    }

    anchor.setAttribute('href', safe);
    anchor.classList.remove('opacity-45', 'pointer-events-none');
    if (errEl) {
      errEl.textContent = '';
      errEl.classList.add('is-hidden');
    }
    return true;
  }

  function renderProfileForm() {
    const user = state.user;
    if (!user) return;

    if (byId('prof-student-id')) byId('prof-student-id').value = user.studentId || '';
    if (byId('prof-first-name')) byId('prof-first-name').value = user.firstName || '';
    if (byId('prof-last-name')) byId('prof-last-name').value = user.lastName || '';
    if (byId('prof-email')) byId('prof-email').value = user.email || '';
    if (byId('prof-phone')) byId('prof-phone').value = user.phone || '';

    const proj = user.project || {};
    if (byId('proj-title')) byId('proj-title').value = proj.title || '';
    if (byId('proj-domain')) byId('proj-domain').value = proj.domain || '';
    if (byId('proj-summary')) byId('proj-summary').value = proj.summary || '';
    if (byId('proj-github-url')) byId('proj-github-url').value = proj.githubUrl || '';
    if (byId('proj-live-url')) byId('proj-live-url').value = proj.liveSiteUrl || '';

    syncUrlTestLink('proj-github-url', 'proj-github-test', 'proj-github-error');
    syncUrlTestLink('proj-live-url', 'proj-live-test', 'proj-live-error');
  }

  function collectProfilePayload() {
    return {
      firstName: byId('prof-first-name')?.value.trim() || state.user.firstName,
      lastName: byId('prof-last-name')?.value.trim() || state.user.lastName,
      email: byId('prof-email')?.value.trim() || '',
      phone: P.toEnDigits(byId('prof-phone')?.value.trim() || ''),
      project: {
        title: byId('proj-title')?.value.trim() || '',
        domain: byId('proj-domain')?.value.trim() || '',
        summary: byId('proj-summary')?.value.trim() || '',
        githubUrl: byId('proj-github-url')?.value.trim() || '',
        liveSiteUrl: byId('proj-live-url')?.value.trim() || ''
      }
    };
  }

  async function saveProfileForms(btnEl, errorEl, successMsg) {
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.classList.add('is-hidden');
    }

    const payload = collectProfilePayload();
    if (!payload.firstName || !payload.lastName) {
      if (errorEl) {
        errorEl.textContent = 'نام و نام خانوادگی نمی‌توانند خالی باشند.';
        errorEl.classList.remove('is-hidden');
      }
      return;
    }

    const ghOk = syncUrlTestLink('proj-github-url', 'proj-github-test', 'proj-github-error');
    const liveOk = syncUrlTestLink('proj-live-url', 'proj-live-test', 'proj-live-error');
    if (!ghOk || !liveOk) {
      if (errorEl) {
        errorEl.textContent = 'لطفاً فرمت لینک‌های GitHub و وب‌سایت را اصلاح کنید.';
        errorEl.classList.remove('is-hidden');
      }
      return;
    }

    const origText = btnEl ? btnEl.textContent : '';
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = 'در حال ذخیره...';
    }

    try {
      const res = await P.api('/api/student/profile', {
        method: 'PUT',
        body: payload
      });
      state.user = res.user;
      P.toast(successMsg, 'success');
      await refreshDashboard({ preserveDraft: true });
    } catch (err) {
      if (errorEl) {
        errorEl.textContent = err.message || 'خطا در ذخیره‌سازی اطلاعات.';
        errorEl.classList.remove('is-hidden');
      }
      P.toast(err.message || 'خطا در ذخیره‌سازی', 'error');
    } finally {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = origText;
      }
    }
  }

  /* ========================================================================
     نمای ۳: خودارزیابی روبریک (self-eval)
     ======================================================================== */
  function renderSelfEvalScoreBar() {
    const barEl = byId('self-eval-score-bar');
    const metaEl = byId('self-eval-status-meta');
    const selfEval = state.user?.selfEvaluation || {};
    const totals = computeSelfEvalTotals();

    if (metaEl) {
      const badgeTone = selfEval.submittedAt ? 'accent' : selfEval.updatedAt ? 'warm' : 'neutral';
      const badgeLabel = selfEval.submittedAt
        ? `ثبت نهایی: ${P.formatJalaliDateTime(selfEval.submittedAt)}`
        : selfEval.updatedAt
          ? `آخرین پیش‌نویس: ${P.formatJalaliDateTime(selfEval.updatedAt)}`
          : 'ثبت نشده';
      metaEl.innerHTML = `<span class="status-badge" data-tone="${badgeTone}">${P.esc(badgeLabel)}</span>`;
    }

    if (!barEl) return;
    const pct = totals.coreMax > 0 ? Math.min(100, Math.round((totals.netCoreEst / totals.coreMax) * 100)) : 0;

    barEl.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div class="space-y-1">
          <div class="type-kicker">برآورد زنده نمره خودارزیابی</div>
          <div class="flex flex-wrap items-baseline gap-2">
            <span class="text-2xl font-black" style="color:var(--accent)">${P.esc(formatNum(totals.totalEst))}</span>
            <span class="text-xs" style="color:var(--ink-3)">از ${P.esc(formatNum(totals.coreMax))} قطعی (+ ${P.esc(formatNum(totals.bonusMax))} تشویقی)</span>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 text-xs">
          <span class="status-badge" data-tone="neutral">اصلی: ${P.esc(formatNum(totals.coreEst))}</span>
          <span class="status-badge" data-tone="${totals.penalty > 0 ? 'danger' : 'neutral'}">
            کسر فازهای ۱ تا ۳: ${totals.penalty > 0 ? `-${P.esc(formatNum(totals.penalty))}` : '۰'}
          </span>
          <span class="status-badge" data-tone="accent">تشویقی: +${P.esc(formatNum(totals.bonusEst))}</span>
          <span class="status-badge" data-tone="neutral">${P.esc(P.toFaDigits(totals.filledCount))} از ${P.esc(P.toFaDigits(totals.totalCriteria))} معیار تکمیل شده</span>
        </div>
      </div>

      <div class="portal-progress-track">
        <div class="portal-progress-fill" style="width:${pct}%"></div>
      </div>
    `;
  }

  function groupRubricItems() {
    const groups = [
      { key: '1', title: 'فاز اول — کشف مسئله و ایده', phase: 1, items: [] },
      { key: '2', title: 'فاز دوم — مدل کسب‌وکار و تجربه کاربری', phase: 2, items: [] },
      { key: '3', title: 'فاز سوم — معماری و توسعه MVP', phase: 3, items: [] },
      { key: '4', title: 'فاز چهارم — نهایی‌سازی و دفاع', phase: 4, items: [] },
      { key: 'bonus', title: 'بخش تشویقی — نوآوری و عمق فنی', phase: 4, isBonus: true, items: [] }
    ];

    const byKey = new Map(groups.map((g) => [g.key, g]));
    for (const item of state.rubric) {
      if (item.isBonus) {
        byKey.get('bonus').items.push(item);
      } else {
        const pKey = String(item.phase || 1);
        if (byKey.has(pKey)) byKey.get(pKey).items.push(item);
        else byKey.get('1').items.push(item);
      }
    }
    return groups.filter((g) => g.items.length > 0);
  }

  function renderSelfEvaluation() {
    renderSelfEvalScoreBar();
    const container = byId('self-eval-groups');
    if (!container) return;

    if (!state.rubric.length) {
      container.innerHTML = '<div class="empty-state text-xs">هنوز معیارهای روبریک توسط استاد تعریف نشده است.</div>';
      return;
    }

    const groups = groupRubricItems();
    container.innerHTML = groups
      .map((group) => `
        <div class="space-y-3">
          <div class="flex items-center gap-2">
            <span class="phase-pill" data-phase="${P.esc(group.phase)}">${group.isBonus ? 'تشویقی' : P.esc((P.PHASE_META[group.phase] || P.PHASE_META[1]).shortLabel)}</span>
            <h2 class="type-subheading text-base m-0">${P.esc(group.title)}</h2>
          </div>

          <div class="space-y-4">
            ${group.items.map((item) => {
              const entry = state.selfEvalDraft[item.id] || { score: 0, level: '', metPass: false, note: '' };
              const maxScore = Number(item.maxScore || 0);
              const passThreshold = Number(item.passThreshold || 0);
              const levels = item.levels || {};

              return `
                <article class="surface-sheet rounded-2xl p-5 space-y-4" data-criterion-card="${P.esc(item.id)}">
                  <div class="flex flex-col md:flex-row md:items-start justify-between gap-3 pb-3 hairline-b">
                    <div class="space-y-1">
                      <div class="flex flex-wrap items-center gap-2">
                        <h3 class="type-subheading text-sm md:text-base m-0">${P.esc(item.title)}</h3>
                        ${item.isBonus ? '<span class="status-badge" data-tone="warm">امتیاز تشویقی</span>' : ''}
                      </div>
                      <div class="type-caption">منبع ارزیابی: ${P.esc(item.source || '—')}</div>
                    </div>
                    <div class="flex flex-wrap items-center gap-2 shrink-0">
                      <span class="status-badge" data-tone="accent">سقف: ${P.esc(formatNum(maxScore))} نمره</span>
                      ${passThreshold > 0 ? `<span class="status-badge" data-tone="neutral">حد قبولی: ${P.esc(formatNum(passThreshold))}</span>` : ''}
                    </div>
                  </div>

                  <div class="portal-alert text-xs" data-tone="accent">
                    <strong>معیار قبولی بخش:</strong> ${P.esc(item.passCriteria || '—')}
                  </div>

                  <!-- سطوح ۴گانه کیفیت روبریک -->
                  <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
                    ${LEVEL_META.map((lvl) => {
                      const active = entry.level === lvl.key;
                      return `
                        <button
                          type="button"
                          data-self-level="${P.esc(lvl.key)}"
                          data-criterion-id="${P.esc(item.id)}"
                          class="text-right rounded-xl p-3 border transition flex flex-col gap-1.5 ${active ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--line)] bg-[var(--bg-subtle)] hover:border-[var(--line-strong)]'}"
                        >
                          <div class="flex items-center justify-between gap-2 w-full">
                            <span class="rubric-level-pill ${active ? 'is-active' : ''}" data-level="${P.esc(lvl.key)}" data-static="1">${P.esc(lvl.label)}</span>
                            ${active ? '<span class="text-[11px] font-bold" style="color:var(--accent)">انتخاب‌شده</span>' : ''}
                          </div>
                          <p class="text-[11px] m-0 leading-relaxed" style="color:var(--ink-2)">${P.esc(levels[lvl.key] || '—')}</p>
                        </button>
                      `;
                    }).join('')}
                  </div>

                  <!-- کنترل نمره، چک‌باکس قبولی و یادداشت شواهد -->
                  <div class="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2 items-start">
                    <div class="lg:col-span-5 surface-well rounded-xl p-3.5 space-y-3">
                      <div class="flex items-center justify-between gap-2">
                        <label for="score-num-${P.esc(item.id)}" class="text-xs font-semibold">نمره تخمینی شما (۰ تا ${P.esc(formatNum(maxScore))})</label>
                        <input
                          id="score-num-${P.esc(item.id)}"
                          type="number"
                          min="0"
                          max="${P.esc(maxScore)}"
                          step="0.05"
                          dir="ltr"
                          value="${P.esc(entry.score)}"
                          data-self-score-num="${P.esc(item.id)}"
                          class="field-input w-24 text-left font-mono py-1 px-2"
                        />
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="${P.esc(maxScore)}"
                        step="0.05"
                        value="${P.esc(entry.score)}"
                        data-self-score-range="${P.esc(item.id)}"
                      />
                      <label class="flex items-center gap-2 text-xs cursor-pointer select-none pt-1">
                        <input
                          type="checkbox"
                          data-self-metpass="${P.esc(item.id)}"
                          ${entry.metPass ? 'checked' : ''}
                          class="w-4 h-4 accent-[var(--accent)]"
                        />
                        <span>معیارهای قبولی این بخش را احراز کرده‌ام</span>
                      </label>
                    </div>

                    <div class="lg:col-span-7">
                      <label for="note-${P.esc(item.id)}" class="field-label">شواهد، توضیح یا ارجاع به بخش پیاده‌سازی‌شده</label>
                      <textarea
                        id="note-${P.esc(item.id)}"
                        rows="3"
                        data-self-note="${P.esc(item.id)}"
                        class="field-input"
                        placeholder="مثلاً: لینک صفحه بوم کسب‌وکار، نام فایل یا کامیت مرتبط..."
                      >${P.esc(entry.note)}</textarea>
                    </div>
                  </div>
                </article>
              `;
            }).join('')}
          </div>
        </div>
      `)
      .join('');
  }

  function bindSelfEvalEvents() {
    const container = byId('self-eval-groups');
    if (!container) return;

    container.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-self-level]');
      if (!btn) return;
      const cid = btn.getAttribute('data-criterion-id');
      const levelKey = btn.getAttribute('data-self-level');
      const item = state.rubric.find((r) => r.id === cid);
      if (!item) return;

      const lvlMeta = LEVEL_META.find((l) => l.key === levelKey);
      const max = Number(item.maxScore || 0);
      const threshold = Number(item.passThreshold || 0);
      let suggested = Number((max * (lvlMeta ? lvlMeta.ratio : 0.6)).toFixed(2));
      if (levelKey === 'acceptable' && threshold > 0 && threshold <= max) {
        suggested = Math.max(suggested, threshold);
      }

      const prev = state.selfEvalDraft[cid] || { score: 0, level: '', metPass: false, note: '' };
      state.selfEvalDraft[cid] = {
        ...prev,
        level: levelKey,
        score: suggested,
        metPass: levelKey === 'excellent' || levelKey === 'good' || levelKey === 'acceptable'
      };
      renderSelfEvaluation();
    });

    container.addEventListener('input', (e) => {
      const target = e.target;
      if (target.matches('[data-self-score-range]')) {
        const cid = target.getAttribute('data-self-score-range');
        const item = state.rubric.find((r) => r.id === cid);
        if (!item) return;
        const val = Math.min(Number(item.maxScore || 0), Math.max(0, Number(target.value) || 0));
        state.selfEvalDraft[cid] = {
          ...(state.selfEvalDraft[cid] || {}),
          score: Number(val.toFixed(2))
        };
        const numInput = container.querySelector(`[data-self-score-num="${CSS.escape(cid)}"]`);
        if (numInput) numInput.value = state.selfEvalDraft[cid].score;
        renderSelfEvalScoreBar();
      } else if (target.matches('[data-self-score-num]')) {
        const cid = target.getAttribute('data-self-score-num');
        const item = state.rubric.find((r) => r.id === cid);
        if (!item) return;
        const raw = Number(P.toEnDigits(target.value));
        const val = Number.isFinite(raw)
          ? Math.min(Number(item.maxScore || 0), Math.max(0, raw))
          : 0;
        state.selfEvalDraft[cid] = {
          ...(state.selfEvalDraft[cid] || {}),
          score: Number(val.toFixed(2))
        };
        const rangeInput = container.querySelector(`[data-self-score-range="${CSS.escape(cid)}"]`);
        if (rangeInput) rangeInput.value = state.selfEvalDraft[cid].score;
        renderSelfEvalScoreBar();
      } else if (target.matches('[data-self-note]')) {
        const cid = target.getAttribute('data-self-note');
        state.selfEvalDraft[cid] = {
          ...(state.selfEvalDraft[cid] || {}),
          note: target.value
        };
        renderSelfEvalScoreBar();
      }
    });

    container.addEventListener('change', (e) => {
      const target = e.target;
      if (target.matches('[data-self-metpass]')) {
        const cid = target.getAttribute('data-self-metpass');
        state.selfEvalDraft[cid] = {
          ...(state.selfEvalDraft[cid] || {}),
          metPass: Boolean(target.checked)
        };
        renderSelfEvalScoreBar();
      }
    });
  }

  async function saveSelfEvaluation(submit) {
    const draftBtn = byId('self-eval-draft-btn');
    const submitBtn = byId('self-eval-submit-btn');
    if (draftBtn) draftBtn.disabled = true;
    if (submitBtn) submitBtn.disabled = true;

    try {
      const res = await P.api('/api/student/self-evaluation', {
        method: 'PUT',
        body: {
          items: state.selfEvalDraft,
          submit: Boolean(submit)
        }
      });
      state.user = res.user;
      buildSelfEvalDraftFromUser();
      P.toast(
        submit ? 'خودارزیابی شما با موفقیت ثبت نهایی شد.' : 'پیش‌نویس خودارزیابی ذخیره شد.',
        'success'
      );
      await refreshDashboard({ preserveDraft: false });
    } catch (err) {
      P.toast(err.message || 'خطا در ثبت خودارزیابی', 'error');
    } finally {
      if (draftBtn) draftBtn.disabled = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  /* ========================================================================
     نمای ۴: نمره نهایی و کارنامه (grade)
     ======================================================================== */
  function renderGradeView() {
    const summaryEl = byId('grade-summary-container');
    const tableEl = byId('grade-table-container');
    if (!summaryEl || !tableEl) return;

    const evalObj = state.user?.evaluation || {};
    const published = Boolean(evalObj.published);
    const penalty = getMilestonePenalty();
    const selfItems = state.user?.selfEvaluation?.items || {};

    if (!published) {
      summaryEl.innerHTML = `
        <div class="portal-alert space-y-2" data-tone="warn">
          <div class="text-sm font-bold">نمره نهایی هنوز توسط استاد منتشر نشده است</div>
          <p class="m-0 text-xs leading-relaxed">
            پس از اتمام ارزیابی و انتشار نمره توسط استاد درس، کارنامه کامل و نمرات تفکیکی هر معیار در این بخش نمایش داده می‌شود.
          </p>
          ${penalty > 0 ? `<div class="text-xs font-semibold pt-1" style="color:var(--danger)">توجه: به‌دلیل عدم تحویل در فازهای ۱ تا ۳، کسر ${P.esc(formatNum(penalty))} نمره لحاظ خواهد شد.</div>` : ''}
        </div>
      `;
    } else {
      const hasOverride =
        evalObj.finalScoreOverride !== null &&
        evalObj.finalScoreOverride !== undefined;
      summaryEl.innerHTML = `
        <div class="surface-sheet rounded-2xl p-6 space-y-5">
          <div class="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 hairline-b">
            <div class="space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="status-badge" data-tone="accent">نتیجه نهایی منتشر شده</span>
                ${hasOverride ? '<span class="status-badge" data-tone="warm">تنظیم نهایی توسط استاد</span>' : ''}
              </div>
              <div class="text-xs pt-1" style="color:var(--ink-3)">
                ثبت توسط: ${P.esc(evalObj.gradedByName || 'استاد درس')}
                ${evalObj.gradedAt ? ` · ${P.esc(P.formatJalaliDateTime(evalObj.gradedAt))}` : ''}
              </div>
            </div>
            <div class="text-left md:text-left">
              <div class="type-kicker">نمره نهایی</div>
              <div class="type-numeral-xl text-4xl md:text-5xl" style="color:var(--accent)">${P.esc(formatNum(evalObj.finalScore))}</div>
            </div>
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div class="surface-well rounded-xl p-3">
              <div class="type-kicker">نمره معیارهای اصلی</div>
              <div class="text-lg font-bold mt-1">${P.esc(formatNum(evalObj.coreScore))}</div>
            </div>
            <div class="surface-well rounded-xl p-3">
              <div class="type-kicker">کسر فازهای ۱ تا ۳</div>
              <div class="text-lg font-bold mt-1" style="color:${evalObj.milestonePenalty > 0 ? 'var(--danger)' : 'var(--ink-1)'}">
                ${evalObj.milestonePenalty > 0 ? `-${P.esc(formatNum(evalObj.milestonePenalty))}` : '۰'}
              </div>
            </div>
            <div class="surface-well rounded-xl p-3">
              <div class="type-kicker">امتیاز تشویقی</div>
              <div class="text-lg font-bold mt-1" style="color:var(--accent)">+${P.esc(formatNum(evalObj.bonusScore))}</div>
            </div>
            <div class="surface-well rounded-xl p-3">
              <div class="type-kicker">جمع محاسبه‌شده</div>
              <div class="text-lg font-bold mt-1">${P.esc(formatNum(evalObj.computedFinalScore))}</div>
            </div>
          </div>

          ${evalObj.overallNote ? `
            <div class="portal-alert text-xs space-y-1" data-tone="accent">
              <div class="font-bold">جمع‌بندی و نظر استاد:</div>
              <p class="m-0 whitespace-pre-line leading-relaxed">${P.esc(evalObj.overallNote)}</p>
            </div>
          ` : ''}
        </div>
      `;
    }

    const criteriaScores = evalObj.criteriaScores || {};
    tableEl.innerHTML = `
      <div class="table-scroll-wrap">
        <table class="w-full text-right border-collapse text-xs">
          <thead>
            <tr class="hairline-b" style="background:var(--bg-subtle)">
              <th class="p-3.5 font-bold">معیار روبریک</th>
              <th class="p-3.5 font-bold">سقف نمره</th>
              <th class="p-3.5 font-bold">حد قبولی</th>
              <th class="p-3.5 font-bold">خودارزیابی دانشجو</th>
              <th class="p-3.5 font-bold">نمره استاد</th>
              <th class="p-3.5 font-bold">یادداشت استاد</th>
            </tr>
          </thead>
          <tbody class="divide-y" style="border-color:var(--line)">
            ${state.rubric.map((item) => {
              const ph = P.PHASE_META[item.phase] || P.PHASE_META[1];
              const selfEntry = selfItems[item.id];
              const selfScoreText =
                selfEntry && selfEntry.score !== undefined && selfEntry.score !== null && selfEntry.score !== ''
                  ? formatNum(selfEntry.score)
                  : '—';
              const instEntry = published ? criteriaScores[item.id] : null;
              const instScoreText =
                published && instEntry && instEntry.score !== undefined && instEntry.score !== null
                  ? formatNum(instEntry.score)
                  : published
                    ? '۰'
                    : 'در انتظار انتشار';

              return `
                <tr class="hover:bg-[var(--bg-hover)]">
                  <td class="p-3.5">
                    <div class="flex flex-wrap items-center gap-1.5 mb-1">
                      <span class="phase-pill" data-phase="${P.esc(item.phase)}">${item.isBonus ? 'تشویقی' : P.esc(ph.shortLabel)}</span>
                    </div>
                    <div class="font-bold">${P.esc(item.title)}</div>
                  </td>
                  <td class="p-3.5 font-mono font-bold">${P.esc(formatNum(item.maxScore))}</td>
                  <td class="p-3.5 font-mono">${item.passThreshold > 0 ? P.esc(formatNum(item.passThreshold)) : 'اختیاری'}</td>
                  <td class="p-3.5 font-mono">${P.esc(selfScoreText)}</td>
                  <td class="p-3.5 font-mono font-bold" style="color:${published ? 'var(--accent)' : 'var(--ink-3)'}">
                    ${P.esc(instScoreText)}
                  </td>
                  <td class="p-3.5 max-w-xs">
                    ${published && instEntry?.note ? `<span class="whitespace-pre-line">${P.esc(instEntry.note)}</span>` : '<span style="color:var(--ink-3)">—</span>'}
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  /* ========================================================================
     نمای ۵: تاریخچه فعالیت‌ها و کامنت‌ها (activity)
     ======================================================================== */
  function renderCommentsAndActivity() {
    const filterWrap = byId('comments-phase-filter');
    if (filterWrap) {
      filterWrap.querySelectorAll('[data-comment-phase]').forEach((btn) => {
        btn.classList.toggle(
          'is-active',
          btn.getAttribute('data-comment-phase') === String(state.commentPhaseFilter)
        );
      });
    }

    const commentsEl = byId('student-comments-list');
    if (commentsEl) {
      const filtered = state.comments.filter((c) => {
        if (state.commentPhaseFilter === 'all') return true;
        return String(c.phase ?? 0) === String(state.commentPhaseFilter);
      });

      if (filtered.length === 0) {
        commentsEl.innerHTML =
          '<div class="empty-state text-xs">کامنتی مطابق فیلتر انتخاب‌شده ثبت نشده است.</div>';
      } else {
        commentsEl.innerHTML = filtered
          .map((c) => {
            const ph = P.PHASE_META[c.phase] || P.PHASE_META[0];
            return `
              <article class="surface-well rounded-xl p-4 space-y-2">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="text-xs font-bold">${P.esc(c.authorName || 'استاد درس')}</span>
                    ${c.authorRoleTitle ? `<span class="status-badge" data-tone="neutral">${P.esc(c.authorRoleTitle)}</span>` : ''}
                    <span class="phase-pill" data-phase="${P.esc(c.phase ?? 0)}">${P.esc(ph.shortLabel)}</span>
                  </div>
                  <span class="text-[11px]" style="color:var(--ink-3)">${P.esc(P.formatJalaliDateTime(c.createdAt))}</span>
                </div>
                <p class="text-xs md:text-sm m-0 whitespace-pre-line leading-relaxed" style="color:var(--ink-1)">${P.esc(c.text)}</p>
              </article>
            `;
          })
          .join('');
      }
    }

    const timelineEl = byId('student-activity-timeline');
    if (timelineEl) {
      if (!state.activities.length) {
        timelineEl.innerHTML =
          '<div class="empty-state text-xs">هنوز فعالیتی برای حساب کاربری شما ثبت نشده است.</div>';
      } else {
        timelineEl.innerHTML = `
          <div class="timeline-list">
            ${state.activities.map((act) => {
              const ph = P.PHASE_META[act.phase] || P.PHASE_META[0];
              return `
                <div class="timeline-item space-y-1.5">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <div class="flex flex-wrap items-center gap-2">
                      ${Number(act.phase) > 0 ? `<span class="phase-pill" data-phase="${P.esc(act.phase)}">${P.esc(ph.shortLabel)}</span>` : ''}
                      <span class="text-xs font-bold">${P.esc(act.summary)}</span>
                    </div>
                    <span class="text-[11px]" style="color:var(--ink-3)">${P.esc(P.formatJalaliDateTime(act.createdAt))}</span>
                  </div>
                  ${act.actorName ? `<div class="text-[11px]" style="color:var(--ink-3)">انجام‌دهنده: ${P.esc(act.actorName)}</div>` : ''}
                </div>
              `;
            }).join('')}
          </div>
        `;
      }
    }
  }

  /* ========================================================================
     نمای ۶: تقویم و زمان ارائه‌ها (calendar)
     ======================================================================== */
  async function bookSlot(eventId, closeModalFn) {
    try {
      await P.api(`/api/student/calendar/book/${encodeURIComponent(eventId)}`, {
        method: 'POST'
      });
      if (typeof closeModalFn === 'function') closeModalFn();
      P.toast('نوبت ارائه با موفقیت برای شما رزرو شد.', 'success');
      await loadDashboard({ silent: true });
    } catch (err) {
      P.toast(err.message || 'خطا در رزرو نوبت ارائه', 'danger');
    }
  }

  async function cancelBooking(eventId) {
    try {
      await P.api(`/api/student/calendar/cancel/${encodeURIComponent(eventId)}`, {
        method: 'POST'
      });
      P.toast('رزرو نوبت لغو شد و این زمان مجدداً آزاد گردید.', 'success');
      await loadDashboard({ silent: true });
    } catch (err) {
      P.toast(err.message || 'خطا در لغو رزرو', 'danger');
    }
  }

  function renderCalendarView() {
    const bookingBtn = byId('booking-url-btn');
    const toggleGcalBtn = byId('toggle-student-gcal-btn');
    const gcalBox = byId('student-gcal-booking-box');
    const gcalIframe = byId('student-gcal-iframe');
    const safeBooking = P.safeHref(state.calendarConfig?.appointmentBookingUrl || '');

    if (bookingBtn) {
      if (safeBooking) {
        bookingBtn.setAttribute('href', safeBooking);
        bookingBtn.classList.remove('is-hidden');
      } else {
        bookingBtn.classList.add('is-hidden');
      }
    }
    if (toggleGcalBtn) {
      toggleGcalBtn.classList.toggle('is-hidden', !safeBooking);
      if (safeBooking && gcalIframe && !gcalIframe.getAttribute('src')) {
        gcalIframe.setAttribute('src', safeBooking);
      }
      // به صورت پیش‌فرض اگر دانشجو هنوز نوبتی ندارد، باکس رزرو گوگل باز باشد
      if (safeBooking && gcalBox && !state.myEvents.length && !gcalBox.dataset.userToggled) {
        gcalBox.classList.remove('is-hidden');
      }
    }

    const myListEl = byId('my-presentations-list');
    if (myListEl) {
      if (!state.myEvents.length) {
        myListEl.innerHTML = `
          <div class="empty-state text-xs md:col-span-2 space-y-2">
            <div class="font-bold">هنوز نوبت ارائه‌ای برای شما ثبت یا رزرو نشده است.</div>
            <div>از بخش «تایم‌های خالی قابل رزرو» در پایین، نوبت دلخواه خود را انتخاب و رزرو کنید.</div>
          </div>
        `;
      } else {
        myListEl.innerHTML = state.myEvents
          .map((ev) => {
            const ph = P.PHASE_META[ev.phase] || P.PHASE_META[1];
            const modeInfo = P.MODE_META[ev.mode] || P.MODE_META.online_meet;
            const freeze = P.computeCodeFreeze(ev.startAt);
            const meetHref = P.safeHref(ev.meetingUrl || '');
            const startMs = Date.parse(ev.startAt || '');
            const canCancel = Number.isFinite(startMs) && Date.now() < startMs - 4 * 3600 * 1000;

            return `
              <article class="surface-sheet rounded-2xl p-5 space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="phase-pill" data-phase="${P.esc(ev.phase || 1)}">${P.esc(ph.shortLabel)}</span>
                    <span class="status-badge" data-tone="${P.esc(modeInfo.tone)}">${P.esc(modeInfo.label)}</span>
                  </div>
                  <span class="text-xs font-bold">${P.esc(P.formatJalaliDate(ev.startAt))}</span>
                </div>

                <h3 class="type-subheading text-sm md:text-base m-0">${P.esc(ev.title || 'جلسه ارائه پروژه')}</h3>

                <div class="surface-well rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div>
                    <span class="type-kicker block">بازه زمانی ارائه</span>
                    <span class="font-bold">${P.esc(P.formatTime(ev.startAt))}${ev.endAt ? ` تا ${P.esc(P.formatTime(ev.endAt))}` : ''}</span>
                  </div>
                  ${ev.location ? `
                    <div>
                      <span class="type-kicker block">محل / بستر</span>
                      <span class="font-medium">${P.esc(ev.location)}</span>
                    </div>
                  ` : ''}
                </div>

                <div class="portal-alert text-xs" data-tone="warn">
                  <span class="font-bold">مهلت فریز کد (۴ ساعت پیش از ارائه): </span>
                  <span>${P.esc(freeze || '—')}</span>
                </div>

                <div class="flex flex-wrap items-center gap-2">
                  ${meetHref ? `
                    <a href="${P.esc(meetHref)}" target="_blank" rel="noopener noreferrer" class="btn-ghost-accent flex-1 justify-center no-underline text-xs">
                      ورود به لینک جلسه آنلاین ↗
                    </a>
                  ` : ''}
                  ${canCancel ? `
                    <button type="button" data-cancel-booking="${P.esc(ev.id)}" class="btn-danger-soft text-xs">
                      لغو رزرو
                    </button>
                  ` : ''}
                </div>

                ${ev.note ? `<p class="text-xs m-0" style="color:var(--ink-2)">${P.esc(ev.note)}</p>` : ''}
              </article>
            `;
          })
          .join('');

        myListEl.querySelectorAll('[data-cancel-booking]').forEach((btn) => {
          btn.addEventListener('click', () => {
            cancelBooking(btn.getAttribute('data-cancel-booking'));
          });
        });
      }
    }

    // بخش تایم‌های خالی قابل رزرو
    const filterWrap = byId('available-slots-phase-filter');
    const slotsWrap = byId('available-slots-list');
    if (filterWrap) {
      const chips = [
        { key: 'all', label: 'همه فازها' },
        { key: '1', label: 'فاز ۱' },
        { key: '2', label: 'فاز ۲' },
        { key: '3', label: 'فاز ۳' },
        { key: '4', label: 'فاز ۴' }
      ];
      filterWrap.innerHTML = chips
        .map(
          (c) => `
          <button type="button" data-slot-phase="${P.esc(c.key)}" class="sim-mode-btn ${state.slotPhaseFilter === c.key ? 'is-active' : ''}">
            ${P.esc(c.label)}
          </button>
        `
        )
        .join('');
      filterWrap.querySelectorAll('[data-slot-phase]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.slotPhaseFilter = btn.getAttribute('data-slot-phase') || 'all';
          renderCalendarView();
        });
      });
    }

    if (slotsWrap) {
      const openSlots = (state.availableSlots || []).filter((s) => {
        if (state.slotPhaseFilter !== 'all' && String(s.phase) !== String(state.slotPhaseFilter)) {
          return false;
        }
        const ms = Date.parse(s.startAt || '');
        return !Number.isFinite(ms) || ms > Date.now() - 3600 * 1000;
      });

      if (!openSlots.length) {
        const slotsSection = byId('available-slots-section');
        if (slotsSection && safeBooking) {
          slotsSection.classList.add('is-hidden');
        } else {
          slotsSection?.classList.remove('is-hidden');
          slotsWrap.innerHTML = `
            <div class="empty-state text-xs md:col-span-2 lg:col-span-3">
              در حال حاضر تایم خالی جدیدی برای این فیلتر تعریف نشده است.
            </div>
          `;
        }
      } else {
        byId('available-slots-section')?.classList.remove('is-hidden');
        slotsWrap.innerHTML = openSlots
          .map((slot) => {
            const ph = P.PHASE_META[slot.phase] || P.PHASE_META[1];
            const modeInfo = P.MODE_META[slot.mode] || P.MODE_META.online_meet;
            const hasBookedPhase = state.myEvents.some((e) => Number(e.phase) === Number(slot.phase));
            return `
              <div class="surface-sheet rounded-xl p-4 space-y-3 flex flex-col justify-between">
                <div class="space-y-2">
                  <div class="flex flex-wrap items-center justify-between gap-1.5">
                    <span class="phase-pill" data-phase="${P.esc(slot.phase || 1)}">${P.esc(ph.shortLabel)}</span>
                    <span class="status-badge" data-tone="${P.esc(modeInfo.tone)}">${P.esc(modeInfo.label)}</span>
                  </div>
                  <div class="text-sm font-bold">${P.esc(P.formatJalaliDate(slot.startAt))}</div>
                  <div class="text-xs font-medium" style="color:var(--ink-2)">
                    ساعت ${P.esc(P.formatTime(slot.startAt))}${slot.endAt ? ` تا ${P.esc(P.formatTime(slot.endAt))}` : ''}
                  </div>
                  ${slot.location ? `<div class="text-[11px]" style="color:var(--ink-3)">${P.esc(slot.location)}</div>` : ''}
                </div>
                <button type="button" data-book-slot="${P.esc(slot.id)}" class="btn-solid w-full text-xs" ${hasBookedPhase ? 'disabled title="برای این فاز قبلاً نوبت رزرو کرده‌اید"' : ''}>
                  ${hasBookedPhase ? 'نوبت این فاز رزرو شده' : 'رزرو این نوبت'}
                </button>
              </div>
            `;
          })
          .join('');

        slotsWrap.querySelectorAll('[data-book-slot]').forEach((btn) => {
          btn.addEventListener('click', () => {
            bookSlot(btn.getAttribute('data-book-slot'));
          });
        });
      }
    }

    const calWrap = byId('student-calendar-widget');
    if (calWrap) {
      if (!state.calendarWidget) {
        state.calendarWidget = P.renderCalendarWidget(calWrap, {
          events: state.allEvents,
          initialPhase: 'all',
          showStudentName: false,
          currentUserId: state.user?.id || null,
          onBookSlot: (ev, close) => bookSlot(ev.id, close)
        });
      } else {
        state.calendarWidget.setEvents(state.allEvents);
      }
    }
  }

  /* ========================================================================
     نمای ۷: اطلاعیه‌های مهم (announcements)
     ======================================================================== */
  async function markAnnouncementRead(annId, { silent = false } = {}) {
    try {
      await P.api(`/api/announcements/${encodeURIComponent(annId)}/read`, {
        method: 'POST'
      });
      const target = state.announcements.find((a) => a.id === annId);
      if (target) target.isRead = true;
      state.unreadAnnouncementsCount = state.announcements.filter((a) => !a.isRead).length;
      syncHeaderAndSidebar();
      renderOverview();
      renderAnnouncementsView();
      if (!silent) P.toast('اطلاعیه به‌عنوان خوانده‌شده علامت‌گذاری شد.', 'success');
    } catch (err) {
      if (!silent) P.toast(err.message || 'خطا در ثبت وضعیت مطالعه', 'error');
    }
  }

  async function markAllAnnouncementsRead() {
    const unread = state.announcements.filter((a) => !a.isRead);
    if (!unread.length) return;
    const btn = byId('mark-all-read-btn');
    if (btn) btn.disabled = true;
    try {
      await Promise.all(
        unread.map((a) =>
          P.api(`/api/announcements/${encodeURIComponent(a.id)}/read`, { method: 'POST' })
        )
      );
      state.announcements.forEach((a) => {
        a.isRead = true;
      });
      state.unreadAnnouncementsCount = 0;
      syncHeaderAndSidebar();
      renderOverview();
      renderAnnouncementsView();
      P.toast('تمام اطلاعیه‌ها خوانده شدند.', 'success');
    } catch (err) {
      P.toast(err.message || 'خطا در به‌روزرسانی اطلاعیه‌ها', 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function renderAnnouncementsView() {
    const filterWrap = byId('announcements-phase-filter');
    if (filterWrap) {
      filterWrap.querySelectorAll('[data-ann-phase]').forEach((btn) => {
        btn.classList.toggle(
          'is-active',
          btn.getAttribute('data-ann-phase') === String(state.announcementPhaseFilter)
        );
      });
    }

    const unreadPill = byId('announcements-unread-pill');
    const unreadCount = Number(state.unreadAnnouncementsCount || 0);
    if (unreadPill) {
      unreadPill.textContent = `${P.toFaDigits(unreadCount)} خوانده‌نشده`;
      unreadPill.setAttribute('data-tone', unreadCount > 0 ? 'danger' : 'accent');
    }

    const markAllBtn = byId('mark-all-read-btn');
    if (markAllBtn) {
      markAllBtn.classList.toggle('is-hidden', unreadCount <= 0);
    }

    const listEl = byId('student-announcements-list');
    if (!listEl) return;

    const filtered = state.announcements.filter((a) => {
      if (state.announcementPhaseFilter === 'all') return true;
      return String(a.phase ?? 0) === String(state.announcementPhaseFilter);
    });

    if (!filtered.length) {
      listEl.innerHTML =
        '<div class="empty-state text-xs">اطلاعیه‌ای مطابق فیلتر انتخاب‌شده وجود ندارد.</div>';
      return;
    }

    listEl.innerHTML = filtered
      .map((ann) => {
        const ph = P.PHASE_META[ann.phase] || P.PHASE_META[0];
        const pr = P.PRIORITY_META[ann.priority] || P.PRIORITY_META.normal;
        const isUnread = !ann.isRead;
        return `
          <article class="surface-sheet rounded-2xl p-5 space-y-3 ${isUnread ? 'border-[var(--accent)]' : ''}">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="space-y-1.5">
                <div class="flex flex-wrap items-center gap-1.5">
                  ${ann.pinned ? '<span class="status-badge" data-tone="accent">سنجاق‌شده</span>' : ''}
                  <span class="status-badge" data-tone="${P.esc(pr.tone)}">${P.esc(pr.label)}</span>
                  <span class="phase-pill" data-phase="${P.esc(ann.phase ?? 0)}">${P.esc(ph.shortLabel)}</span>
                  ${isUnread ? '<span class="status-badge" data-tone="danger">خوانده‌نشده</span>' : '<span class="status-badge" data-tone="neutral">خوانده‌شده</span>'}
                </div>
                <h3 class="type-subheading text-base m-0">${P.esc(ann.title)}</h3>
              </div>

              ${isUnread
                ? `<button type="button" data-mark-read="${P.esc(ann.id)}" class="btn-ghost-accent text-xs shrink-0">تأیید مطالعه ✓</button>`
                : ''}
            </div>

            <p class="type-body text-xs md:text-sm m-0 whitespace-pre-line">${P.esc(ann.content)}</p>

            <div class="flex flex-wrap items-center justify-between gap-2 pt-2 hairline-t text-[11px]" style="color:var(--ink-3)">
              <span>منتشرکننده: ${P.esc(ann.authorName || 'استاد درس')} · ${P.esc(P.formatJalaliDateTime(ann.createdAt))}</span>
              ${ann.dueDate ? `<span class="font-semibold" style="color:var(--warm)">مهلت: ${P.esc(P.formatJalaliDateTime(ann.dueDate))}</span>` : ''}
            </div>
          </article>
        `;
      })
      .join('');
  }

  /* ========================================================================
     بارگذاری و رندر یکپارچه داده‌ها
     ======================================================================== */
  function renderAll({ preserveDraft = false } = {}) {
    if (!preserveDraft) {
      buildSelfEvalDraftFromUser();
    }
    syncHeaderAndSidebar();
    renderOverview();
    renderProfileForm();
    renderSelfEvaluation();
    renderGradeView();
    renderCommentsAndActivity();
    renderCalendarView();
    renderAnnouncementsView();
  }

  async function refreshDashboard({ preserveDraft = false } = {}) {
    const data = await P.api('/api/student/dashboard');
    state.user = data.user;
    state.storageInfo = data.storageInfo || state.storageInfo;
    state.rubric = Array.isArray(data.rubric) ? data.rubric : [];
    state.announcements = Array.isArray(data.announcements) ? data.announcements : [];
    state.unreadAnnouncementsCount = Number(data.unreadAnnouncementsCount || 0);
    state.comments = Array.isArray(data.comments) ? data.comments : [];
    state.activities = Array.isArray(data.activities) ? data.activities : [];
    state.myEvents = Array.isArray(data.myEvents) ? data.myEvents : [];
    state.allEvents = Array.isArray(data.allEvents) ? data.allEvents : [];
    state.availableSlots = Array.isArray(data.availableSlots)
      ? data.availableSlots
      : state.allEvents.filter((e) => e.isAvailable);
    state.calendarConfig = data.calendarConfig || { appointmentBookingUrl: '', lastSyncAt: null };
    state.courseInfo = data.courseInfo || state.courseInfo;

    renderAll({ preserveDraft });
  }

  /* ========================================================================
     اتصال رویدادهای فرم‌ها و دکمه‌ها
     ======================================================================== */
  function bindEvents() {
    byId('open-mobile-sidebar')?.addEventListener('click', () => setMobileSidebarOpen(true));
    byId('close-mobile-sidebar')?.addEventListener('click', () => setMobileSidebarOpen(false));
    byId('sidebar-backdrop')?.addEventListener('click', () => setMobileSidebarOpen(false));

    byId('toggle-student-gcal-btn')?.addEventListener('click', () => {
      const box = byId('student-gcal-booking-box');
      if (!box) return;
      box.dataset.userToggled = '1';
      box.classList.toggle('is-hidden');
    });

    byId('close-student-gcal-btn')?.addEventListener('click', () => {
      const box = byId('student-gcal-booking-box');
      if (!box) return;
      box.dataset.userToggled = '1';
      box.classList.add('is-hidden');
    });

    byId('logout-btn')?.addEventListener('click', () => P.logout());
    byId('mobile-logout-btn')?.addEventListener('click', () => P.logout());

    byId('student-nav-list')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-view]');
      if (!btn) return;
      switchView(btn.getAttribute('data-view'));
    });

    document.addEventListener('click', (e) => {
      const jumpBtn = e.target.closest('[data-jump-view]');
      if (jumpBtn) {
        switchView(jumpBtn.getAttribute('data-jump-view'));
      }
    });

    byId('refresh-dashboard-btn')?.addEventListener('click', async () => {
      const btn = byId('refresh-dashboard-btn');
      if (btn) btn.disabled = true;
      try {
        await refreshDashboard({ preserveDraft: true });
        P.toast('اطلاعات پنل به‌روزرسانی شد.', 'success');
      } catch (err) {
        P.toast(err.message || 'خطا در دریافت اطلاعات', 'error');
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    byId('retry-load-btn')?.addEventListener('click', () => bootstrap());

    // مشخصات و لینک‌های پروژه
    byId('proj-github-url')?.addEventListener('input', () => {
      syncUrlTestLink('proj-github-url', 'proj-github-test', 'proj-github-error');
    });
    byId('proj-live-url')?.addEventListener('input', () => {
      syncUrlTestLink('proj-live-url', 'proj-live-test', 'proj-live-error');
    });

    byId('student-personal-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      saveProfileForms(
        byId('save-personal-btn'),
        byId('personal-form-error'),
        'مشخصات فردی شما با موفقیت ذخیره شد.'
      );
    });

    byId('student-project-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      saveProfileForms(
        byId('save-project-btn'),
        byId('project-form-error'),
        'اطلاعات و لینک‌های پروژه با موفقیت ذخیره شد.'
      );
    });

    byId('student-password-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = byId('password-form-error');
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('is-hidden');
      }

      const currentPassword = byId('pwd-current')?.value || '';
      const newPassword = byId('pwd-new')?.value || '';
      const confirmPassword = byId('pwd-confirm')?.value || '';

      if (!currentPassword || !newPassword || !confirmPassword) {
        if (errEl) {
          errEl.textContent = 'لطفاً هر سه فیلد کلمه عبور را تکمیل کنید.';
          errEl.classList.remove('is-hidden');
        }
        return;
      }
      if (newPassword.length < 6) {
        if (errEl) {
          errEl.textContent = 'کلمه عبور جدید باید حداقل ۶ کاراکتر باشد.';
          errEl.classList.remove('is-hidden');
        }
        return;
      }
      if (newPassword !== confirmPassword) {
        if (errEl) {
          errEl.textContent = 'کلمه عبور جدید و تکرار آن یکسان نیستند.';
          errEl.classList.remove('is-hidden');
        }
        return;
      }

      const btn = byId('save-password-btn');
      if (btn) btn.disabled = true;
      try {
        await P.api('/api/auth/change-password', {
          method: 'POST',
          body: { currentPassword, newPassword }
        });
        byId('student-password-form')?.reset();
        P.toast('کلمه عبور شما با موفقیت تغییر یافت.', 'success');
        await refreshDashboard({ preserveDraft: true });
      } catch (err) {
        if (errEl) {
          errEl.textContent = err.message || 'خطا در تغییر کلمه عبور.';
          errEl.classList.remove('is-hidden');
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    // خودارزیابی روبریک
    bindSelfEvalEvents();
    byId('self-eval-draft-btn')?.addEventListener('click', () => saveSelfEvaluation(false));
    byId('self-eval-submit-btn')?.addEventListener('click', () => saveSelfEvaluation(true));

    // فیلتر کامنت‌ها
    byId('comments-phase-filter')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-comment-phase]');
      if (!btn) return;
      state.commentPhaseFilter = btn.getAttribute('data-comment-phase') || 'all';
      renderCommentsAndActivity();
    });

    // فیلتر و خواندن اطلاعیه‌ها
    byId('announcements-phase-filter')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ann-phase]');
      if (!btn) return;
      state.announcementPhaseFilter = btn.getAttribute('data-ann-phase') || 'all';
      renderAnnouncementsView();
    });

    byId('student-announcements-list')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mark-read]');
      if (!btn) return;
      const annId = btn.getAttribute('data-mark-read');
      if (annId) {
        btn.disabled = true;
        markAnnouncementRead(annId);
      }
    });

    byId('mark-all-read-btn')?.addEventListener('click', () => markAllAnnouncementsRead());

    window.addEventListener('hashchange', () => {
      const hashView = window.location.hash.replace(/^#/, '');
      if (VALID_VIEWS.includes(hashView) && hashView !== state.activeView) {
        switchView(hashView, { updateHash: false });
      }
    });
  }

  async function bootstrap() {
    P.initThemeAndAudio();

    const loadingEl = byId('student-loading-state');
    const errorEl = byId('student-error-state');
    const errorMsgEl = byId('student-error-message');
    const viewsRoot = byId('student-views-root');

    loadingEl?.classList.remove('is-hidden');
    errorEl?.classList.add('is-hidden');
    viewsRoot?.classList.add('is-hidden');

    try {
      const auth = await P.requireAuth('student');
      state.user = auth.user;
      state.storageInfo = auth.storageInfo;

      await refreshDashboard({ preserveDraft: false });

      loadingEl?.classList.add('is-hidden');
      viewsRoot?.classList.remove('is-hidden');

      const initialHash = window.location.hash.replace(/^#/, '');
      switchView(VALID_VIEWS.includes(initialHash) ? initialHash : 'overview', {
        updateHash: false
      });
    } catch (err) {
      loadingEl?.classList.add('is-hidden');
      if (errorEl) {
        errorEl.classList.remove('is-hidden');
        if (errorMsgEl) errorMsgEl.textContent = err.message || 'خطا در بارگذاری پنل دانشجو.';
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    bootstrap();
  });
})();
