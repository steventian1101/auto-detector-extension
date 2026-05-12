import { useEffect, useState } from 'react';
import { Search, CheckCircle2, Trash2, RefreshCw } from 'lucide-react';

// ---------- constants ----------

const SHEET_WEBHOOK = import.meta.env.VITE_GOOGLE_SHEET_WEBHOOK || '';
const APPS_KEY = 'cgs.applications';

const STORE_KEYS = {
  company: 'cgs.store.company',
  role: 'cgs.store.role',
  url: 'cgs.store.url'
};

const hasScripting = typeof chrome !== 'undefined' && chrome.scripting?.executeScript;
const hasTabs = typeof chrome !== 'undefined' && chrome.tabs?.query;
const hasChromeStorage = typeof chrome !== 'undefined' && chrome.storage?.local;

// ---------- helpers ----------

function readStored(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function writeStored(key, value) {
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* storage unavailable */ }
}

function makeId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

// ---------- local cache (chrome.storage.local with localStorage fallback) ----------

async function loadCache() {
  if (hasChromeStorage) {
    return new Promise((resolve) => {
      chrome.storage.local.get(APPS_KEY, (data) => resolve(data[APPS_KEY] || []));
    });
  }
  try {
    const raw = localStorage.getItem(APPS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

async function saveCache(apps) {
  if (hasChromeStorage) {
    return new Promise((resolve) => {
      chrome.storage.local.set({ [APPS_KEY]: apps }, () => resolve());
    });
  }
  try { localStorage.setItem(APPS_KEY, JSON.stringify(apps)); } catch { /* */ }
}

// ---------- Google Sheet I/O ----------
// text/plain avoids CORS preflight that Apps Script Web Apps don't reliably handle.

async function parseSheetResponse(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    if (text.startsWith('<!DOCTYPE') || text.startsWith('<html')) {
      throw new Error('Apps Script returned HTML, not JSON. The Web App needs to be redeployed with the new doGet/doPost handlers (Deploy → Manage deployments → New version).');
    }
    throw new Error(`Sheet returned non-JSON: ${text.slice(0, 80)}`);
  }
}

async function fetchFromSheet() {
  const response = await fetch(SHEET_WEBHOOK, { method: 'GET', redirect: 'follow' });
  if (!response.ok) throw new Error(`Sheet GET ${response.status} ${response.statusText}`);
  return await parseSheetResponse(response);
}

async function postToSheet(payload) {
  const response = await fetch(SHEET_WEBHOOK, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
    redirect: 'follow'
  });
  if (!response.ok) throw new Error(`Sheet POST ${response.status} ${response.statusText}`);
  return await parseSheetResponse(response);
}

// ---------- unified store API (sheet first, local fallback) ----------

function toMs(value) {
  if (value == null || value === '') return 0;
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string') {
    const t = Date.parse(value);
    return Number.isFinite(t) ? t : 0;
  }
  return 0;
}

function rowTimestamp(app) {
  return toMs(app.savedAt) || toMs(app.createdAt) || toMs(app.date);
}

function formatTimestamp(value) {
  const t = toMs(value);
  if (!t) return '';
  const d = new Date(t);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatRowTimestamp(app) {
  return formatTimestamp(rowTimestamp(app));
}

function sortApps(apps) {
  return [...apps].sort((a, b) => rowTimestamp(b) - rowTimestamp(a));
}

async function loadApplications({ force = false } = {}) {
  if (SHEET_WEBHOOK) {
    const cache = await loadCache();
    if (!force && cache.length > 0) {
      return { apps: sortApps(cache), source: 'cache' };
    }
    try {
      const data = await fetchFromSheet();
      const apps = sortApps(data?.applications || []);
      await saveCache(apps);
      return { apps, source: 'sheet' };
    } catch (err) {
      console.warn('[sheet] fetch failed, using cache:', err);
      return { apps: sortApps(cache), source: 'cache', error: err.message };
    }
  }
  return { apps: sortApps(await loadCache()), source: 'local' };
}

async function refreshFromSheet() {
  const data = await fetchFromSheet();
  const apps = sortApps(data?.applications || []);
  if (apps.length && apps.every((a) => !rowTimestamp(a))) {
    console.warn(
      '[StorePanel] No usable timestamp on any row. Sample row:',
      apps[0],
      'Tip: check that the sheet\'s Saved At column has Date values, ' +
      'and that the deployed Apps Script\'s listRows reads them. ' +
      'Open the webhook URL in a browser to inspect the raw JSON.'
    );
  }
  await saveCache(apps);
  return apps;
}

async function addApplication(entry) {
  const enriched = { id: makeId(), savedAt: Date.now(), ...entry };
  if (SHEET_WEBHOOK) {
    const data = await postToSheet(enriched);
    if (data && data.ok === false) throw new Error(data.error || 'Sheet rejected the row');
    // Old doPost may not return `applications` — fall back to a fresh GET.
    if (Array.isArray(data?.applications)) {
      const apps = sortApps(data.applications);
      await saveCache(apps);
      return apps;
    }
    return refreshFromSheet();
  }
  const cache = await loadCache();
  const updated = sortApps([enriched, ...cache]);
  await saveCache(updated);
  return updated;
}

async function deleteApplication(id) {
  if (SHEET_WEBHOOK) {
    const data = await postToSheet({ action: 'delete', id });
    if (data && data.ok === false) throw new Error(data.error || 'Sheet refused delete (row missing ID?)');
    if (Array.isArray(data?.applications)) {
      const apps = sortApps(data.applications);
      await saveCache(apps);
      return apps;
    }
    return refreshFromSheet();
  }
  const cache = await loadCache();
  const updated = cache.filter((a) => a.id !== id);
  await saveCache(updated);
  return updated;
}

// ---------- in-page job analyzer (runs in target tab via chrome.scripting.executeScript) ----------

function extractJobInfo() {
  const url = location.href;
  const SITE_SUFFIX_RE = /\s*[\|\-—–·•]\s*(LinkedIn|Indeed|Glassdoor|ZipRecruiter|Greenhouse|Lever|Ashby|Workday|Monster|Careers|Jobs|Job\s*Board)\s*$/i;
  const JOB_BOARD_NAMES = /^(LinkedIn|Indeed|Glassdoor|ZipRecruiter|Greenhouse|Lever|Ashby|Workday|Monster|Hiring\s*Cafe)$/i;
  const ROLE_HINT_RE = /\b(engineer|developer|programmer|architect|manager|designer|analyst|scientist|specialist|consultant|lead|director|coordinator|administrator|technician|devops|sre|qa|product\s+manager|full\s*stack|frontend|backend|front-?end|back-?end)\b/i;

  function clean(s) { return (s || '').replace(/\s+/g, ' ').trim(); }
  function stripSuffix(s) { return clean(s).replace(SITE_SUFFIX_RE, '').trim(); }

  function analyzeText(text) {
    const out = { company: '', role: '' };
    if (!text) return out;

    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const head = lines.slice(0, 25);

    const GENERIC_AFTER_ABOUT = /^(?:the|this|that|our|us|a|an|me|you|role|position|job|company|client|team|product|service)\b/i;
    const GENERIC_OPENERS = new Set(['our', 'we', 'this', 'the', 'a', 'an', 'i', 'you', 'us', 'they', 'it', 'that']);

    const roleLabel = text.match(/(?:^|\n)\s*(?:job\s*title|position(?:\s+title)?|role(?:\s+title)?|title)\s*[:\-=]\s*(.+?)(?:\r?\n|$)/i);
    if (roleLabel) out.role = roleLabel[1].trim();
    const companyLabel = text.match(/(?:^|\n)\s*(?:(?:hiring\s+)?company|employer|organi[sz]ation|client)(?:\s+name)?\s*[:\-=]\s*(.+?)(?:\r?\n|$)/i);
    if (companyLabel) out.company = companyLabel[1].trim();

    if (!out.role || !out.company) {
      const m = text.match(/(?:^|\n)\s*([A-Z][\w\s&\/+.,()'"\-]{3,80}?)\s+at\s+([A-Z][\w\s&\/+.,()'\-]{1,60}?)(?:\r?\n|[\.\|·•])/);
      if (m) {
        if (!out.role) out.role = m[1].trim();
        if (!out.company) out.company = m[2].trim();
      }
    }

    if (!out.role || !out.company) {
      const m = text.match(/(?:^|\n)\s*([A-Z][\w&'\-.]{1,40}(?:\s+[A-Z][\w&'\-.]{1,40}){0,3})\s+(?:is\s+(?:hiring|looking\s+for|seeking)|seeks)\s+(?:an?\s+)?([\w\s&\/+.,()'\-]{4,60}?)(?:\r?\n|[\.\|·•]|\s+(?:to|who|that|for|with|in|on))/i);
      if (m) {
        if (!out.company) out.company = m[1].trim();
        if (!out.role) out.role = m[2].trim();
      }
    }

    if (!out.company) {
      const heading = head.find((line) =>
        line.length <= 60 &&
        /^About\s+[A-Z]/.test(line) &&
        !GENERIC_AFTER_ABOUT.test(line.replace(/^About\s+/i, ''))
      );
      if (heading) out.company = heading.replace(/^About\s+/i, '').trim();
    }

    if (!out.company) {
      for (const line of head) {
        const m = line.match(/^([A-Z][\w&'\-.]{1,30}(?:\s+[A-Z][\w&'\-.]{1,30}){0,3})\s+is\s+(?:a|an|the)\s+/);
        if (!m) continue;
        const candidate = m[1].trim();
        const firstWord = candidate.split(/\s+/)[0].toLowerCase();
        if (GENERIC_OPENERS.has(firstWord)) continue;
        out.company = candidate;
        break;
      }
    }

    if (!out.role) {
      const titleLike = head.slice(0, 12).find((l) => l.length < 120 && ROLE_HINT_RE.test(l));
      if (titleLike) out.role = titleLike;
    }

    return out;
  }

  // 1. SELECTION — analyze only the highlighted text.
  const sel = (typeof window.getSelection === 'function' ? window.getSelection().toString() : '') || '';
  const selection = sel.trim();
  if (selection.length > 0) {
    const r = analyzeText(selection);
    return {
      url,
      company: stripSuffix(r.company).slice(0, 200),
      role: stripSuffix(r.role).slice(0, 300),
      fromSelection: true
    };
  }

  // 2. FULL PAGE — structured data → ATS selectors → metadata → text fallback.
  let company = '';
  let role = '';

  // 2a. JSON-LD JobPosting (most reliable).
  function tryJobPosting(obj) {
    if (!obj || typeof obj !== 'object') return;
    const types = Array.isArray(obj['@type']) ? obj['@type'] : [obj['@type']];
    if (types.includes('JobPosting')) {
      if (!role && obj.title) role = String(obj.title);
      if (!company) {
        const org = obj.hiringOrganization;
        if (typeof org === 'string') company = org;
        else if (org && org.name) company = String(org.name);
      }
    }
    if (Array.isArray(obj['@graph'])) obj['@graph'].forEach(tryJobPosting);
  }
  document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
    try {
      const data = JSON.parse(s.textContent);
      const items = Array.isArray(data) ? data : [data];
      items.forEach(tryJobPosting);
    } catch {}
  });

  // 2b. ATS-specific DOM selectors.
  const roleSelectors = [
    '.app-title',
    '.posting-headline h2',
    '[data-automation-id="jobPostingHeader"]',
    '.topcard__title',
    '.top-card-layout__title',
    '[data-testid="jobsearch-JobInfoHeader-title"]',
    'h1.job-title',
    'h1.posting-title',
    '[class*="JobTitle"]',
    'h1[class*="title"]',
    'h1[class*="Title"]'
  ];
  const companySelectors = [
    '#header .company-name',
    '.company-name',
    '.topcard__org-name-link',
    '.topcard__flavor--black-link',
    '[data-testid="inlineHeader-companyName"]',
    '[class*="CompanyName"]',
    '[class*="company-name"]',
    'a[href*="/company/"]'
  ];
  for (const sel of roleSelectors) {
    if (role) break;
    const el = document.querySelector(sel);
    const t = clean(el?.textContent);
    if (t && t.length < 200) role = t;
  }
  for (const sel of companySelectors) {
    if (company) break;
    const el = document.querySelector(sel);
    const t = clean(el?.textContent);
    if (t && t.length < 100) company = t;
  }

  // 2c. og:site_name — only if not a job-board name.
  if (!company) {
    const og = document.querySelector('meta[property="og:site_name"]');
    if (og && og.content) {
      const ogName = og.content.trim();
      if (!JOB_BOARD_NAMES.test(ogName)) company = ogName;
    }
  }

  // 2d. Job-board path patterns (company is the URL slug).
  if (!company) {
    const host = location.hostname.toLowerCase();
    const segments = location.pathname.split('/').filter(Boolean);
    if ((host === 'boards.greenhouse.io' || host === 'jobs.lever.co' || host === 'jobs.ashbyhq.com') && segments[0]) {
      company = segments[0].replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
    }
  }

  // 2e. Page title parsing.
  const title = clean(document.title || '');
  if (title && (!role || !company)) {
    let m = title.match(/^(.+?)\s+at\s+(.+?)(?:\s*[\|\-—–·•]|\s*$)/i);
    if (m) {
      if (!role) role = m[1].trim();
      if (!company) company = m[2].trim();
    }
    if (!role || !company) {
      m = title.match(/^([^:|]+?):\s*(.+?)(?:\s*[\|\-—–·•]|\s*$)/);
      if (m) {
        const left = m[1].trim();
        const right = m[2].trim();
        if (!company && left.length < right.length) company = left;
        if (!role) role = right;
      }
    }
    if (!role && !company) {
      m = title.match(/^(.+?)\s*[\|\-—–·•]\s*(.+?)$/);
      if (m) {
        const left = m[1].trim();
        const right = m[2].trim();
        if (left.length >= right.length) { role = left; company = right; }
        else { role = right; company = left; }
      }
    }
  }

  // 2f. h1 fallback for role.
  if (!role) {
    const h1 = document.querySelector('h1');
    const t = clean(h1?.textContent);
    if (t && t.length < 200) role = t;
  }

  // 2g. Last-resort: text analyzer over visible page text.
  if (!role || !company) {
    const fullText = clean(document.body?.innerText || '').slice(0, 10000);
    const r = analyzeText(fullText);
    if (!role && r.role) role = r.role;
    if (!company && r.company) company = r.company;
  }

  if (company) company = stripSuffix(company);
  if (role) role = stripSuffix(role);
  if (company && JOB_BOARD_NAMES.test(company)) company = '';

  return {
    url,
    company: company.slice(0, 200),
    role: role.slice(0, 300),
    fromSelection: false
  };
}

// ---------- component ----------

export default function StorePanel() {
  const [company, setCompany] = useState(() => readStored(STORE_KEYS.company) || '');
  const [role, setRole] = useState(() => readStored(STORE_KEYS.role) || '');
  const [url, setUrl] = useState(() => readStored(STORE_KEYS.url) || '');
  const [applications, setApplications] = useState([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState({ msg: '', kind: '' });

  useEffect(() => { refresh(); }, []);
  useEffect(() => { writeStored(STORE_KEYS.company, company); }, [company]);
  useEffect(() => { writeStored(STORE_KEYS.role, role); }, [role]);
  useEffect(() => { writeStored(STORE_KEYS.url, url); }, [url]);

  const allFilled = company.trim() && role.trim() && url.trim();
  const canApply = !busy && allFilled;

  async function refresh(force = false) {
    if (force) setBusy(true);
    try {
      const { apps, source, error } = await loadApplications({ force });
      setApplications(apps);
      if (error) {
        setStatus({ msg: `Sheet unreachable — showing cached. ${error}`, kind: 'error' });
      } else if (source === 'sheet') {
        setStatus({ msg: `Loaded ${apps.length} from sheet.`, kind: '' });
      }
    } catch (error) {
      setStatus({ msg: `Failed to load applications: ${error.message}`, kind: 'error' });
    } finally {
      if (force) setBusy(false);
    }
  }

  async function handleCheck() {
    if (!hasScripting || !hasTabs) {
      setStatus({ msg: 'Reading the active page needs the loaded extension.', kind: 'error' });
      return;
    }
    setBusy(true);
    setStatus({ msg: 'Reading current page…', kind: '' });
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error('No active tab.');

      const [{ result: pageData }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: extractJobInfo
      });
      if (!pageData) throw new Error('Could not analyze active page.');

      if (pageData.company) setCompany(pageData.company);
      if (pageData.role) setRole(pageData.role);
      setUrl(pageData.url || '');

      const found = [pageData.company && 'company', pageData.role && 'role'].filter(Boolean);
      const sourceLabel = pageData.fromSelection ? 'your selected text' : 'page content';
      setStatus({
        msg: found.length
          ? `Filled ${found.join(' and ')} from ${sourceLabel}.`
          : `No company/role detected from ${sourceLabel} — fill manually. URL set.`,
        kind: found.length ? 'success' : ''
      });
    } catch (error) {
      setStatus({ msg: error.message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function handleApplied() {
    if (!allFilled) {
      setStatus({ msg: 'Please fill company, role, and URL.', kind: 'error' });
      return;
    }
    setBusy(true);
    setStatus({ msg: SHEET_WEBHOOK ? 'Saving to sheet…' : 'Saving…', kind: '' });
    try {
      const apps = await addApplication({ company, role, url });
      setApplications(apps);
      setStatus({ msg: SHEET_WEBHOOK ? 'Saved to sheet.' : 'Saved.', kind: 'success' });
      setCompany('');
      setRole('');
      setUrl('');
    } catch (error) {
      setStatus({ msg: error.message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id) {
    if (!confirm('Delete this entry?')) return;
    setBusy(true);
    try {
      const apps = await deleteApplication(id);
      setApplications(apps);
      setStatus({ msg: SHEET_WEBHOOK ? 'Deleted from sheet.' : 'Deleted.', kind: 'success' });
    } catch (error) {
      setStatus({ msg: error.message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="autofill-panel" role="tabpanel">
      <div className="autofill-status-row">
        <p className={status.kind ? `autofill-status ${status.kind}` : 'autofill-status'}>
          {status.msg || ' '}
        </p>
      </div>

      <div className="autofill-fields">
        <label>Company<input value={company} onChange={(e) => setCompany(e.target.value)} /></label>
        <label>Role<input value={role} onChange={(e) => setRole(e.target.value)} /></label>
        <label>URL<input value={url} onChange={(e) => setUrl(e.target.value)} /></label>
      </div>

      <div className="autofill-actions">
        <button type="button" className="autofill-btn" onClick={handleCheck} disabled={busy}>
          <Search size={14} /> Check
        </button>
        <button type="button" className="autofill-btn primary" onClick={handleApplied} disabled={!canApply}>
          <CheckCircle2 size={14} /> Applied
        </button>
      </div>

      <div className="apps-list">
        <div className="apps-header">
          <h3>Saved applications ({applications.length})</h3>
          <button
            type="button"
            className="apps-refresh"
            onClick={() => refresh(true)}
            disabled={busy}
            aria-label="Refresh from sheet"
            title={SHEET_WEBHOOK ? 'Refresh from sheet' : 'Refresh'}
          >
            <RefreshCw size={12} />
          </button>
        </div>
        {applications.length === 0 ? (
          <p className="autofill-hint">
            {SHEET_WEBHOOK ? 'No rows in the sheet yet.' : 'No saved applications yet.'}
          </p>
        ) : (
          <ul>
            {applications.map((a) => {
              const canDelete = Boolean(a.id);
              return (
                <li key={a.id || `${a.date}-${a.company}-${a.role}`} className="apps-item">
                  <div className="apps-meta">
                    <strong className="apps-company">{a.company || '—'}</strong>
                    {a.role && <span className="apps-role"> · {a.role}</span>}
                  </div>
                  <div className="apps-sub">
                    <span>{formatRowTimestamp(a)}</span>
                    {a.url && (
                      <a className="apps-url" href={a.url} target="_blank" rel="noreferrer">{a.url}</a>
                    )}
                  </div>
                  <button
                    type="button"
                    className="apps-del"
                    onClick={() => canDelete && handleDelete(a.id)}
                    disabled={!canDelete || busy}
                    aria-label={canDelete ? 'Delete entry' : 'Cannot delete — row missing ID. Run backfillIds() in Apps Script.'}
                    title={canDelete ? 'Delete' : 'Cannot delete — row missing ID. Run backfillIds() in Apps Script editor.'}
                  >
                    <Trash2 size={12} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
