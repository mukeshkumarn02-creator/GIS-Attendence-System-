const { getMasterDb, getTenantDb, computeTenantState } = require('./db');
const { hashPassword, randomCode } = require('./crypto');
const { DEFAULT_TRIAL_DAYS, getPlanDefaults } = require('./config');

function seedDemo() {
  const master = getMasterDb();
  const demoEmail = 'demo@school.local';
  const existing = master.prepare('SELECT tenant_code FROM tenants WHERE owner_email = ?').get(demoEmail);
  if (existing) {
    console.log(`Demo tenant already exists: ${existing.tenant_code} (${demoEmail})`);
    return;
  }

  const tenantCode = 'DEMO01';
  const now = new Date();
  const trialEndsAt = new Date(now.getTime() + DEFAULT_TRIAL_DAYS * 86400000).toISOString();
  const trialDefaults = getPlanDefaults('trial');

  master
    .prepare(
      `INSERT INTO tenants (
        tenant_code, org_name, address, owner_name, owner_email, owner_mobile,
        password_hash, activation_code, db_filename, plan, status,
        trial_days, trial_ends_at, paid_until, features_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'trial', 'active', ?, ?, NULL, ?, ?, ?)`
    )
    .run(
      tenantCode,
      'Demo Public School',
      'Main Road, City Center',
      'Demo Principal',
      demoEmail,
      '9876543210',
      hashPassword('demo1234'),
      randomCode('ACT', 4),
      `${tenantCode}.sqlite`,
      DEFAULT_TRIAL_DAYS,
      trialEndsAt,
      JSON.stringify(trialDefaults.features),
      now.toISOString(),
      now.toISOString()
    );

  const db = getTenantDb(tenantCode);
  db.prepare(
    `INSERT INTO geofence_zones (name, latitude, longitude, radius_meters, max_accuracy_meters, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
  ).run('Demo Main Campus', 22.0797, 82.1409, 150, 100, now.toISOString(), now.toISOString());

  const insertEmp = db.prepare(
    `INSERT INTO employees (
      employee_id, name, role, department, mobile, pin_hash, status,
      annual_cl, used_cl, shift_start, shift_end, relaxation_minutes,
      admin_enabled, admin_permissions, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'Active', 12, 0, '10:00', '16:00', 10, ?, ?, ?, ?)`
  );
  insertEmp.run('EMP001', 'Rajesh Kumar', 'Teacher', 'Science', '9000000001', hashPassword('1234'), 0, '[]', now.toISOString(), now.toISOString());
  insertEmp.run('ADM001', 'Priya Sharma', 'Principal', 'Admin', '9000000002', hashPassword('1234'), 1, '["*"]', now.toISOString(), now.toISOString());

  const state = computeTenantState(master.prepare('SELECT * FROM tenants WHERE tenant_code = ?').get(tenantCode));
  console.log('Seeded demo tenant:', state.tenantCode);
  console.log('  PC Admin Login:     demo@school.local / demo1234');
  console.log('  Employee App Login: DEMO01 / EMP001 / 1234');
  console.log('  Admin App Login:    DEMO01 / ADM001 / 1234');
}

seedDemo();
