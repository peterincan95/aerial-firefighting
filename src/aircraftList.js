import { CONFIG } from './config.js';
import { COPY } from './strings.js';

// Running list of the aircraft in the air at the current playback time (top left). One row
// per callsign, tinted with its role colour; a row expands to show type, operator, altitude,
// ground speed and time since take-off, plus a pin that has the camera follow the aircraft.

const ICON_CARET = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l7 6-7 6z"/></svg>';
const ICON_PIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3h8v2l-1.5 1.5V11l3 3v2H13v5l-1 1-1-1v-5H5.5v-2l3-3V6.5L7 5z"/></svg>';

const M_TO_FT = 3.28084;
const MPS_TO_KT = 1.943844;
const SPEED_WINDOW = 30;            // s of track averaged for ground speed
const REFRESH_MS = 250;

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function formatDuration(s) {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}h${m}m` : `${m}m${sec}s`;
}

export function createAircraftList(root, { traces, tracks, roles, onPin }) {
  // Group tracks (sorties) by callsign, keeping each track's index into `tracks`
  const byCallsign = new Map();
  tracks.forEach((tr, i) => {
    if (!byCallsign.has(tr.callsign)) byCallsign.set(tr.callsign, []);
    byCallsign.get(tr.callsign).push(i);
  });
  const aircraft = [...byCallsign].map(([callsign, ids]) => {
    const first = tracks[ids[0]];
    return { callsign, ids, role: first.role, type: first.type, operator: first.operator };
  });

  // Index of the last fix with time <= t within a track
  function search(tr, t) {
    let lo = tr.start;
    let hi = tr.start + tr.count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (traces[mid * 4 + 3] <= t) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  // The track this aircraft is flying at time t (or null when on the ground)
  const activeTrack = (a, t) => {
    for (const i of a.ids) if (t >= tracks[i].tStart && t <= tracks[i].tEnd) return tracks[i];
    return null;
  };
  // Latest track started by time t, for following an aircraft after it lands
  const latestTrack = (a, t) => {
    let best = tracks[a.ids[0]];
    for (const i of a.ids) if (tracks[i].tStart <= t) best = tracks[i];
    return best;
  };

  // Interpolated position in world units (y in metres, before vertical exaggeration)
  function positionAt(tr, t, out) {
    const j = search(tr, t);
    const o = j * 4;
    const last = tr.start + tr.count - 1;
    if (j < last && t > traces[o + 3]) {
      const t0 = traces[o + 3];
      const t1 = traces[o + 7];
      const f = t1 > t0 ? Math.min((t - t0) / (t1 - t0), 1) : 0;
      out.x = traces[o] + (traces[o + 4] - traces[o]) * f;
      out.y = traces[o + 1] + (traces[o + 5] - traces[o + 1]) * f;
      out.z = traces[o + 2] + (traces[o + 6] - traces[o + 2]) * f;
    } else {
      out.x = traces[o]; out.y = traces[o + 1]; out.z = traces[o + 2];
    }
    return out;
  }

  const pa = { x: 0, y: 0, z: 0 };
  const pb = { x: 0, y: 0, z: 0 };
  function groundSpeed(tr, t) {
    const t0 = Math.max(tr.tStart, t - SPEED_WINDOW);
    if (t - t0 < 1) return 0;
    positionAt(tr, t0, pa);
    positionAt(tr, t, pb);
    return Math.hypot(pb.x - pa.x, pb.z - pa.z) / (t - t0);
  }

  // ---------- DOM ----------
  root.innerHTML = `
    <h2 class="ac-title" id="ac-title">${escapeHtml(COPY.aircraftListTitle)}</h2>
    <ul class="ac-legend"></ul>
    <ul class="ac-rows" aria-labelledby="ac-title"></ul>
  `;
  const list = root.querySelector('.ac-rows');
  const legend = root.querySelector('.ac-legend');

  // Legend of every role, whatever is flying. Roles that share a colour share an entry,
  // named by the shortest of them (e.g. the tanker classes all read as "Tanker").
  function renderLegend() {
    const byColour = new Map();
    roles.forEach((name, i) => {
      const colour = (CONFIG.roleColors[i] ?? '#888').toLowerCase();
      if (!byColour.has(colour)) byColour.set(colour, []);
      byColour.get(colour).push(name);
    });
    legend.innerHTML = [...byColour].map(([colour, names]) => {
      const label = names.reduce((a, b) => (b.length < a.length ? b : a));
      const title = names.length > 1 ? ` title="${escapeHtml(names.join(', '))}"` : '';
      return `<li style="--role:${colour}"${title}><span class="ac-swatch" aria-hidden="true"></span>${escapeHtml(label)}</li>`;
    }).join('');
  }
  renderLegend();
  const rows = new Map();          // callsign -> { li, details, values }
  let expanded = null;             // callsign
  let pinned = null;               // callsign
  let time = 0;

  function makeRow(a) {
    const li = document.createElement('li');
    // Slides in (see .ac-enter in style.css); the class goes once the animation has run
    li.className = 'ac-row ac-enter';
    li.addEventListener('animationend', () => li.classList.remove('ac-enter'), { once: true });
    const id = `ac-${a.callsign.replace(/[^\w-]/g, '_')}`;
    li.innerHTML = `
      <div class="ac-head">
        <button class="ac-toggle" type="button" aria-expanded="false" aria-controls="${id}">
          ${ICON_CARET}<span class="ac-callsign">${escapeHtml(a.callsign)}</span>
        </button>
        <button class="ac-pin" type="button" aria-pressed="false"
          aria-label="${escapeHtml(COPY.followLabel)} ${escapeHtml(a.callsign)}">${ICON_PIN}</button>
      </div>
      <div class="ac-details" id="${id}" hidden>
        <p><span>${escapeHtml(COPY.aircraftType)}</span> <b>${escapeHtml(a.type)}</b></p>
        <p><span>${escapeHtml(COPY.aircraftOperator)}</span> <b>${escapeHtml(a.operator)}</b></p>
        <div class="ac-stats">
          <p><span>${escapeHtml(COPY.aircraftAltitude)}</span> <b class="ac-alt"></b></p>
          <p><span>${escapeHtml(COPY.aircraftSpeed)}</span> <b class="ac-speed"></b></p>
          <p><span>${escapeHtml(COPY.aircraftFlightTime)}</span> <b class="ac-time"></b></p>
        </div>
      </div>
    `;
    li.querySelector('.ac-toggle').addEventListener('click', () => setExpanded(expanded === a.callsign ? null : a.callsign));
    li.querySelector('.ac-pin').addEventListener('click', () => setPinned(pinned === a.callsign ? null : a.callsign));
    const row = {
      a, li,
      toggle: li.querySelector('.ac-toggle'),
      pin: li.querySelector('.ac-pin'),
      details: li.querySelector('.ac-details'),
      alt: li.querySelector('.ac-alt'),
      speed: li.querySelector('.ac-speed'),
      flight: li.querySelector('.ac-time'),
    };
    applyColour(row);
    return row;
  }

  // Slide the row shut, then take it out (the timer covers an animation that never runs)
  function removeRow(row) {
    const { li } = row;
    li.style.setProperty('--ac-leave-from', `${li.offsetHeight}px`);
    li.classList.remove('ac-enter');
    li.classList.add('ac-leave');
    li.querySelectorAll('button').forEach((b) => { b.tabIndex = -1; });
    const done = () => li.remove();
    li.addEventListener('animationend', done, { once: true });
    setTimeout(done, 1000);
  }

  function applyColour(row) {
    row.li.style.setProperty('--role', CONFIG.roleColors[row.a.role] ?? '#888');
  }

  function setExpanded(callsign) {
    expanded = callsign;
    for (const [cs, row] of rows) {
      const open = cs === callsign;
      row.li.classList.toggle('open', open);
      row.toggle.setAttribute('aria-expanded', String(open));
      row.details.hidden = !open;
    }
    refreshValues();
  }

  function setPinned(callsign) {
    pinned = callsign;
    for (const [cs, row] of rows) {
      row.pin.setAttribute('aria-pressed', String(cs === callsign));
      row.li.classList.toggle('pinned', cs === callsign);
    }
    onPin?.(callsign);
  }

  function refreshValues() {
    const row = expanded && rows.get(expanded);
    if (!row) return;
    const tr = activeTrack(row.a, time) ?? latestTrack(row.a, time);
    positionAt(tr, time, pa);
    row.alt.textContent = `${Math.round(pa.y * M_TO_FT).toLocaleString(CONFIG.locale)}ft`;
    row.speed.textContent = `${Math.round(groundSpeed(tr, time) * MPS_TO_KT)}kt`;
    row.flight.textContent = formatDuration(time - tr.tStart);
  }

  // Rebuild the set of rows when the active aircraft change; keep existing rows (and their
  // focus) in place, and order by take-off time so new arrivals join at the bottom
  function refreshRows() {
    const active = [];
    for (const a of aircraft) {
      const tr = activeTrack(a, time);
      if (tr || a.callsign === pinned) active.push({ a, since: tr ? tr.tStart : -Infinity });
    }
    active.sort((p, q) => p.since - q.since || p.a.callsign.localeCompare(q.a.callsign));
    const keep = new Set(active.map((p) => p.a.callsign));
    for (const [cs, row] of rows) {
      if (!keep.has(cs)) { removeRow(row); rows.delete(cs); if (expanded === cs) expanded = null; }
    }
    // Rows that are sliding out stay in the list until they're gone; place live rows around them
    const live = (node) => { while (node && node.classList.contains('ac-leave')) node = node.nextSibling; return node; };
    let prev = null;
    for (const { a } of active) {
      let row = rows.get(a.callsign);
      if (!row) {
        row = makeRow(a);
        rows.set(a.callsign, row);
        row.pin.setAttribute('aria-pressed', String(a.callsign === pinned));
        row.li.classList.toggle('pinned', a.callsign === pinned);
      }
      const want = live(prev ? prev.nextSibling : list.firstChild);
      if (want !== row.li) list.insertBefore(row.li, want);
      prev = row.li;
    }
    root.classList.toggle('empty', rows.size === 0);
  }

  let last = 0;
  return {
    // Called every frame; the DOM is only touched a few times a second
    update(t, force = false) {
      time = t;
      const now = performance.now();
      if (!force && now - last < REFRESH_MS) return;
      last = now;
      refreshRows();
      refreshValues();
    },
    refreshColours() { for (const row of rows.values()) applyColour(row); renderLegend(); },
    unpin() { if (pinned) setPinned(null); },
    // Open an aircraft's details (from clicking it in the scene) and bring its row into view
    open(callsign) {
      this.update(time, true);
      const row = rows.get(callsign);
      if (!row) return;
      setExpanded(callsign);
      row.li.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    },
    pin(callsign) { if (rows.has(callsign) && pinned !== callsign) setPinned(callsign); },
    // After a jump in time: let go of a pinned aircraft that isn't flying at the new time.
    // (During playback a pinned aircraft that lands stays pinned and listed, camera on it.)
    seek(t) {
      if (pinned) {
        const a = aircraft.find((x) => x.callsign === pinned);
        if (a && !activeTrack(a, t)) setPinned(null);
      }
      this.update(t, true);
    },
    // World position of an aircraft at time t (y in metres, before exaggeration)
    positionOf(callsign, t, out) {
      const a = aircraft.find((x) => x.callsign === callsign);
      if (!a) return null;
      return positionAt(activeTrack(a, t) ?? latestTrack(a, t), t, out);
    },
    get pinned() { return pinned; },
  };
}
