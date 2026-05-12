import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Sun, Moon } from 'lucide-react';
import JobAutoFillPanel from './JobAutoFillPanel.jsx';
import StorePanel from './StorePanel.jsx';
import './styles.css';

// ---------- constants ----------

const STORAGE_KEYS = {
  theme: 'cgs.theme',
  tab: 'cgs.activeTab'
};

const TABS = ['job-autofill', 'store'];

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

// ---------- initial state ----------

function initialTab() {
  const saved = readStored(STORAGE_KEYS.tab);
  return TABS.includes(saved) ? saved : 'job-autofill';
}

function initialTheme() {
  const saved = readStored(STORAGE_KEYS.theme);
  if (saved === 'light' || saved === 'dark') return saved;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark';
  return 'light';
}

// ---------- App ----------

function App() {
  const [activeTab, setActiveTab] = useState(initialTab);
  const [theme, setTheme] = useState(initialTheme);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    writeStored(STORAGE_KEYS.theme, theme);
  }, [theme]);

  useEffect(() => {
    writeStored(STORAGE_KEYS.tab, activeTab);
  }, [activeTab]);

  function toggleTheme() {
    setTheme((current) => (current === 'dark' ? 'light' : 'dark'));
  }

  return (
    <div className="app">
      <nav className="tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'job-autofill'}
          className={`tab ${activeTab === 'job-autofill' ? 'active' : ''}`}
          onClick={() => setActiveTab('job-autofill')}
        >
          Auto Fill
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'store'}
          className={`tab ${activeTab === 'store' ? 'active' : ''}`}
          onClick={() => setActiveTab('store')}
        >
          Store
        </button>
        <button
          type="button"
          className="theme-toggle tab-theme-toggle"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </nav>

      {activeTab === 'job-autofill' && (
        <div className="tab-panel">
          <JobAutoFillPanel />
        </div>
      )}

      {activeTab === 'store' && (
        <div className="tab-panel">
          <StorePanel />
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
