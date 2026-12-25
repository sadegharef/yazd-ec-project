import fs from 'node:fs/promises';
import path from 'node:path';
import {
  createInitialData,
  getDefaultAnnouncements,
  getDefaultCalendarConfig,
  getDefaultCourseInfo,
  getDefaultRubric
} from './seed.js';

export const COLLECTIONS = [
  'users',
  'rubric',
  'comments',
  'announcements',
  'calendarEvents',
  'calendarConfig',
  'courseInfo',
  'activities'
];

const REDIS_PREFIX = 'ec_yazd:v1:';
let fileWriteQueue = Promise.resolve();

function getRedisCredentials() {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
  if (url && token) {
    return { url: url.replace(/\/+$/, ''), token };
  }
  return null;
}

function getFileDbPath() {
  if (process.env.EC_DB_PATH) {
    return path.resolve(process.env.EC_DB_PATH);
  }
  if (process.env.VERCEL) {
    return '/tmp/ec-yazd-db.json';
  }
  return path.join(process.cwd(), 'data', 'db.json');
}

export function getStorageInfo() {
  if (getRedisCredentials()) {
    return {
      driver: 'redis',
      persistent: true
    };
  }
  if (process.env.VERCEL && !process.env.EC_DB_PATH) {
    return {
      driver: 'tmp',
      persistent: false
    };
  }
  return {
    driver: 'file',
    persistent: true
  };
}

async function redisCommand(commandArray) {
  const creds = getRedisCredentials();
  if (!creds) throw new Error('Redis credentials are not configured.');
  const res = await fetch(creds.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${creds.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(commandArray)
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Upstash Redis HTTP ${res.status}: ${text}`);
  }
  const payload = await res.json();
  if (payload && payload.error) {
    throw new Error(`Upstash Redis error: ${payload.error}`);
  }
  return payload ? payload.result : null;
}

function normalizeLoadedData(raw) {
  const defaults = {
    users: [],
    rubric: getDefaultRubric(),
    comments: [],
    announcements: getDefaultAnnouncements(),
    calendarEvents: [],
    calendarConfig: getDefaultCalendarConfig(),
    courseInfo: getDefaultCourseInfo(),
    activities: []
  };
  const data = raw && typeof raw === 'object' ? { ...defaults, ...raw } : defaults;

  if (!Array.isArray(data.users)) data.users = [];
  if (!Array.isArray(data.rubric) || data.rubric.length === 0) data.rubric = getDefaultRubric();
  if (!Array.isArray(data.comments)) data.comments = [];
  if (!Array.isArray(data.announcements)) data.announcements = getDefaultAnnouncements();
  if (!Array.isArray(data.calendarEvents)) data.calendarEvents = [];
  if (!Array.isArray(data.activities)) data.activities = [];

  const defaultCalCfg = getDefaultCalendarConfig();
  data.calendarConfig = {
    ...defaultCalCfg,
    ...(data.calendarConfig && typeof data.calendarConfig === 'object' ? data.calendarConfig : {}),
    hasApiKey: Boolean(process.env.GOOGLE_CALENDAR_API_KEY)
  };
  if (!data.calendarConfig.icsUrl && process.env.GOOGLE_CALENDAR_ICS_URL) {
    data.calendarConfig.icsUrl = process.env.GOOGLE_CALENDAR_ICS_URL;
  }
  if (!data.calendarConfig.calendarId && process.env.GOOGLE_CALENDAR_ID) {
    data.calendarConfig.calendarId = process.env.GOOGLE_CALENDAR_ID;
  }

  const defaultCourseInfo = getDefaultCourseInfo();
  data.courseInfo = {
    ...defaultCourseInfo,
    ...(data.courseInfo && typeof data.courseInfo === 'object' ? data.courseInfo : {})
  };
  if (!data.courseInfo.termStartDate && data.calendarConfig.termStartDate) {
    data.courseInfo.termStartDate = data.calendarConfig.termStartDate;
  }
  if (!data.courseInfo.termEndDate && data.calendarConfig.termEndDate) {
    data.courseInfo.termEndDate = data.calendarConfig.termEndDate;
  }

  return data;
}

async function readRawFromFile() {
  const filePath = getFileDbPath();
  try {
    const content = await fs.readFile(filePath, 'utf8');
    if (!content.trim()) return null;
    return JSON.parse(content);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

async function atomicWriteFile(data) {
  const filePath = getFileDbPath();
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmpPath, filePath);
}

function enqueueFileWrite(fn) {
  const run = fileWriteQueue.then(fn, fn);
  fileWriteQueue = run.catch(() => {});
  return run;
}

async function readRawFromRedis() {
  const results = await Promise.all(
    COLLECTIONS.map(async (col) => {
      const raw = await redisCommand(['GET', `${REDIS_PREFIX}${col}`]);
      if (raw === null || raw === undefined) return [col, undefined];
      return [col, typeof raw === 'string' ? JSON.parse(raw) : raw];
    })
  );
  const out = {};
  let hasAny = false;
  for (const [col, val] of results) {
    if (val !== undefined) {
      out[col] = val;
      hasAny = true;
    }
  }
  return hasAny ? out : null;
}

export async function writeCollection(name, val) {
  if (!COLLECTIONS.includes(name)) {
    throw new Error(`Unknown collection: ${name}`);
  }
  if (getRedisCredentials()) {
    await redisCommand(['SET', `${REDIS_PREFIX}${name}`, JSON.stringify(val)]);
    return;
  }
  await enqueueFileWrite(async () => {
    const existing = normalizeLoadedData(await readRawFromFile());
    existing[name] = val;
    await atomicWriteFile(existing);
  });
}

export async function writeAll(data) {
  const normalized = normalizeLoadedData(data);
  if (getRedisCredentials()) {
    await Promise.all(
      COLLECTIONS.map((col) =>
        redisCommand(['SET', `${REDIS_PREFIX}${col}`, JSON.stringify(normalized[col])])
      )
    );
    return normalized;
  }
  await enqueueFileWrite(async () => {
    await atomicWriteFile(normalized);
  });
  return normalized;
}

export async function readAll() {
  const isRedis = Boolean(getRedisCredentials());
  const raw = isRedis ? await readRawFromRedis() : await readRawFromFile();
  if (!raw || !Array.isArray(raw.users) || raw.users.length === 0) {
    const seeded = createInitialData();
    await writeAll(seeded);
    return normalizeLoadedData(seeded);
  }
  return normalizeLoadedData(raw);
}
