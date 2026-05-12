import { useEffect, useState } from 'react';
import { Upload, Save, Wand2 } from 'lucide-react';
import {
  FIELD_IDS,
  readResumeText,
  parseResumeText,
  fillFormOnPage,
  loadProfile,
  saveProfile
} from './jobAutofill.js';

const EMPTY_PROFILE = FIELD_IDS.reduce((acc, id) => ({ ...acc, [id]: '' }), {});

const hasScripting = typeof chrome !== 'undefined' && chrome.scripting?.executeScript;

function statusKindClass(kind) {
  return kind ? `autofill-status ${kind}` : 'autofill-status';
}

export default function JobAutoFillPanel() {
  const [profile, setProfile] = useState(EMPTY_PROFILE);
  const [files, setFiles] = useState([]);
  const [parsedFlags, setParsedFlags] = useState([]);
  const [status, setStatus] = useState({ msg: '', kind: '' });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    loadProfile().then((saved) => {
      if (saved && Object.keys(saved).length > 0) {
        setProfile({ ...EMPTY_PROFILE, ...saved });
        setStatus({ msg: 'Loaded saved profile.', kind: 'success' });
      }
    });
  }, []);

  function updateField(id, value) {
    setProfile((current) => ({ ...current, [id]: value }));
  }

  async function handleFiles(event) {
    const selected = Array.from(event.target.files || []);
    if (!selected.length) return;
    setFiles(selected);
    setParsedFlags(new Array(selected.length).fill(null));
    setBusy(true);

    const flags = new Array(selected.length).fill(false);
    const texts = [];
    for (let i = 0; i < selected.length; i++) {
      setStatus({ msg: `Reading ${i + 1} of ${selected.length}: ${selected[i].name}`, kind: '' });
      try {
        texts.push(await readResumeText(selected[i]));
        flags[i] = true;
      } catch (error) {
        console.error(`Failed to read ${selected[i].name}:`, error);
      }
      setParsedFlags([...flags]);
    }

    if (!texts.length) {
      setStatus({ msg: "Couldn't read any of the selected files.", kind: 'error' });
      setBusy(false);
      return;
    }

    try {
      const parsed = parseResumeText(texts.join('\n\n'));
      setProfile((current) => ({ ...current, ...parsed }));
      const okCount = flags.filter(Boolean).length;
      const fieldCount = Object.keys(parsed).length;
      setStatus({
        msg: `Parsed ${fieldCount} field${fieldCount === 1 ? '' : 's'} from ${okCount} file${okCount === 1 ? '' : 's'}. Review and click Save.`,
        kind: 'success'
      });
    } catch (error) {
      console.error(error);
      setStatus({ msg: "Couldn't parse: " + (error?.message || error), kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function handleSave() {
    await saveProfile(profile);
    setStatus({ msg: 'Saved.', kind: 'success' });
  }

  async function handleFill() {
    if (!hasScripting) {
      setStatus({
        msg: 'Form filling only works when this is loaded as the unpacked Chrome extension.',
        kind: 'error'
      });
      return;
    }
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) {
        setStatus({ msg: 'No active tab.', kind: 'error' });
        return;
      }
      const [{ result }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: fillFormOnPage,
        args: [profile]
      });
      setStatus({
        msg: `Filled ${result} field${result === 1 ? '' : 's'} on the current page.`,
        kind: 'success'
      });
    } catch (error) {
      setStatus({ msg: 'Could not fill: ' + (error?.message || error), kind: 'error' });
    }
  }

  return (
    <section className="autofill-panel" role="tabpanel">
      <div className="autofill-status-row">
        <p className={statusKindClass(status.kind)}>{status.msg || ' '}</p>
      </div>

      <div className="autofill-upload">
        <label className="autofill-file-btn">
          <input type="file" accept=".pdf,.txt,.md" multiple onChange={handleFiles} disabled={busy} />
          <span><Upload size={14} /> Upload resume(s) — PDF / TXT / MD</span>
        </label>
        <p className="autofill-hint">
          Pick one or more files. Fields auto-populate; edit anything wrong, then Save.
        </p>
        {files.length > 0 && (
          <ul className="autofill-file-list">
            {files.map((f, i) => {
              const flag = parsedFlags[i];
              const cls = flag === true ? 'ok' : flag === false ? 'fail' : 'pending';
              return <li key={i} className={`autofill-file-item ${cls}`}>{f.name}</li>;
            })}
          </ul>
        )}
      </div>

      <div className="autofill-fields">
        <div className="autofill-row">
          <label>First name<input value={profile.firstName} onChange={(e) => updateField('firstName', e.target.value)} /></label>
          <label>Middle<input value={profile.middleName} onChange={(e) => updateField('middleName', e.target.value)} /></label>
          <label>Last name<input value={profile.lastName} onChange={(e) => updateField('lastName', e.target.value)} /></label>
        </div>
        <label>Email<input type="email" value={profile.email} onChange={(e) => updateField('email', e.target.value)} /></label>
        <div className="autofill-row">
          <label>Phone<input type="tel" value={profile.phone} onChange={(e) => updateField('phone', e.target.value)} /></label>
          <label>Phone Device Type
            <select value={profile.phoneDeviceType} onChange={(e) => updateField('phoneDeviceType', e.target.value)}>
              <option value="">--</option>
              <option value="Mobile">Mobile</option>
              <option value="Home">Home</option>
              <option value="Work">Work</option>
              <option value="Other">Other</option>
            </select>
          </label>
        </div>
        <label>Address<input value={profile.address1} onChange={(e) => updateField('address1', e.target.value)} /></label>
        <div className="autofill-row">
          <label>City<input value={profile.city} onChange={(e) => updateField('city', e.target.value)} /></label>
          <label>State<input value={profile.state} onChange={(e) => updateField('state', e.target.value)} /></label>
          <label>ZIP<input value={profile.zip} onChange={(e) => updateField('zip', e.target.value)} /></label>
        </div>
        <div className="autofill-row">
          <label>County<input value={profile.county} onChange={(e) => updateField('county', e.target.value)} /></label>
          <label>Country<input value={profile.country} onChange={(e) => updateField('country', e.target.value)} /></label>
        </div>
        <label>LinkedIn<input value={profile.linkedin} onChange={(e) => updateField('linkedin', e.target.value)} /></label>
        <label>GitHub<input value={profile.github} onChange={(e) => updateField('github', e.target.value)} /></label>
        <label>Portfolio / Website<input value={profile.portfolio} onChange={(e) => updateField('portfolio', e.target.value)} /></label>
        <label>Authorized to work?
          <select value={profile.workAuth} onChange={(e) => updateField('workAuth', e.target.value)}>
            <option value="">--</option>
            <option value="Yes">Yes</option>
            <option value="No">No</option>
          </select>
        </label>
        <label>Need sponsorship?
          <select value={profile.sponsorship} onChange={(e) => updateField('sponsorship', e.target.value)}>
            <option value="">--</option>
            <option value="No">No</option>
            <option value="Yes">Yes</option>
          </select>
        </label>
      </div>

      <div className="autofill-actions">
        <button type="button" className="autofill-btn" onClick={handleSave} disabled={busy}>
          <Save size={14} /> Save
        </button>
        <button type="button" className="autofill-btn primary" onClick={handleFill} disabled={busy}>
          <Wand2 size={14} /> Fill current page
        </button>
      </div>
    </section>
  );
}
