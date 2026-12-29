# GIS Attendance SaaS Platform (Multi-Tenant, GPS-Based)

Ek naya **GitHub-ready Multi-Tenant GPS/GIS Attendance Management System** jo `SI_Desktop_Studio_1_5_1` ke proven attendance policy, geofence logic, aur workflow ko clean monorepo architecture mein upgrade karta hai.

## ✨ Key Features

- **User Self-Registration + Separate Database per Tenant (DB-per-Tenant):**
  Har naye registered organization/school ko apna alag isolated SQLite database (`data/tenants/<TENANT_CODE>.sqlite`) milta hai.
- **Automatic 7-Day Free Trial (Limited Functions):**
  Registration par automatically 7 din ka trial start hota hai (max 10 employees, 1 GPS geofence zone, aur premium features locked).
- **Full Paid Plan Unlock:**
  Payment ke baad Developer Admin panel se ek click mein **Pro / Enterprise** plan activate karke saare features unlock kar sakte hain.
- **Developer Admin (Super Admin) Panel:**
  Saare tenants, unke isolated DB sizes, trial countdown, payments, feature flag overrides, suspension/lock, notices, aur `.sqlite` DB backup download manage karein.
- **GPS / GIS Attendance Engine:**
  Haversine distance + accuracy threshold validation, live geofence radar canvas, 1-phone-1-employee device lock, IST late approval, early checkout Half CL, overtime calculation.
- **All 4 Apps Included in One Repo:**
  1. `apps/pc-admin/` — PC Employee Attendance Management Software (Web + Electron)
  2. `apps/employee-app/` — Employee GPS Attendance Mobile App (PWA + Capacitor Android)
  3. `apps/admin-app/` — Mobile Admin Monitor App (PWA + Capacitor Android)
  4. `apps/developer-admin/` — Developer Super Admin SaaS Control Panel

---

## 🚀 Quick Start (Zero External Dependencies!)

Requires **Node.js >= 22.5** (built-in `node:sqlite` support).

```bash
cd gis-attendance-saas

# (Optional) Create .env from .env.example to customize credentials/port
copy .env.example .env

# (Optional) Seed demo school (DEMO01)
npm run seed

# Start server (hosts API + all 4 apps)
npm start
```

Open in browser:
- **Platform Hub:** `http://localhost:4080/`
- **PC Management Software:** `http://localhost:4080/pc-admin/`
- **Employee GPS App:** `http://localhost:4080/employee-app/`
- **Admin Monitor App:** `http://localhost:4080/admin-app/`
- **Developer Admin Panel:** `http://localhost:4080/developer-admin/`

### Default Developer Admin Login (override via `.env`)
- Email: `developer@gisattendance.local`
- Password: `ChangeMe@2026`

### Demo Tenant (after `npm run seed`)
- PC Admin: `demo@school.local` / `demo1234`
- Employee App: Org `DEMO01` / ID `EMP001` / PIN `1234`
- Admin Monitor App: Org `DEMO01` / ID `ADM001` / PIN `1234`

---

## 🧪 Run Automated Tests

```bash
npm test
```

---

## 📦 Build Desktop `.exe` & Android `.apk`

### PC Software (Electron)
```bash
cd apps/pc-admin
npm install
npm run start   # Run desktop window
npm run dist    # Build Windows NSIS installer
```

### Employee / Admin Android APK (Capacitor)
```bash
cd apps/employee-app   # or apps/admin-app
npm install
npx cap add android
npx cap sync android
npx cap open android   # Build APK in Android Studio
```

---

## 🐙 Push to GitHub

```bash
cd gis-attendance-saas
git init
git add .
git commit -m "Initial commit: Multi-tenant GIS Attendance SaaS platform"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

> **Security Note:** `.gitignore` already excludes `data/`, `*.sqlite`, `.env`, `node_modules/`, and build artifacts so customer databases and secrets are never pushed to GitHub.
