import { hashPassword, normalizeDigits, normalizePersian } from './auth.js';

export const DEFAULT_APPOINTMENT_BOOKING_URL =
  'https://calendar.google.com/calendar/appointments/schedules/AcZssZ1SscWop03diQVpRg179d6BZMXeK-8rr2ddrTqTNur3cG0gitHhSFpQ9I_8fK7LzVrWDuHfc5o3?gv=true';

const SEED_INSTRUCTORS = [
  {
    id: 'u_mostafavi',
    username: 'a.mostafavi',
    firstName: 'سید اکبر',
    lastName: 'مصطفوی',
    title: 'استاد درس',
    email: 'a.mostafavi@yazd.ac.ir'
  },
  {
    id: 'u_aref',
    username: 's.aref',
    firstName: 'محمد صادق',
    lastName: 'عارف',
    title: 'دستیار تدریس',
    email: 's.aref@yazd.ac.ir'
  }
];

const SEED_STUDENTS = [
  { studentId: '40134613', firstName: 'فاطمه', lastName: 'صمدی' },
  { studentId: '40135333', firstName: 'علی', lastName: 'عامری بافقی' },
  { studentId: '40219383', firstName: 'محدثه', lastName: 'استادحلوائی' },
  { studentId: '40220593', firstName: 'امیرمحمد', lastName: 'اکبری بافقی' },
  { studentId: '40223993', firstName: 'یلدا', lastName: 'تقوی فرد' },
  { studentId: '40225523', firstName: 'رعنا', lastName: 'حاجی بیکی' },
  { studentId: '40228883', firstName: 'نازنین زینب', lastName: 'دهقان بنادکی' },
  { studentId: '40229063', firstName: 'محراب', lastName: 'دهقان منشادی' },
  { studentId: '40231163', firstName: 'کیانا', lastName: 'رهنماپور' },
  { studentId: '40239453', firstName: 'فاطمه', lastName: 'قاسمخانی' },
  { studentId: '40241453', firstName: 'الهه', lastName: 'کلانتری تفت' },
  { studentId: '40242483', firstName: 'فاطمه', lastName: 'محمدزاده' },
  { studentId: '40243133', firstName: 'مریم السادات', lastName: 'مرتضوی شاهم آبادی' },
  { studentId: '9921153', firstName: 'فاطمه سادات', lastName: 'اشیان' }
];

export function createEmptyPhaseDeliveries() {
  return {
    1: { status: 'pending', note: '', updatedAt: null },
    2: { status: 'pending', note: '', updatedAt: null },
    3: { status: 'pending', note: '', updatedAt: null },
    4: { status: 'pending', note: '', updatedAt: null }
  };
}

export function createEmptyEvaluation() {
  return {
    criteriaScores: {},
    milestonePenalty: 0,
    bonusScore: 0,
    finalScoreOverride: null,
    coreScore: 0,
    computedFinalScore: 0,
    finalScore: null,
    published: false,
    overallNote: '',
    gradedBy: null,
    gradedByName: null,
    gradedAt: null
  };
}

export function createStudentRecord({
  studentId,
  firstName,
  lastName,
  email,
  phone = '',
  id
}) {
  const cleanId = normalizeDigits(studentId).trim();
  const cleanFirst = normalizePersian(firstName);
  const cleanLast = normalizePersian(lastName);
  const cleanEmail = (email || `${cleanId}@stu.yazd.ac.ir`).trim().toLowerCase();
  const now = new Date().toISOString();
  const { passwordSalt, passwordHash } = hashPassword(cleanId);

  return {
    id: id || `u_${cleanId}`,
    role: 'student',
    username: cleanId,
    studentId: cleanId,
    firstName: cleanFirst,
    lastName: cleanLast,
    email: cleanEmail,
    phone: normalizeDigits(phone).trim(),
    passwordSalt,
    passwordHash,
    mustChangePassword: true,
    project: {
      title: '',
      domain: '',
      summary: '',
      githubUrl: '',
      liveSiteUrl: ''
    },
    phaseDeliveries: createEmptyPhaseDeliveries(),
    selfEvaluation: {
      items: {},
      submittedAt: null,
      updatedAt: null
    },
    evaluation: createEmptyEvaluation(),
    createdAt: now,
    updatedAt: now
  };
}

export function createInstructorRecord({
  id,
  username,
  firstName,
  lastName,
  title = 'دستیار تدریس',
  email = '',
  password,
  mustChangePassword = true
}) {
  const cleanUsername = String(username || '').trim().toLowerCase();
  const initialPassword = password || cleanUsername;
  const now = new Date().toISOString();
  const { passwordSalt, passwordHash } = hashPassword(initialPassword);

  return {
    id: id || `u_staff_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    role: 'instructor',
    username: cleanUsername,
    firstName: normalizePersian(firstName),
    lastName: normalizePersian(lastName),
    title: normalizePersian(title || 'دستیار تدریس'),
    email: String(email || '').trim().toLowerCase(),
    phone: '',
    passwordSalt,
    passwordHash,
    mustChangePassword: Boolean(mustChangePassword),
    createdAt: now,
    updatedAt: now
  };
}

export function getDefaultRubric() {
  return [
    {
      id: 'rub_1',
      phase: 1,
      order: 1,
      title: 'تحلیل مسئله، ارزش و کارکرد واسطه‌ها',
      source: 'اسلایدهای درس',
      maxScore: 0.9,
      passThreshold: 0.5,
      passCriteria: 'مسئله واقعی، ذینفعان اصلی و کارکردهای واسطه‌گری (تجمیع، اعتماد، تطبیق) با مثال ملموس تحلیل شده باشد.',
      isBonus: false,
      levels: {
        excellent: 'تحلیل عمیق با شواهد بومی، تفکیک شفاف ناکارآمدی بازار و نگاشت دقیق کارکردهای واسطه‌گری.',
        good: 'تعریف روشن مسئله و تبیین درست حداقل دو کارکرد کلیدی واسطه همراه با مثال مناسب.',
        acceptable: 'بیان کلی مسئله و اشاره سطحی به نقش پلتفرم در کاهش هزینه مبادله.',
        needs_work: 'توصیف مبهم مسئله بدون تحلیل اقتصادی یا نادیده گرفتن نقش واسطه‌گری.'
      }
    },
    {
      id: 'rub_2',
      phase: 2,
      order: 2,
      title: 'کاربرد مفاهیم کتاب مرجع درس و بوم مدل کسب‌وکار',
      source: 'کتاب مرجع درس',
      maxScore: 0.9,
      passThreshold: 0.5,
      passCriteria: 'مدل درآمدی، جریان ارزش، استراتژی جذب اولیه و اجزای بوم کسب‌وکار سازگار و مستند باشند.',
      isBonus: false,
      levels: {
        excellent: 'ارجاع دقیق به چارچوب‌های کتاب مرجع، تحلیل سازگار بوم و منطق پایدار جریان درآمدی.',
        good: 'تکمیل منسجم بوم مدل کسب‌وکار و انتخاب مدل درآمدی متناسب با رفتار کاربران هدف.',
        acceptable: 'پوشش اجزای پایه بوم کسب‌وکار با تحلیل محدود از هزینه‌ها و ریسک‌ها.',
        needs_work: 'ناسازگاری اجزای بوم یا نبود مدل درآمدی و راهبرد جذب مشخص.'
      }
    },
    {
      id: 'rub_3',
      phase: 2,
      order: 3,
      title: 'کیفیت طراحی و تعامل‌پذیری پرونده تحلیلی',
      source: 'فرانت‌اند و UX',
      maxScore: 0.9,
      passThreshold: 0.5,
      passCriteria: 'پرونده تحلیلی با ساختار خوانا، جریان کاربری روشن و نمایش تعاملی سناریوهای کلیدی طراحی شده باشد.',
      isBonus: false,
      levels: {
        excellent: 'ساختار بصری حرفه‌ای، سلسله‌مراتب اطلاعات دقیق، و تعامل‌پذیری روان در دسکتاپ و موبایل.',
        good: 'چیدمان منظم و کاربرپسند با پوشش جریان‌های اصلی کاربر بدون خطای چیدمانی.',
        acceptable: 'ساختار قابل استفاده ولی نیازمند بهبود در وضوح سلسله‌مراتب یا جزئیات رابط کاربری.',
        needs_work: 'چیدمان آشفته، ناخوانایی محتوا یا نبود پیوستگی در مسیرهای تعامل کاربر.'
      }
    },
    {
      id: 'rub_4',
      phase: 3,
      order: 4,
      title: 'پیاده‌سازی کارکردی سناریوهای MVP',
      source: 'مهندسی نرم‌افزار',
      maxScore: 1.3,
      passThreshold: 0.75,
      passCriteria: 'سناریوهای هسته‌ای MVP به‌صورت واقعی و قابل آزمون در سایت مستقرشده کار کنند و خطای بحرانی نداشته باشند.',
      isBonus: false,
      levels: {
        excellent: 'اجرای کامل و پایدار سناریوهای کلیدی با اعتبارسنجی ورودی، مدیریت خطا و استقرار عمومی بدون نقص.',
        good: 'کارکرد صحیح جریان اصلی محصول با پایداری قابل قبول در سناریوهای متداول.',
        acceptable: 'اجرای بخش‌های اصلی MVP همراه با برخی کاستی‌ها در حالات مرزی یا ثبت داده.',
        needs_work: 'ناتمام بودن جریان اصلی یا خرابی عملکرد در سناریوهای کلیدی ارائه.'
      }
    },
    {
      id: 'rub_5',
      phase: 3,
      order: 5,
      title: 'انضباط مهندسی، گیت و مستندسازی README و AI_DISCLOSURE',
      source: 'فرایند توسعه و گیت',
      maxScore: 1.0,
      passThreshold: 0.6,
      passCriteria: 'تاریخچه کامیت‌های معنادار در GitHub به همراه README کامل و فایل شفاف AI_DISCLOSURE موجود باشد.',
      isBonus: false,
      levels: {
        excellent: 'کامیت‌های تدریجی و شفاف با پیام‌های استاندارد، README جامع و افشای دقیق استفاده از هوش مصنوعی.',
        good: 'مخزن منظم با مستندات روشن برای اجرا و فایل AI_DISCLOSURE معتبر.',
        acceptable: 'وجود README و AI_DISCLOSURE پایه اما کامیت‌های فشرده یا مستندسازی خلاصه.',
        needs_work: 'نبود مستندات کافی، فقدان AI_DISCLOSURE یا بارگذاری یک‌جای کد بدون تاریخچه توسعه.'
      }
    },
    {
      id: 'rub_6',
      phase: 4,
      order: 6,
      title: 'ارائه نهایی، آزمون‌پذیری و تسلط فردی',
      source: 'جلسه تحویل و تسلط',
      maxScore: 1.0,
      passThreshold: 0.6,
      passCriteria: 'ارائه ساختاریافته در مهلت تعیین‌شده، پاسخگویی دقیق به پرسش‌های فنی و تسلط کامل بر کد و منطق کسب‌وکار.',
      isBonus: false,
      levels: {
        excellent: 'ارائه مسلط و زمان‌بندی‌شده، دفاع فنی مستدل و توانایی تغییر زنده یا تحلیل معماری سیستم.',
        good: 'ارائه روشن و پاسخگویی صحیح به اغلب پرسش‌های طراحی و پیاده‌سازی.',
        acceptable: 'تسلط نسبی بر کلیت پروژه با تردید در توضیح جزئیات فنی یا تصمیمات طراحی.',
        needs_work: 'ناتوانی در توضیح بخش‌های کلیدی پروژه یا نبود آمادگی در جلسه ارائه.'
      }
    },
    {
      id: 'rub_7',
      phase: 4,
      order: 7,
      title: 'امتیاز تشویقی — نوآوری و عمق فنی',
      source: 'نوآوری و عمق فنی',
      maxScore: 1.0,
      passThreshold: 0,
      passCriteria: 'اختیاری: افزودن قابلیت متمایز، معماری تمیز، تست خودکار، یا تجربه کاربری فراتر از انتظار پایه.',
      isBonus: true,
      levels: {
        excellent: 'نوآوری شاخص در محصول یا عمق مهندسی چشمگیر با ارزش واقعی برای کاربر.',
        good: 'پیاده‌سازی ویژگی تکمیلی ارزشمند یا بهینه‌سازی فنی ملموس.',
        acceptable: 'بهبود جزئی فراتر از نیازمندی‌های پایه پروژه.',
        needs_work: 'مورد تشویقی خاصی ارائه نشده است.'
      }
    }
  ];
}

export function getDefaultCourseInfo() {
  return {
    courseTitle: 'تجارت الکترونیکی',
    courseCode: '',
    university: 'دانشگاه یزد · دانشکده مهندسی کامپیوتر',
    termTitle: 'نیم‌سال دوم ۱۴۰۴–۱۴۰۵',
    termStartDate: null,
    termEndDate: null,
    instructorName: 'دکتر سید اکبر مصطفوی',
    taNames: 'محمد صادق عارف',
    classSchedule: '',
    courseChannelLabel: '',
    courseChannelUrl: '',
    description: '',
    updatedAt: null
  };
}

export function getDefaultCalendarConfig() {
  return {
    appointmentBookingUrl: DEFAULT_APPOINTMENT_BOOKING_URL,
    icsUrl: process.env.GOOGLE_CALENDAR_ICS_URL || '',
    calendarId: process.env.GOOGLE_CALENDAR_ID || '',
    hasApiKey: Boolean(process.env.GOOGLE_CALENDAR_API_KEY),
    termStartDate: null,
    termEndDate: null,
    phaseWindows: null,
    phaseWindowsLocked: false,
    ignoredExternalUids: [],
    lastSyncAt: null,
    lastSyncReport: null
  };
}

export function getDefaultAnnouncements() {
  const now = new Date().toISOString();
  return [
    {
      id: 'ann_welcome',
      phase: 0,
      priority: 'important',
      pinned: true,
      title: 'خوش‌آمدگویی و راهنمای شروع کار در پورتال پروژه',
      content:
        'دانشجویان گرامی، لطفاً پس از اولین ورود کلمه عبور خود را تغییر دهید، اطلاعات پروژه و لینک مخزن GitHub و وب‌سایت مستقرشده را در بخش «مشخصات و لینک‌های پروژه» تکمیل کنید و نوبت ارائه هر فاز را از طریق تقویم رزرو نمایید. توجه داشته باشید که ۴ ساعت پیش از زمان ارائه هر فاز، مهلت فریز کد (Code Freeze) اعمال می‌شود.',
      dueDate: null,
      authorId: 'u_mostafavi',
      authorName: 'سید اکبر مصطفوی',
      readBy: [],
      createdAt: now,
      updatedAt: now
    }
  ];
}

export function createInitialData() {
  const instructors = SEED_INSTRUCTORS.map((item) =>
    createInstructorRecord({ ...item, mustChangePassword: true })
  );
  const students = SEED_STUDENTS.map((item) => createStudentRecord(item));

  return {
    users: [...instructors, ...students],
    rubric: getDefaultRubric(),
    comments: [],
    announcements: getDefaultAnnouncements(),
    calendarEvents: [],
    calendarConfig: getDefaultCalendarConfig(),
    courseInfo: getDefaultCourseInfo(),
    activities: []
  };
}
