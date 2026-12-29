# Architecture Overview — GIS Attendance SaaS

```mermaid
flowchart TD
  U1["PC Management App (Web / Electron)"] --> API["Multi-Tenant Node.js API"]
  U2["Employee GPS App (PWA / Capacitor Android)"] --> API
  U3["Admin Monitor App (PWA / Capacitor Android)"] --> API
  DEV["Developer Admin Panel (Super Admin)"] --> API

  API --> MASTER[("data/master.sqlite\nTenants, Plans, Trial Dates, Payments, Feature Flags")]
  API --> DB1[("data/tenants/ORG-A.sqlite\nEmployees, GPS Zones, Attendance, Leaves")]
  API --> DB2[("data/tenants/ORG-B.sqlite\nEmployees, GPS Zones, Attendance, Leaves")]
  API --> DB3[("data/tenants/ORG-C.sqlite\nEmployees, GPS Zones, Attendance, Leaves")]
```

## Key Design Decisions

1. **True Database-per-Tenant Isolation**
   - `data/master.sqlite` stores tenant registrations, subscriptions, trial expiry, feature overrides, payments, and Developer Admin credentials.
   - Each registered organization gets its own SQLite database file: `data/tenants/<TENANT_CODE>.sqlite`.
   - Zero cross-tenant SQL queries, instant per-tenant backups, and safe deletion/migration.

2. **Automatic 7-Day Trial with Limited Features**
   - On `/api/auth/register`, every tenant starts with `plan: 'trial'`, `trial_days: 7`, and `trial_ends_at = now + 7 days`.
   - Server-side limits on trial:
     - `maxEmployees`: 10
     - `maxGeofenceZones`: 1
     - `selfieVerification`, `leaveManagement`, `excelExport`, `multiAdmin`, `apiBackup`, `customBranding`: `false` (locked)
     - `deviceLock`, `lateApproval`: `true`

3. **Full Paid Upgrade & Feature Unlock**
   - From `/developer-admin/`, the Developer Admin can upgrade any tenant to `pro` or `enterprise` (or override individual feature flags & limits).
   - Upgrading records the payment in `master.sqlite` (`payments` table), sets `paid_until`, and immediately unlocks all features server-side.

4. **GPS / GIS Geofence Engine**
   - Uses Haversine formula (`packages/backend/src/gis.js`) against active `geofence_zones` in the tenant's own database.
   - Validates both distance (`<= radius_meters`) and GPS accuracy (`<= max_accuracy_meters`).
   - Enforces 1-device-1-employee binding and IST attendance policy (`shift_start`, `shift_end`, `relaxation_minutes`, late approval workflow, early checkout Half CL, overtime).
