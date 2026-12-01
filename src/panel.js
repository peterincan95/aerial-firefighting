import { CONFIG } from './config.js';
import { PANEL_COPY } from './strings.js';

// Dev-only settings panel. Each control writes straight into CONFIG and the live scene, and
// "Copy settings" puts the current values on the clipboard as lines for config.js.
//
// groups: [{ id, title, controls: [...], readouts: [...] }] — each group is a collapsible
// section; which ones are open is remembered in this browser.
// controls:
//   slider    { key, label, min, max, step, apply(value), unit?, scale? }
//             min/max/step are in CONFIG units; the readout shows value × scale (default 1)
//             followed by unit, e.g. metres shown as km with scale 0.001, unit 'km'
//   dropdown  { key, label, options: [{ value, label }], apply(value) }
//   colour    { key, label, color: true, apply(value), index? }  — value is a '#rrggbb' string;
//             with index, the control edits CONFIG[key][index] (copied as one array)
// readouts:   { label, get() -> string }, refreshed a few times a second while open
const STORE_KEY = 'aerial-firefighting:panel-open';

function loadOpen() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch { return {}; }
}
function saveOpen(open) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(open)); } catch { /* not persisted */ }
}

// Decimal places needed to show a number like `step` exactly
const decimals = (x) => {
  const s = String(+Number(x).toFixed(6));
  return Math.max(0, (s.split('.')[1] || '').length);
};

export function createPanel(root, groups) {
  root.innerHTML = `
    <button class="panel-toggle" type="button" aria-expanded="true">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg>
      <span>${PANEL_COPY.panelTitle}</span>
    </button>
    <div class="panel-body"></div>
  `;
  const body = root.querySelector('.panel-body');
  const toggle = root.querySelector('.panel-toggle');
  toggle.addEventListener('click', () => {
    const open = root.classList.toggle('collapsed') === false;
    toggle.setAttribute('aria-expanded', String(open));
  });

  const open = loadOpen();
  const allControls = [];
  const readouts = [];

  for (const g of groups) {
    const section = document.createElement('section');
    section.className = 'panel-group';
    const bodyId = `panel-group-${g.id}`;
    section.innerHTML = `
      <h3 class="panel-group-title">
        <button type="button" aria-expanded="false" aria-controls="${bodyId}">
          <span>${g.title}</span>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
        </button>
      </h3>
      <div class="panel-group-body" id="${bodyId}"></div>
    `;
    const btn = section.querySelector('button');
    const groupBody = section.querySelector('.panel-group-body');
    const setOpen = (isOpen) => {
      section.classList.toggle('open', isOpen);
      btn.setAttribute('aria-expanded', String(isOpen));
      groupBody.hidden = !isOpen;
    };
    setOpen(!!open[g.id]);
    btn.addEventListener('click', () => {
      const isOpen = !section.classList.contains('open');
      setOpen(isOpen);
      open[g.id] = isOpen;
      saveOpen(open);
    });

    for (const c of g.controls || []) {
      allControls.push(c);
      groupBody.appendChild(c.options ? dropdown(c) : c.color ? colour(c) : slider(c));
    }
    for (const r of g.readouts || []) {
      const row = document.createElement('div');
      row.className = 'panel-row-head panel-readout';
      row.innerHTML = `<span>${r.label}</span><output></output>`;
      readouts.push({ out: row.querySelector('output'), get: r.get, section });
      groupBody.appendChild(row);
    }
    body.appendChild(section);
  }

  if (readouts.length) {
    const refresh = () => {
      for (const r of readouts) if (r.section.classList.contains('open')) r.out.textContent = r.get();
    };
    refresh();
    setInterval(refresh, 200);
  }

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'panel-copy';
  copyBtn.textContent = PANEL_COPY.copySettings;
  body.appendChild(copyBtn);

  let resetTimer;
  copyBtn.addEventListener('click', async () => {
    const seen = new Set();
    const text = allControls
      .filter((c) => !seen.has(c.key) && seen.add(c.key))
      .map((c) => {
        const v = CONFIG[c.key];
        if (Array.isArray(v)) return `  ${c.key}: [${v.map((x) => `'${x}'`).join(', ')}],`;
        if (c.options || c.color) return `  ${c.key}: '${v}',`;
        return `  ${c.key}: ${+v.toFixed(decimals(c.step))},`;
      })
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      copyBtn.textContent = PANEL_COPY.copied;
    } catch {
      window.prompt(PANEL_COPY.copySettings, text); // fallback where clipboard access is blocked
    }
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => { copyBtn.textContent = PANEL_COPY.copySettings; }, 1500);
  });
}

function dropdown(c) {
  const id = `ctl-${c.key}`;
  const row = document.createElement('div');
  row.className = 'panel-row';
  row.innerHTML = `
    <div class="panel-row-head"><label for="${id}">${c.label}</label></div>
    <select id="${id}" class="panel-select">
      ${c.options.map((o) => `<option value="${o.value}">${o.label}</option>`).join('')}
    </select>
  `;
  const select = row.querySelector('select');
  select.value = CONFIG[c.key];
  select.addEventListener('change', () => {
    CONFIG[c.key] = select.value;
    c.apply(select.value);
  });
  c.apply(CONFIG[c.key]);
  return row;
}

function colour(c) {
  const id = `ctl-${c.key}${c.index ?? ''}`;
  const get = () => (c.index === undefined ? CONFIG[c.key] : CONFIG[c.key][c.index]);
  const put = (v) => { if (c.index === undefined) CONFIG[c.key] = v; else CONFIG[c.key][c.index] = v; };
  const row = document.createElement('div');
  row.className = 'panel-row panel-colour';
  row.innerHTML = `
    <div class="panel-row-head">
      <label for="${id}">${c.label}</label>
      <span class="panel-colour-pick"><output for="${id}"></output><input id="${id}" type="color"></span>
    </div>
  `;
  const input = row.querySelector('input');
  const out = row.querySelector('output');
  const set = (v) => {
    put(v);
    out.textContent = v;
    c.apply(v);
  };
  input.value = get();
  set(get());
  input.addEventListener('input', () => set(input.value));
  return row;
}

function slider(c) {
  const id = `ctl-${c.key}`;
  const scale = c.scale ?? 1;
  const places = decimals(c.step * scale);
  const row = document.createElement('div');
  row.className = 'panel-row';
  row.innerHTML = `
    <div class="panel-row-head">
      <label for="${id}">${c.label}</label>
      <output for="${id}"></output>
    </div>
    <input id="${id}" type="range" min="${c.min}" max="${c.max}" step="${c.step}">
  `;
  const input = row.querySelector('input');
  const out = row.querySelector('output');
  const set = (v) => {
    CONFIG[c.key] = v;
    const shown = (v * scale).toFixed(places);
    out.textContent = c.unit ? `${shown}${c.unit === '°' || c.unit === '%' || c.unit === '×' ? '' : ' '}${c.unit}` : shown;
    input.style.setProperty('--progress', `${((v - c.min) / (c.max - c.min)) * 100}%`);
    c.apply(v);
  };
  input.value = CONFIG[c.key];
  set(CONFIG[c.key]);
  input.addEventListener('input', () => set(parseFloat(input.value)));
  return row;
}
