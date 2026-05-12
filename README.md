# Job Auto for ScorpioN

A frontend-only Chrome extension with two tabs:

- **Auto Fill** — parse a resume PDF/TXT/MD locally, save your profile, fill job application forms with one click.
- **Store** — log applications you submit (company, role, URL). The **Check** button reads the active page (or your highlighted selection) and prefills company + role via in-page heuristics. The **Applied** button persists the entry to local storage and (optionally) syncs a row to a Google Sheet. The save timestamp is recorded automatically.

No backend. No OpenAI. Resume parsing, job analysis, and form filling all run in the browser.

## Setup

```bash
npm install
npm run build
```

This produces `dist/` containing the unpacked extension.

For local hot-reload development:

```bash
npm run dev
```

(Note: hot-reload runs at `http://localhost:5173`. To work as an extension you still need to load `dist/` after `npm run build`.)

### Optional: Google Sheet sync (sheet is source of truth)

When configured, the Store tab **loads applications from the sheet on every panel open** and routes all add/delete operations through the sheet. `chrome.storage.local` becomes an offline read-cache.

Create `.env` at the project root:

```env
VITE_GOOGLE_SHEET_WEBHOOK=https://script.google.com/macros/s/.../exec
```

Deploy this Apps Script as a Web App with **Anyone** access. It handles `GET` (list rows), `POST` (add a row), and `POST { action: 'delete', id }` (delete by ID):

```js
const SHEET_ID = 'YOUR_SHEET_ID';
const HEADERS = ['ID', 'Company', 'Role', 'URL', 'Saved At'];

function getSheet() {
  return SpreadsheetApp.openById(SHEET_ID).getSheets()[0];
}

function ensureHeaders() {
  const sheet = getSheet();
  const first = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0];
  if (!first[0]) sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
}

function toMs_(v) {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number' && isFinite(v) && v > 0) return v;
  if (typeof v === 'string' && v) {
    const t = Date.parse(v);
    return isFinite(t) ? t : 0;
  }
  return 0;
}

function listRows() {
  ensureHeaders();
  const data = getSheet().getDataRange().getValues();
  return data.slice(1).map((r) => ({
    id: String(r[0] || ''),
    company: r[1] ? String(r[1]) : '',
    role: r[2] ? String(r[2]) : '',
    url: r[3] ? String(r[3]) : '',
    savedAt: toMs_(r[4])
  })).filter((r) => r.company || r.role || r.url);
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return jsonOut({ applications: listRows() });
}

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);

    if (data.action === 'delete') {
      const sheet = getSheet();
      const id = String(data.id || '');
      if (!id) return jsonOut({ ok: false, error: 'id required' });
      const rows = sheet.getDataRange().getValues();
      let deleted = 0;
      for (let i = rows.length - 1; i >= 1; i--) {
        if (String(rows[i][0]) === id) { sheet.deleteRow(i + 1); deleted++; break; }
      }
      return jsonOut({ ok: deleted > 0, deleted, applications: listRows() });
    }

    ensureHeaders();
    const id = String(data.id || Utilities.getUuid());
    getSheet().appendRow([
      id,
      data.company || '',
      data.role || '',
      data.url || '',
      new Date()
    ]);
    return jsonOut({ ok: true, id, applications: listRows() });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err) });
  }
}

// One-shot: run from the Apps Script editor to give legacy rows an ID
// so they can be deleted from the extension.
function backfillIds() {
  ensureHeaders();
  const sheet = getSheet();
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (!rows[i][0]) sheet.getRange(i + 1, 1).setValue(Utilities.getUuid());
  }
}

// One-shot: run from the Apps Script editor to populate Saved At for
// legacy rows that don't have a timestamp. Sets the current time —
// not the original save time, but lets the extension display & sort.
function backfillSavedAt() {
  ensureHeaders();
  const sheet = getSheet();
  const rows = sheet.getDataRange().getValues();
  const tsCol = HEADERS.indexOf('Saved At') + 1;
  for (let i = 1; i < rows.length; i++) {
    if (!(rows[i][tsCol - 1] instanceof Date)) {
      sheet.getRange(i + 1, tsCol).setValue(new Date());
    }
  }
}
```

**Sheet schema**: row 1 is `ID | Company | Role | URL | Saved At`. The script auto-creates these headers on first call. If your existing sheet has an extra `Date` column from the old schema, delete it (and shift columns left) or start with a fresh sheet — the new script doesn't read or write it.

**Display & sort**: the Saved Applications list shows the **Saved At** timestamp formatted as `YYYY/MM/DD HH:MM:SS` (the column 5 value the script writes via `new Date()`). Rows sort newest first by Saved At.

**Legacy rows**: rows added before this script existed may have empty `ID` and/or `Saved At` columns. The extension hides the delete button for rows missing an ID, and displays no timestamp for rows missing a Saved At. Run these one-shots once in the Apps Script editor (Editor → pick the function → Run):

- `backfillIds` — assigns a UUID to any row without an ID.
- `backfillSavedAt` — sets `Saved At` to the current time on any row without one.

Then refresh the panel.

Leave `VITE_GOOGLE_SHEET_WEBHOOK` empty (or unset) to disable sync entirely; the Store tab falls back to local-only with `chrome.storage.local`.

## Load the extension

1. `npm run build`
2. `chrome://extensions`
3. Enable **Developer mode**.
4. **Load unpacked** → pick `dist/`.
5. Click the toolbar icon to open the side panel.

## Project layout

```
.
├── public/
│   ├── manifest.json          MV3 manifest (side panel)
│   └── background.js          Service worker — opens panel on toolbar click
├── src/
│   ├── main.jsx               App shell, tab switching, theme
│   ├── JobAutoFillPanel.jsx   Auto Fill tab UI
│   ├── StorePanel.jsx         Store tab UI + in-page job analyzer + sheet sync
│   ├── jobAutofill.js         Resume parser, form-filler injected function
│   └── styles.css
├── index.html                 Vite entrypoint
├── vite.config.js
├── .env                       VITE_GOOGLE_SHEET_WEBHOOK (gitignored)
├── package.json
└── applications-backup.json   Legacy data from the removed backend (importable; see below)
```

## Importing the legacy applications backup

`applications-backup.json` (project root) holds the application history that lived in the old backend's JSON store. To bring those rows into the extension's `chrome.storage.local`:

1. Open the side panel, right-click → **Inspect** → switch to the **Console** tab.
2. Open `applications-backup.json` in any editor and copy the entire JSON object.
3. Paste this into the console and replace the placeholder:

```js
const backup = /* paste the JSON here */;
chrome.storage.local.get('cgs.applications', ({ 'cgs.applications': existing = [] }) => {
  chrome.storage.local.set({
    'cgs.applications': [...existing, ...backup.applications]
  }, () => console.log('Imported', backup.applications.length, 'applications'));
});
```

4. Reopen the **Store** tab — the rows appear in the saved-applications list.

After the import, you can delete `applications-backup.json`.

## How form filling works (Auto Fill)

`fillFormOnPage` is injected into the active tab via `chrome.scripting.executeScript`. It tries `name` / `id` / `autocomplete` / `placeholder` / `aria-label` substring matches plus `<label>` text matches across all profile fields, in a specific-to-general order with a "claimed elements" set so e.g. `address1` can't grab an `email_address` input. Uses the native value setter + `input` / `change` / `blur` events so React-controlled forms update.

## How job analysis works (Store → Check)

`extractJobInfo` is injected into the active tab. If you have text highlighted, only the selection is analyzed. Otherwise the analyzer walks: JSON-LD `JobPosting` → ATS-specific selectors (Greenhouse, Lever, Workday, LinkedIn, Indeed) → `og:site_name` (with job-board filter) → URL slug patterns → `<title>` parsing → `<h1>` → text-pattern fallback (`About <Company>`, `<Company> is a/an/the`, role keywords).

Heuristic-only — no LLM. Most accurate on ATS-hosted postings; weaker on custom careers pages without JSON-LD. Use selection mode for tricky pages.

## Permissions explained

| Permission | Why |
|---|---|
| `sidePanel` | Open the panel UI. |
| `storage` | Persist Auto Fill profile + saved applications via `chrome.storage.local`. |
| `activeTab` | Read the active tab's URL when you click Check / Fill. |
| `scripting` | Inject the analyzer + form-filler into the active tab. |
| `tabs` | Get the active tab's URL after navigation. |
| `host_permissions: http://*/*, https://*/*` | Needed to script-inject into arbitrary pages and POST to the Apps Script Web App URL. |
