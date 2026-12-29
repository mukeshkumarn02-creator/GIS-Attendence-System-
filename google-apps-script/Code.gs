/**
 * Google Apps Script Web App for GIS Attendance SaaS
 * ------------------------------------------------------------------
 * Purpose:
 *   When a new School or Office registers in the GIS Attendance software,
 *   this script automatically creates a NEW Google Sheet named after that
 *   registered School/Office with 7 formatted database tabs:
 *     1. Organization_Info
 *     2. Employees
 *     3. Attendance
 *     4. Leave_Applications
 *     5. Leave_Report
 *     6. Geofence_Zones
 *     7. Settings
 *
 * How to Deploy (1-time, 2 minutes, 100% free):
 *   1. Open https://script.google.com/ and click "New Project".
 *   2. Paste this entire file into Code.gs and Save.
 *   3. (Optional) Set WEBHOOK_SECRET below to match .env GOOGLE_SHEETS_WEBHOOK_SECRET.
 *   4. Click "Deploy" -> "New deployment" -> Type: "Web app".
 *      - Execute as: "Me"
 *      - Who has access: "Anyone"
 *   5. Copy the Web App URL (ends with /exec) and paste it into:
 *      GOOGLE_SHEETS_WEBHOOK_URL in your .env file (or inside PC Admin Settings).
 */

var WEBHOOK_SECRET = ''; // Optional: match GOOGLE_SHEETS_WEBHOOK_SECRET in .env
var DRIVE_FOLDER_ID = ''; // Optional: Google Drive Folder ID to store all org sheets

var REQUIRED_TABS = [
  'Organization_Info',
  'Employees',
  'Attendance',
  'Leave_Applications',
  'Leave_Report',
  'Geofence_Zones',
  'Settings',
];

function doGet() {
  return jsonResponse({
    ok: true,
    service: 'GIS Attendance Google Sheets Database Bridge',
    tabs: REQUIRED_TABS,
  });
}

function doPost(e) {
  try {
    var payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    if (WEBHOOK_SECRET && payload.secret !== WEBHOOK_SECRET) {
      return jsonResponse({ ok: false, error: 'Unauthorized: invalid webhook secret.' });
    }

    var action = payload.action || 'create_org_sheet';
    var spreadsheetName = payload.spreadsheetName || ('Attendance DB - ' + (payload.orgName || 'Organization'));
    var spreadsheetId = payload.spreadsheetId || '';
    var ss = null;

    if (spreadsheetId) {
      try {
        ss = SpreadsheetApp.openById(spreadsheetId);
      } catch (err) {
        ss = null;
      }
    }

    if (!ss) {
      ss = SpreadsheetApp.create(spreadsheetName);
      spreadsheetId = ss.getId();

      // Move into optional Drive folder
      if (DRIVE_FOLDER_ID) {
        try {
          var folder = DriveApp.getFolderById(DRIVE_FOLDER_ID);
          var file = DriveApp.getFileById(spreadsheetId);
          file.moveTo(folder);
        } catch (folderErr) {}
      }

      // Share read-only access with the registered School/Office email
      if (payload.ownerEmail) {
        try {
          ss.addViewer(payload.ownerEmail);
        } catch (shareErr) {}
      }
    } else if (action === 'create_org_sheet' && ss.getName() !== spreadsheetName) {
      ss.rename(spreadsheetName);
    }

    // Create & write all required tabs
    var tabsData = payload.tabs || {};
    ensureAndWriteTabs(ss, tabsData);

    return jsonResponse({
      ok: true,
      action: action,
      spreadsheetId: ss.getId(),
      spreadsheetUrl: ss.getUrl(),
      spreadsheetName: ss.getName(),
    });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function ensureAndWriteTabs(ss, tabsData) {
  var defaultSheet = ss.getSheetByName('Sheet1');

  for (var i = 0; i < REQUIRED_TABS.length; i++) {
    var tabName = REQUIRED_TABS[i];
    var sheet = ss.getSheetByName(tabName);
    if (!sheet) {
      sheet = ss.insertSheet(tabName);
    }

    var rows = tabsData[tabName];
    if (Array.isArray(rows)) {
      sheet.clearContents();
      if (rows.length > 0 && Array.isArray(rows[0]) && rows[0].length > 0) {
        var colCount = rows[0].length;
        // Normalize row widths
        var normalized = rows.map(function (r) {
          var row = Array.isArray(r) ? r.slice(0, colCount) : [];
          while (row.length < colCount) row.push('');
          return row;
        });
        sheet.getRange(1, 1, normalized.length, colCount).setValues(normalized);

        // Style header row
        var headerRange = sheet.getRange(1, 1, 1, colCount);
        headerRange
          .setFontWeight('bold')
          .setBackground('#0f172a')
          .setFontColor('#ffffff');
        sheet.setFrozenRows(1);
        sheet.autoResizeColumns(1, Math.min(colCount, 18));
      }
    }
  }

  // Remove empty default Sheet1 if all required tabs exist
  if (defaultSheet && ss.getSheets().length > REQUIRED_TABS.length) {
    try {
      ss.deleteSheet(defaultSheet);
    } catch (e) {}
  }
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
