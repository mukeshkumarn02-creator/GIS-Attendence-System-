const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '../../..');

// Lightweight zero-dependency .env loader (does not override existing env vars)
(function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {}
})();
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT_DIR, 'data'));
const TENANTS_DIR = path.join(DATA_DIR, 'tenants');
const MASTER_DB_PATH = path.join(DATA_DIR, 'master.sqlite');

const PORT = Number(process.env.PORT || 4080);
const HOST = process.env.HOST || '0.0.0.0';
const TOKEN_SECRET = process.env.TOKEN_SECRET || 'si-gis-attendance-dev-secret-change-in-production';
const DEFAULT_TRIAL_DAYS = Math.max(1, Number(process.env.DEFAULT_TRIAL_DAYS || 7));

const DEV_ADMIN_EMAIL = (process.env.DEV_ADMIN_EMAIL || 'developer@gisattendance.local').toLowerCase();
const DEV_ADMIN_PASSWORD = process.env.DEV_ADMIN_PASSWORD || 'ChangeMe@2026';

// Google Sheets auto-database configuration
const GOOGLE_SHEETS_WEBHOOK_URL = (process.env.GOOGLE_SHEETS_WEBHOOK_URL || '').trim();
const GOOGLE_SHEETS_WEBHOOK_SECRET = (process.env.GOOGLE_SHEETS_WEBHOOK_SECRET || '').trim();
const GOOGLE_SERVICE_ACCOUNT_EMAIL = (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '').trim();
const GOOGLE_PRIVATE_KEY = (process.env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
const GOOGLE_DRIVE_FOLDER_ID = (process.env.GOOGLE_DRIVE_FOLDER_ID || '').trim();

const PLANS = {
  trial: {
    id: 'trial',
    name: '7-Day Free Trial',
    priceInr: 0,
    durationDays: DEFAULT_TRIAL_DAYS,
    features: {
      maxEmployees: 10,
      maxGeofenceZones: 1,
      selfieVerification: false,
      leaveManagement: false,
      excelExport: false,
      multiAdmin: false,
      apiBackup: false,
      customBranding: false,
      deviceLock: true,
      lateApproval: true,
    },
  },
  pro: {
    id: 'pro',
    name: 'Pro Paid Plan',
    priceInr: 4999,
    durationDays: 365,
    features: {
      maxEmployees: 200,
      maxGeofenceZones: 10,
      selfieVerification: true,
      leaveManagement: true,
      excelExport: true,
      multiAdmin: true,
      apiBackup: true,
      customBranding: true,
      deviceLock: true,
      lateApproval: true,
    },
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise Unlimited',
    priceInr: 14999,
    durationDays: 365,
    features: {
      maxEmployees: 10000,
      maxGeofenceZones: 100,
      selfieVerification: true,
      leaveManagement: true,
      excelExport: true,
      multiAdmin: true,
      apiBackup: true,
      customBranding: true,
      deviceLock: true,
      lateApproval: true,
    },
  },
};

function getPlanDefaults(planId) {
  return PLANS[planId] || PLANS.trial;
}

module.exports = {
  ROOT_DIR,
  DATA_DIR,
  TENANTS_DIR,
  MASTER_DB_PATH,
  PORT,
  HOST,
  TOKEN_SECRET,
  DEFAULT_TRIAL_DAYS,
  DEV_ADMIN_EMAIL,
  DEV_ADMIN_PASSWORD,
  GOOGLE_SHEETS_WEBHOOK_URL,
  GOOGLE_SHEETS_WEBHOOK_SECRET,
  GOOGLE_SERVICE_ACCOUNT_EMAIL,
  GOOGLE_PRIVATE_KEY,
  GOOGLE_DRIVE_FOLDER_ID,
  PLANS,
  getPlanDefaults,
};
