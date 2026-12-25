/**
 * منطق صفحه ورود یکپارچه و تغییر اجباری کلمه عبور در اولین ورود
 */
document.addEventListener('DOMContentLoaded', async () => {
  const pc = window.PortalCommon;
  pc.initThemeAndAudio();

  const loginForm = document.getElementById('login-form');
  const usernameInput = document.getElementById('login-username');
  const passwordInput = document.getElementById('login-password');
  const togglePassBtn = document.getElementById('toggle-login-password');
  const loginErrorEl = document.getElementById('login-error');
  const loginSubmitBtn = document.getElementById('login-submit-btn');

  const forceView = document.getElementById('force-password-view');
  const fpUserLabel = document.getElementById('fp-user-label');
  const cpCurrentInput = document.getElementById('cp-current');
  const cpNewInput = document.getElementById('cp-new');
  const cpConfirmInput = document.getElementById('cp-confirm');
  const cpErrorEl = document.getElementById('cp-error');
  const cpSubmitBtn = document.getElementById('cp-submit-btn');
  const cpLogoutBtn = document.getElementById('cp-logout-btn');

  const pageTitleEl = document.getElementById('auth-page-title');
  const pageSubtitleEl = document.getElementById('auth-page-subtitle');

  let activeUser = null;

  function panelUrlForRole(role) {
    return role === 'instructor' ? 'instructor.html' : 'student.html';
  }

  function showBoxError(el, msg) {
    if (!el) return;
    if (!msg) {
      el.textContent = '';
      el.classList.add('is-hidden');
      return;
    }
    el.textContent = msg;
    el.classList.remove('is-hidden');
  }

  function switchToForcePassword(user, prefillCurrent = '') {
    activeUser = user || activeUser;
    loginForm?.classList.add('is-hidden');
    forceView?.classList.remove('is-hidden');
    if (pageTitleEl) pageTitleEl.textContent = 'تنظیم کلمه عبور جدید';
    if (pageSubtitleEl) pageSubtitleEl.textContent = 'تغییر رمز اولیه پیش از ورود به پنل کاربری';

    if (fpUserLabel && activeUser) {
      const fullName = [activeUser.firstName, activeUser.lastName].filter(Boolean).join(' ') || activeUser.username || '';
      const idText = activeUser.studentId || activeUser.username || '';
      fpUserLabel.textContent = idText ? `${fullName} (${pc.toFaDigits(idText)})` : fullName;
    }
    if (cpCurrentInput && prefillCurrent) {
      cpCurrentInput.value = prefillCurrent;
      cpNewInput?.focus();
    } else {
      cpCurrentInput?.focus();
    }
  }

  togglePassBtn?.addEventListener('click', () => {
    if (!passwordInput) return;
    const isPassword = passwordInput.type === 'password';
    passwordInput.type = isPassword ? 'text' : 'password';
    togglePassBtn.textContent = isPassword ? 'پنهان' : 'نمایش';
  });

  // بارگذاری اطلاعات هویتی درس و ترم جاری برای نمایش در صفحه ورود
  try {
    const ciRes = await pc.api('/api/course-info', { skipAuthRedirect: true });
    const ci = ciRes?.courseInfo;
    if (ci) {
      const mastheadEl = document.getElementById('login-masthead-course');
      const univEl = document.getElementById('login-course-university');
      const termEl = document.getElementById('login-course-term');
      if (ci.courseTitle) {
        if (mastheadEl) {
          mastheadEl.textContent = ci.termTitle
            ? `پرتال درس ${ci.courseTitle} — ${ci.termTitle}`
            : `پرتال درس ${ci.courseTitle}`;
        }
        document.title = `ورود به پرتال | درس ${ci.courseTitle}${ci.termTitle ? ` (${ci.termTitle})` : ''}`;
      }
      if (univEl && ci.university) {
        univEl.textContent = ci.university;
      }
      if (termEl && ci.termTitle) {
        termEl.textContent = ci.termTitle;
        termEl.classList.remove('is-hidden');
      }
    }
  } catch {
    // نمایش مقدار پیش‌فرض در صورت خطای موقت
  }

  // بررسی نشست فعال در زمان بارگذاری صفحه
  try {
    const me = await pc.api('/api/auth/me', { skipAuthRedirect: true });
    if (me && me.user) {
      if (me.user.mustChangePassword) {
        switchToForcePassword(me.user);
      } else {
        window.location.href = panelUrlForRole(me.user.role);
        return;
      }
    }
  } catch {
    // کاربر وارد نشده است؛ نمایش فرم ورود
  }

  loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showBoxError(loginErrorEl, '');

    const rawUsername = (usernameInput?.value || '').trim();
    const username = pc.toEnDigits(rawUsername);
    const password = passwordInput?.value || '';

    if (!username || !password) {
      showBoxError(loginErrorEl, 'لطفاً نام کاربری و کلمه عبور را وارد کنید.');
      return;
    }

    if (loginSubmitBtn) {
      loginSubmitBtn.disabled = true;
      loginSubmitBtn.textContent = 'در حال بررسی...';
    }

    try {
      const res = await pc.api('/api/auth/login', {
        method: 'POST',
        skipAuthRedirect: true,
        body: { username, password }
      });

      const user = res.user;
      const mustChange = Boolean(res.mustChangePassword ?? user?.mustChangePassword);

      if (mustChange) {
        pc.toast('لطفاً کلمه عبور جدید خود را تنظیم کنید.', 'warn');
        switchToForcePassword(user, password);
      } else {
        pc.toast('ورود با موفقیت انجام شد.', 'success');
        window.location.href = panelUrlForRole(user?.role);
      }
    } catch (err) {
      showBoxError(loginErrorEl, err.message || 'نام کاربری یا کلمه عبور نادرست است.');
    } finally {
      if (loginSubmitBtn) {
        loginSubmitBtn.disabled = false;
        loginSubmitBtn.textContent = 'ورود به سامانه';
      }
    }
  });

  forceView?.addEventListener('submit', async (e) => {
    e.preventDefault();
    showBoxError(cpErrorEl, '');

    const currentPassword = cpCurrentInput?.value || '';
    const newPassword = cpNewInput?.value || '';
    const confirmPassword = cpConfirmInput?.value || '';

    if (!currentPassword || !newPassword || !confirmPassword) {
      showBoxError(cpErrorEl, 'لطفاً همه فیلدهای کلمه عبور را تکمیل کنید.');
      return;
    }
    if (newPassword.length < 6) {
      showBoxError(cpErrorEl, 'کلمه عبور جدید باید حداقل ۶ کاراکتر باشد.');
      return;
    }
    if (newPassword === currentPassword) {
      showBoxError(cpErrorEl, 'کلمه عبور جدید باید با کلمه عبور فعلی متفاوت باشد.');
      return;
    }
    if (activeUser?.studentId && pc.toEnDigits(newPassword) === pc.toEnDigits(activeUser.studentId)) {
      showBoxError(cpErrorEl, 'کلمه عبور جدید نمی‌تواند با شماره دانشجویی یکسان باشد.');
      return;
    }
    if (newPassword !== confirmPassword) {
      showBoxError(cpErrorEl, 'کلمه عبور جدید و تکرار آن یکسان نیستند.');
      return;
    }

    if (cpSubmitBtn) {
      cpSubmitBtn.disabled = true;
      cpSubmitBtn.textContent = 'در حال ثبت...';
    }

    try {
      const res = await pc.api('/api/auth/change-password', {
        method: 'POST',
        skipAuthRedirect: true,
        body: { currentPassword, newPassword }
      });

      const role = res?.user?.role || activeUser?.role;
      pc.toast('کلمه عبور با موفقیت تغییر یافت.', 'success');
      window.location.href = panelUrlForRole(role);
    } catch (err) {
      showBoxError(cpErrorEl, err.message || 'خطا در تغییر کلمه عبور.');
    } finally {
      if (cpSubmitBtn) {
        cpSubmitBtn.disabled = false;
        cpSubmitBtn.textContent = 'ثبت رمز جدید و ورود به پنل';
      }
    }
  });

  cpLogoutBtn?.addEventListener('click', () => {
    pc.logout();
  });
});
