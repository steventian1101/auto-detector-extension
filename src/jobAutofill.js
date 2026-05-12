import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export const FIELD_IDS = [
  'firstName', 'middleName', 'lastName',
  'email', 'phone', 'phoneDeviceType',
  'address1', 'city', 'state', 'county', 'zip', 'country',
  'linkedin', 'github', 'portfolio',
  'workAuth', 'sponsorship'
];

export async function readResumeText(file) {
  if (file.name.toLowerCase().endsWith('.pdf')) {
    const buf = await file.arrayBuffer();
    const pdf = await pdfjs.getDocument({ data: buf }).promise;
    let text = '';
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const lines = [];
      let prevY = null;
      let lineBuf = [];
      for (const item of content.items) {
        const y = item.transform ? item.transform[5] : null;
        if (prevY !== null && y !== null && Math.abs(y - prevY) > 2) {
          if (lineBuf.length) lines.push(lineBuf.join(' ').replace(/\s+/g, ' ').trim());
          lineBuf = [];
        }
        if (item.str) lineBuf.push(item.str);
        prevY = y;
        if (item.hasEOL) {
          if (lineBuf.length) lines.push(lineBuf.join(' ').replace(/\s+/g, ' ').trim());
          lineBuf = [];
          prevY = null;
        }
      }
      if (lineBuf.length) lines.push(lineBuf.join(' ').replace(/\s+/g, ' ').trim());
      text += lines.filter(Boolean).join('\n') + '\n';
    }
    return text;
  }
  return await file.text();
}

export function parseResumeText(text) {
  const out = {};
  const STATES = 'AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY';

  const labels = {
    firstName: ['first\\s*name', 'given\\s*name', 'fname'],
    middleName: ['middle\\s*name', 'middle\\s*initial', 'mname'],
    lastName: ['last\\s*name', 'surname', 'family\\s*name', 'lname'],
    email: ['e[-\\s]?mail(?:\\s*address)?'],
    phone: ['phone(?:\\s*number)?', 'telephone', 'mobile(?:\\s*phone)?', 'cell(?:\\s*phone)?'],
    address1: ['street(?:\\s*address)?', 'address(?:\\s*line\\s*1)?', 'address\\s*1', 'address'],
    city: ['city', 'town'],
    state: ['state(?:\\s*\\/\\s*province)?', 'province', 'region'],
    county: ['county', 'borough', 'parish'],
    zip: ['zip(?:\\s*code)?', 'postal\\s*code', 'post\\s*code', 'zipcode', 'postcode'],
    country: ['country', 'nation'],
    linkedin: ['linkedin(?:\\s*(?:url|profile))?'],
    github: ['github(?:\\s*(?:url|profile))?'],
    portfolio: ['portfolio', 'personal\\s*(?:website|site)', 'website', 'homepage']
  };
  for (const [field, alts] of Object.entries(labels)) {
    const pat = new RegExp(`(?:^|\\n)\\s*(?:${alts.join('|')})\\s*[:\\-=]\\s*([^\\n]+)`, 'i');
    const m = text.match(pat);
    if (m && m[1].trim()) out[field] = m[1].trim();
  }

  if (!out.email) {
    const m = text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
    if (m) out.email = m[0];
  }
  if (!out.phone) {
    const m = text.match(/(\+?\d{1,2}[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/);
    if (m) out.phone = m[0].trim();
  }
  if (!out.linkedin) {
    const m = text.match(/(?:https?:\/\/)?(?:www\.)?linkedin\.com\/in\/[\w-]+/i);
    if (m) out.linkedin = m[0].startsWith('http') ? m[0] : 'https://' + m[0];
  }
  if (!out.github) {
    const m = text.match(/(?:https?:\/\/)?(?:www\.)?github\.com\/[\w-]+/i);
    if (m) out.github = m[0].startsWith('http') ? m[0] : 'https://' + m[0];
  }
  if (!out.portfolio) {
    const m = text.match(/https?:\/\/(?!(?:www\.)?(?:linkedin|github)\.com)[\w.-]+\.[a-z]{2,}(?:\/[\w./?#=&-]*)?/i);
    if (m) out.portfolio = m[0];
  }

  if (!out.firstName) {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const titleCase = (s) => s.toLowerCase().replace(/(^|[\s'-])([a-z])/g, (_, p, c) => p + c.toUpperCase());
    for (const line of lines.slice(0, 8)) {
      const head = line.split(/\s*[|•·]\s*/)[0].replace(/\s+/g, ' ').trim();
      if (!head || head.length > 60) continue;
      const titlePat = /^[A-Z][a-zA-Z'`-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-zA-Z'`-]+){1,2}$/;
      const upperPat = /^[A-Z][A-Z'`-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Z'`-]+){1,2}$/;
      let match = null;
      if (titlePat.test(head)) match = head;
      else if (upperPat.test(head)) match = titleCase(head);
      if (match) {
        const parts = match.split(/\s+/);
        out.firstName = parts[0];
        out.lastName = parts[parts.length - 1];
        if (parts.length === 3) out.middleName = parts[1];
        else if (parts.length === 4) out.middleName = parts[1] + ' ' + parts[2];
        break;
      }
    }
  }

  if (!out.city || !out.state || !out.zip) {
    const cityStateZip = text.match(new RegExp(`(?:^|[|\\n])\\s*([A-Z][a-zA-Z .'-]+?)\\s*,\\s*(${STATES})\\s+(\\d{5}(?:-\\d{4})?)\\b`, 'm'));
    if (cityStateZip) {
      if (!out.city) out.city = cityStateZip[1].trim();
      if (!out.state) out.state = cityStateZip[2];
      if (!out.zip) out.zip = cityStateZip[3];
    } else {
      const cityState = text.match(new RegExp(`(?:^|[|\\n])\\s*([A-Z][a-zA-Z .'-]+?)\\s*,\\s*(${STATES})\\b`, 'm'));
      if (cityState) {
        if (!out.city) out.city = cityState[1].trim();
        if (!out.state) out.state = cityState[2];
      }
    }
  }
  if (!out.zip) {
    const m = text.match(/\b\d{5}(?:-\d{4})?\b/);
    if (m) out.zip = m[0];
  }

  if (out.state && !out.country) out.country = 'United States';

  return out;
}

// Self-contained — runs in the target page's isolated world via chrome.scripting.executeScript.
export function fillFormOnPage(profile) {
  const fieldMap = {
    firstName: ['first_name', 'firstname', 'fname', 'given-name', 'first name', 'givenname'],
    middleName: ['middle_name', 'middlename', 'mname', 'additional-name', 'middle name', 'middle initial'],
    lastName: ['last_name', 'lastname', 'lname', 'family-name', 'surname', 'last name', 'familyname'],
    email: ['email', 'e-mail', 'email_address', 'email-address'],
    phone: ['phone', 'telephone', 'tel', 'mobile', 'phone_number', 'phone-number', 'phonenumber'],
    phoneDeviceType: ['phone_device_type', 'phone-device-type', 'phone_type', 'phone-type', 'phonetype', 'phone type', 'phone device type', 'device_type', 'device-type', 'device type'],
    address1: ['address1', 'address_1', 'street_address', 'street-address', 'address-line1', 'address line 1', 'street address', 'address'],
    city: ['city', 'address-level2', 'locality', 'town'],
    state: ['state', 'region', 'address-level1', 'province', 'state/province'],
    county: ['county', 'borough', 'parish', 'address-level3'],
    zip: ['zip', 'postal_code', 'postal-code', 'zipcode', 'postcode', 'postal code', 'zip code'],
    country: ['country', 'country_code', 'country-name'],
    linkedin: ['linkedin', 'linkedin_url', 'linkedin-url', 'linkedin profile'],
    github: ['github', 'github_url', 'github-url', 'github profile'],
    portfolio: ['website', 'portfolio', 'personal_website', 'personal-website', 'url', 'homepage'],
    fullName: ['full_name', 'fullname', 'full name', 'applicant_name', 'applicant name', 'your_name', 'your name', 'legal_name', 'legal name', 'candidate_name', 'candidate name', 'name'],
    workAuth: ['authorized to work', 'work_authorization', 'work authorization', 'legally authorized', 'eligible to work'],
    sponsorship: ['sponsorship', 'require_sponsorship', 'visa sponsorship', 'need sponsorship']
  };

  // For broad patterns (like fullName's bare "name"), exclude inputs whose
  // identifier hints they are something else.
  const fieldExcludes = {
    fullName: ['user', 'company', 'organization', 'display', 'nick', 'business', 'first', 'middle', 'last', 'family', 'given', 'sur', 'maiden', 'preferred', 'parent', 'reference', 'manager', 'supervisor', 'spouse', 'emergency', 'hostname', 'domain', 'product', 'project', 'school', 'college', 'university']
  };

  // Specific-to-generic order. Earlier fields claim their matching inputs first
  // so e.g. `address1`'s "address" pattern can't grab an `email_address` input,
  // and `fullName`'s "name" pattern can't grab a `first_name` input.
  const orderedKeys = [
    'phoneDeviceType', 'email', 'phone', 'linkedin', 'github', 'portfolio',
    'firstName', 'middleName', 'lastName',
    'fullName',
    'workAuth', 'sponsorship',
    'zip', 'county', 'country', 'state', 'city',
    'address1'
  ];

  const derived = {
    fullName: [profile.firstName, profile.lastName]
      .map((s) => (s || '').trim())
      .filter(Boolean)
      .join(' ')
      .trim()
  };

  function setNativeValue(el, value) {
    const proto = el.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : el.tagName === 'SELECT'
      ? window.HTMLSelectElement.prototype
      : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value); else el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
  }

  function selectOptionByText(selectEl, value) {
    const want = value.toLowerCase();
    for (const opt of selectEl.options) {
      const t = (opt.textContent || '').trim().toLowerCase();
      const v = (opt.value || '').toLowerCase();
      if (t === want || v === want || t.startsWith(want) || v.startsWith(want)) {
        selectEl.value = opt.value;
        selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }
    }
    return false;
  }

  function isFillable(el) {
    if (!el) return false;
    if (el.disabled || el.readOnly) return false;
    if (el.type === 'hidden' || el.type === 'submit' || el.type === 'button') return false;
    if (el.offsetParent === null && el.type !== 'hidden') return false;
    return true;
  }

  function elementSignature(el) {
    const parts = [
      el.name || '',
      el.id || '',
      el.getAttribute('autocomplete') || '',
      el.placeholder || '',
      el.getAttribute('aria-label') || ''
    ];
    if (el.id) {
      const lab = document.querySelector(`label[for="${el.id}"]`);
      if (lab) parts.push(lab.textContent || '');
    }
    const closestLabel = el.closest && el.closest('label');
    if (closestLabel) parts.push(closestLabel.textContent || '');
    return parts.join(' ').toLowerCase();
  }

  function findInputs(patterns, excludes = []) {
    const found = new Set();
    for (const p of patterns) {
      const safe = p.replace(/"/g, '\\"');
      const selectors = [
        `input[name*="${safe}" i]`,
        `input[id*="${safe}" i]`,
        `input[autocomplete="${safe}" i]`,
        `input[placeholder*="${safe}" i]`,
        `input[aria-label*="${safe}" i]`,
        `textarea[name*="${safe}" i]`,
        `textarea[id*="${safe}" i]`,
        `textarea[placeholder*="${safe}" i]`,
        `select[name*="${safe}" i]`,
        `select[id*="${safe}" i]`,
        `select[aria-label*="${safe}" i]`
      ];
      for (const sel of selectors) {
        try {
          document.querySelectorAll(sel).forEach((el) => {
            if (isFillable(el)) found.add(el);
          });
        } catch {}
      }
      for (const label of document.querySelectorAll('label')) {
        if ((label.textContent || '').toLowerCase().includes(p.toLowerCase())) {
          const id = label.getAttribute('for');
          let target = id ? document.getElementById(id) : label.querySelector('input, textarea, select');
          if (target && isFillable(target)) found.add(target);
        }
      }
    }
    if (!excludes.length) return [...found];
    return [...found].filter((el) => {
      const sig = elementSignature(el);
      return !excludes.some((ex) => sig.includes(ex.toLowerCase()));
    });
  }

  const claimed = new Set();
  let filled = 0;
  for (const key of orderedKeys) {
    if (!fieldMap[key]) continue;
    const value = derived[key] !== undefined ? derived[key] : profile[key];
    const elements = findInputs(fieldMap[key], fieldExcludes[key] || []);
    for (const el of elements) {
      if (claimed.has(el)) continue;
      claimed.add(el);
      if (!value) continue;
      if (el.value && el.value.trim()) continue;
      if (el.tagName === 'SELECT') {
        if (selectOptionByText(el, value)) filled++;
      } else {
        setNativeValue(el, value);
        filled++;
      }
    }
  }
  return filled;
}

const PROFILE_KEY = 'profile';
const hasChromeStorage = typeof chrome !== 'undefined' && chrome.storage?.local;

export async function loadProfile() {
  if (hasChromeStorage) {
    const data = await chrome.storage.local.get(PROFILE_KEY);
    return data[PROFILE_KEY] || {};
  }
  try {
    const stored = localStorage.getItem('cgs.profile');
    return stored ? JSON.parse(stored) : {};
  } catch { return {}; }
}

export async function saveProfile(profile) {
  if (hasChromeStorage) return chrome.storage.local.set({ [PROFILE_KEY]: profile });
  localStorage.setItem('cgs.profile', JSON.stringify(profile));
}
