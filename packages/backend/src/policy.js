/**
 * IST Attendance Policy Engine (upgraded from SI Developer Studio attendance-policy.js).
 * Clock values are HH:mm or HH:mm:ss in Asia/Kolkata; date keys are YYYY-MM-DD.
 */
function parseMinutes(value) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(value || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function indiaDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((x) => x.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function indiaTime(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type) => parts.find((x) => x.type === type)?.value;
  return `${get('hour')}:${get('minute')}:${get('second')}`;
}

function evaluateAttendancePolicy(record, employee = {}, settings = {}) {
  const start = parseMinutes(employee.shift_start || settings.officeStart || '10:00');
  const end = parseMinutes(employee.shift_end || settings.officeEnd || '16:00');
  const grace = Number(employee.relaxation_minutes ?? settings.relaxationMinutes ?? 0) || 0;

  const arrival = parseMinutes(record.in_time || record.inTime);
  const departure = parseMinutes(record.out_time || record.outTime);

  const late = arrival !== null && start !== null && arrival > start + grace;
  const early = departure !== null && end !== null && departure < end;

  const confirmedEarly =
    record.early_checkout_confirmed === true ||
    record.early_checkout_confirmed === 1 ||
    record.earlyCheckoutConfirmed === true ||
    record.earlyCheckoutConfirmed === 'true';

  const halfCL = early && confirmedEarly ? 0.5 : 0;
  const lateApprovalInput = String(record.late_approval || record.lateApproval || '');
  const approved = lateApprovalInput === 'Approved';
  const rejected = lateApprovalInput === 'Rejected';

  const approvalRequired = String(settings.lateApprovalRequired ?? 'true') !== 'false';
  const status =
    late && approvalRequired && !approved
      ? rejected
        ? 'Late rejected'
        : 'Pending approval'
      : halfCL
        ? 'Half CL'
        : 'Present';

  const lateMinutes = arrival === null || start === null ? 0 : Math.max(0, arrival - (start + grace));
  const overtimeMinutes = departure === null || end === null ? 0 : Math.max(0, departure - end);

  return {
    status,
    halfCL,
    lateMinutes,
    overtimeMinutes,
    lateApproval: late && approvalRequired ? (approved ? 'Approved' : rejected ? 'Rejected' : 'Pending') : 'Not required',
    earlyCheckout: early,
    needsEarlyConfirmation: early && !halfCL,
  };
}

module.exports = {
  parseMinutes,
  indiaDate,
  indiaTime,
  evaluateAttendancePolicy,
};
