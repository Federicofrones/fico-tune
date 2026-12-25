/* FICO TUNE — Suite Completa Ferrite / FICO 0.9.8 (Menú + 8 Secciones Funcionales)
 * Reutiliza la misma conexión BLE de FicoApp y mantiene DEMO / SIM FERRITE / BLE REAL sincronizados.
 */
(() => {
  'use strict';

  const FL = window.FerriteLink;
  const $ = (id) => document.getElementById(id);

  const MODULES = {
    hf:    { el: 'secHf',    title: 'HF · ONDA CORTA',     sub: 'SI4732 / VFO ANALÓGICO',      mask: FL.SUB.UI },
    slots: { el: 'secSlots', title: 'SLOTS A · B · C',     sub: 'VHF · UHF · AÉREA · FM',      mask: FL.SUB.STATE },
    zones: { el: 'secZones', title: 'ZONAS Y CANALES',     sub: 'MEMORIAS RT-950 PRO',         mask: FL.SUB.STATE },
    sats:  { el: 'secSats',  title: 'SATÉLITES',           sub: 'DOPPLER · TRANSPONDEDORES',   mask: FL.SUB.UI },
    aprs:  { el: 'secAprs',  title: 'APRS · PAQUETES',     sub: 'ESTACIONES · MENSAJES',       mask: FL.SUB.HEARD | FL.SUB.MSGS },
    gps:   { el: 'secGps',   title: 'GPS · RELOJ · WP',    sub: 'POSICIÓN · MAIDENHEAD',       mask: FL.SUB.STATE },
    tools: { el: 'secTools', title: 'HERRAMIENTAS',        sub: 'SCOPE · CONTADOR · ESCÁNER',  mask: FL.SUB.UI },
    log:   { el: 'secLog',   title: 'REGISTRO DE EVENTOS', sub: 'APRS · DTMF · SAME · GPS',    mask: FL.SUB.LOG },
    sys:   { el: 'secSys',   title: 'SISTEMA Y RADIO',     sub: 'FICO SYSTEM INFO · SEGURIDAD', mask: FL.SUB.STATE },
  };

  let activeMod = 'hf';
  let selSlot = 0;
  let targetZoneSlot = 0;
  let activeZoneFilter = 'ALL';
  let activeLogFilter = 'ALL';

  // Estado local (se alimenta de BLE real/Sim o de ejemplos claros en DEMO)
  const store = {
    radioState: null,
    zones: [],
    channels: [],
    presets: [],
    sats: [],
    satInfo: null,
    waypoints: [],
    heard: [],
    msgs: [],
    log: [],
    sysDiag: null,
    lastUi: null,
  };

  const DEMO_DATA = {
    radioState: {
      radio: { activeSlot: 0, batteryPct: 86, batteryMv: 7940, gpsState: 2, sats: 8, lat: -34.3375, lon: -56.7136 },
      slots: [
        { index: 0, letter: 'A', onChannel: true, channel: 0, zone: 0, freqHz: 146940000, mode: 'FM', power: 'MID', open: true, scanning: false, aprs: false, broadcast: false, muted: false, off: false, signalDbm: -88, name: 'CX1AA RPT' },
        { index: 1, letter: 'B', onChannel: false, channel: null, zone: null, freqHz: 118950000, mode: 'AM', power: 'LOW', open: false, scanning: false, aprs: false, broadcast: false, muted: false, off: false, signalDbm: null, name: 'VFO AÉREA' },
        { index: 2, letter: 'C', onChannel: false, channel: null, zone: null, freqHz: 144930000, mode: 'NFM', power: 'LOW', open: false, scanning: false, aprs: true, broadcast: false, muted: false, off: false, signalDbm: null, name: 'APRS UY' },
      ],
    },
    zones: [
      { idx: 0, name: 'San Jose VHF' },
      { idx: 1, name: 'Aviacion UY' },
      { idx: 2, name: 'UHF & Sat' },
      { idx: 3, name: 'HF Onda Corta' },
    ],
    channels: [
      { num: 0, zone: 0, freqHz: 146940000, name: 'CX1AA RPT', mode: 'FM', rxTone: '88.5 Hz', txTone: '88.5 Hz', offsetHz: -600000, rxOnly: false, isHf: false },
      { num: 1, zone: 0, freqHz: 146520000, name: 'VHF Llamada', mode: 'FM', rxTone: '', txTone: '', offsetHz: 0, rxOnly: false, isHf: false },
      { num: 2, zone: 1, freqHz: 118100000, name: 'SUMU Torre', mode: 'AM', rxTone: '', txTone: '', offsetHz: 0, rxOnly: true, isHf: false },
      { num: 3, zone: 2, freqHz: 437800000, name: 'ISS Downlink', mode: 'FM', rxTone: '', txTone: '67.0 Hz', offsetHz: 0, rxOnly: true, isHf: false },
      { num: 4, zone: 3, freqHz: 7105000, name: '40m Fonia UY', mode: 'LSB', rxTone: '', txTone: '', offsetHz: 0, rxOnly: true, isHf: true },
    ],
    presets: [
      { idx: 0, name: 'Banda Aerea', startHz: 118000000, endHz: 137000000, mode: 'AM' },
      { idx: 1, name: '2m Amateur', startHz: 144000000, endHz: 148000000, mode: 'FM' },
      { idx: 2, name: 'Marino VHF', startHz: 156000000, endHz: 158000000, mode: 'FM' },
    ],
    sats: [
      { idx: 0, norad: 25544, name: 'ISS (ZARYA)', status: 'Activo', tps: [{ upHz: 145990000, downHz: 437800000, toneHz: 67.0, armHz: 0, kind: 'Voz' }] },
      { idx: 1, norad: 27607, name: 'SO-50', status: 'Activo', tps: [{ upHz: 145850000, downHz: 436795000, toneHz: 67.0, armHz: 74.4, kind: 'Voz' }] },
      { idx: 2, norad: 43017, name: 'AO-91', status: 'Activo', tps: [{ upHz: 435250000, downHz: 145960000, toneHz: 67.0, armHz: 0, kind: 'Voz' }] },
    ],
    waypoints: [
      { idx: 0, name: 'QTH San Jose', lat: -34.3375, lon: -56.7136, source: 'Marcado' },
      { idx: 1, name: 'Cerro MVD RPT', lat: -34.8883, lon: -56.2598, source: 'Enlace' },
    ],
    heard: [
      { call: 'CX1AA-10', sym: '#', agoS: 140, times: 12, lat: -34.9011, lon: -56.1645, via: 'WIDE1-1*', comment: 'IGate Montevideo 144.930 (DEMO)' },
      { call: 'CX2SA-1', sym: '>', agoS: 420, times: 4, lat: -34.4610, lon: -56.4020, via: 'WIDE2-1', comment: 'Movil Ruta 1 (DEMO)' },
    ],
    msgs: [
      { inbound: true, state: 'No leído', agoS: 210, peer: 'CX1AA-10', text: '73 Fico! Mensaje de demostración local' },
      { inbound: false, state: 'Confirmado', agoS: 540, peer: 'CX2SA-1', text: 'QSL desde San Jose GF15pp (DEMO)' },
    ],
    log: [
      { seq: 104, agoS: 95, source: 'APRS', slot: 'C', freqHz: 144930000, name: 'CX1AA-10', text: 'Beacon Montevideo (DEMO)' },
      { seq: 103, agoS: 340, source: 'DTMF', slot: 'A', freqHz: 146940000, name: 'DTMF', text: '101# (DEMO)' },
      { seq: 102, agoS: 890, source: 'GPS', slot: 'A', freqHz: 0, name: 'GPS Fix', text: '3D Fix 8 sats GF15pp (DEMO)' },
    ],
  };

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmtMhz = (hz) => hz ? `${(hz / 1e6).toFixed(5)} MHz` : '—';
  const fmtAgo = (s) => s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`;

  function haversineKm(lat1, lon1, lat2, lon2) {
    if ([lat1, lon1, lat2, lon2].some((v) => v === null || !Number.isFinite(v))) return null;
    const R = 6371, rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function getApp() { return window.FicoApp; }
  function getAdapter() { return getApp() ? getApp().adapter : null; }
  function isConnected() { const a = getAdapter(); return !!(a && a.connected); }

  // ---- Menú principal y cambio de sección ----
  function toggleMenu(force) {
    const menu = $('moduleMenu');
    const open = typeof force === 'boolean' ? force : menu.hidden;
    menu.hidden = !open;
    $('btnMenu').classList.toggle('active', open);
    $('btnMenu').setAttribute('aria-expanded', String(open));
  }

  $('btnMenu').onclick = () => toggleMenu();

  async function selectModule(modId, autoLoad = true) {
    if (!MODULES[modId]) return;
    activeMod = modId;
    toggleMenu(false);
    Object.entries(MODULES).forEach(([k, m]) => {
      $(m.el).hidden = k !== modId;
    });
    $('moduleMenu').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.mod === modId));
    $('modTitle').textContent = MODULES[modId].title;
    $('modSub').textContent = MODULES[modId].sub;
    window.scrollTo(0, 0);

    const ad = getAdapter();
    renderActiveModule();
    if (ad && ad.connected) {
      ad.setSubscriptionMask(MODULES[modId].mask).catch(() => {});
      if (autoLoad) await refreshActiveModule();
    }
  }

  $('moduleMenu').querySelectorAll('button').forEach((b) => {
    b.onclick = () => selectModule(b.dataset.mod);
  });

  async function refreshActiveModule() {
    if (!isConnected()) { renderActiveModule(); return; }
    const ad = getAdapter();
    try {
      if (activeMod === 'hf') {
        if (!store.lastUi || !store.lastUi.screen || store.lastUi.screen.id !== 'Hf') {
          await ad.openMenuPath(['MENU', '0', '3', '3']);
        }
      } else if (activeMod === 'slots') {
        await ad.refreshState();
      } else if (activeMod === 'zones') {
        const [zones, channels] = await Promise.all([ad.loadZones(), ad.loadChannels(160)]);
        store.zones = zones; store.channels = channels;
      } else if (activeMod === 'sats') {
        const { sats, info } = await ad.loadSatellites();
        store.sats = sats; store.satInfo = info;
      } else if (activeMod === 'aprs') {
        const { heard, msgs } = await ad.loadAprs();
        store.heard = heard; store.msgs = msgs;
      } else if (activeMod === 'gps') {
        const [st, clk, wps] = await Promise.all([
          ad.refreshState(),
          ad.readClock().catch(() => null),
          ad.loadWaypoints().catch(() => []),
        ]);
        if (st) store.radioState = st;
        store.clock = clk;
        store.waypoints = wps;
      } else if (activeMod === 'tools') {
        store.presets = await ad.loadPresets().catch(() => []);
      } else if (activeMod === 'log') {
        store.log = await ad.loadLog(35);
      } else if (activeMod === 'sys') {
        store.sysDiag = await ad.loadSystemDiagnostics();
      }
    } catch (err) {
      console.warn('Error cargando módulo', activeMod, err);
    }
    renderActiveModule();
  }

  function renderActiveModule() {
    if (activeMod === 'slots') renderSlots();
    else if (activeMod === 'zones') renderZones();
    else if (activeMod === 'sats') renderSats();
    else if (activeMod === 'aprs') renderAprs();
    else if (activeMod === 'gps') renderGps();
    else if (activeMod === 'tools') renderTools();
    else if (activeMod === 'log') renderLog();
    else if (activeMod === 'sys') renderSys();
  }

  // ---- 2. RENDER & CONTROLES SLOTS A·B·C ----
  function currentState() { return isConnected() && store.radioState ? store.radioState : DEMO_DATA.radioState; }

  function renderSlots() {
    const st = currentState();
    const wrap = $('slotCards');
    wrap.innerHTML = st.slots.map((s) => {
      const active = s.index === selSlot;
      const pct = s.signalDbm !== null ? Math.max(4, Math.min(100, Math.round((s.signalDbm + 127) * 100 / 80))) : 0;
      const badges = [
        s.index === st.radio.activeSlot ? '<span class="badge on">ACTIVO</span>' : '',
        s.scanning ? '<span class="badge on">SCAN</span>' : '',
        s.aprs ? '<span class="badge">APRS</span>' : '',
        s.broadcast ? '<span class="badge">FM RDS</span>' : '',
        s.muted ? '<span class="badge warn">MUTE</span>' : '',
        s.off ? '<span class="badge warn">OFF</span>' : '',
      ].filter(Boolean).join(' ');
      const chTag = s.onChannel && s.channel !== null ? `CH ${String(s.channel + 1).padStart(3, '0')}` : 'VFO';
      const sigTxt = s.signalDbm !== null ? `${s.signalDbm} dBm` : (s.open ? 'RX' : 'IDLE');
      const f = (s.freqHz / 1e6).toFixed(6).split('.');
      return `<div class="screen slotcard${active ? ' sel' : ''}" data-slot="${s.index}">
        <div class="row"><span>SLOT ${s.letter} · ${chTag}</span><span>${esc(s.mode)} · ${esc(s.power)} · ${sigTxt}</span></div>
        <div class="sfreq">${f[0]}.${f[1].slice(0, 3)}<span class="fine">${f[1].slice(3)}</span><span style="font-size:10px"> MHz</span></div>
        <div class="row"><span>${esc(s.name || (s.onChannel ? 'Canal' : 'Libre'))}</span><span>${badges}</span></div>
        <div class="sbar"><i style="width:${pct}%"></i></div>
      </div>`;
    }).join('');
    wrap.querySelectorAll('.slotcard').forEach((el) => {
      el.onclick = () => { selSlot = +el.dataset.slot; renderSlots(); };
    });
    $('slotCtrlName').textContent = 'ABC'[selSlot];
    const cur = st.slots[selSlot];
    if (cur) $('slotFreqInput').placeholder = `MHz · actual ${(cur.freqHz / 1e6).toFixed(4)}`;
  }

  $('secSlots').querySelectorAll('[data-slop]').forEach((b) => {
    b.onclick = async () => {
      const op = b.dataset.slop, v = +b.dataset.v;
      if (!isConnected()) {
        const s = DEMO_DATA.radioState.slots[selSlot];
        if (op === 'step') s.freqHz = Math.max(64000000, s.freqHz + v * 12500);
        else if (op === 'group') s.freqHz = Math.max(64000000, s.freqHz + v * 1000000);
        else if (op === 'mode') s.mode = ['FM', 'NFM', 'AM'][v] || 'FM';
        else if (op === 'active') DEMO_DATA.radioState.radio.activeSlot = selSlot;
        else if (op === 'scan') s.scanning = !s.scanning;
        else if (op === 'quiet') { s.muted = v === 1; s.off = v === 2; }
        renderSlots();
        return;
      }
      const ad = getAdapter();
      if (op === 'step') await ad.tuneSlot(selSlot, FL.TUNE_OP.STEP, v);
      else if (op === 'group') await ad.tuneSlot(selSlot, FL.TUNE_OP.GROUP, v);
      else if (op === 'mode') await ad.setSlot(selSlot, { modeId: v });
      else if (op === 'active') await ad.setSlot(selSlot, { active: true });
      else if (op === 'scan') {
        const cur = currentState().slots[selSlot];
        await ad.tuneSlot(selSlot, FL.TUNE_OP.SCAN, cur && cur.scanning ? 0 : 1);
      } else if (op === 'quiet') await ad.tuneSlot(selSlot, FL.TUNE_OP.QUIET, v);
      renderSlots();
    };
  });

  $('slotFreqForm').onsubmit = async (e) => {
    e.preventDefault();
    const raw = $('slotFreqInput').value.trim().replace(',', '.');
    const mhz = parseFloat(raw);
    if (!Number.isFinite(mhz) || mhz < 18 || mhz > 1300) { $('slotFreqInput').classList.add('bad'); return; }
    $('slotFreqInput').classList.remove('bad');
    const hz = Math.round(mhz * 1e6);
    $('slotFreqInput').value = '';
    if (!isConnected()) {
      const s = DEMO_DATA.radioState.slots[selSlot];
      s.onChannel = false; s.freqHz = hz; s.name = 'VFO';
      renderSlots(); return;
    }
    await getAdapter().setSlot(selSlot, { vfo: true, freqHz: hz, active: true });
    renderSlots();
  };
  $('btnRefreshSlots').onclick = () => refreshActiveModule();

  // ---- 3. ZONAS Y CANALES ----
  function renderZones() {
    const zones = isConnected() ? store.zones : DEMO_DATA.zones;
    const channels = isConnected() ? store.channels : DEMO_DATA.channels;
    $('zoneCount').textContent = `${zones.length} ZONAS · ${channels.length} CH`;

    const chips = $('zoneChips');
    chips.innerHTML = `<button type="button" data-zid="ALL" class="${activeZoneFilter === 'ALL' ? 'active' : ''}">TODAS</button>` +
      zones.map((z) => `<button type="button" data-zid="${z.idx}" class="${String(activeZoneFilter) === String(z.idx) ? 'active' : ''}">${esc(z.name)}</button>`).join('');
    chips.querySelectorAll('button').forEach((b) => {
      b.onclick = () => { activeZoneFilter = b.dataset.zid; renderZones(); };
    });

    const q = $('zoneSearch').value.trim().toLowerCase();
    const filtered = channels.filter((c) => {
      if (activeZoneFilter !== 'ALL' && String(c.zone) !== String(activeZoneFilter)) return false;
      if (!q) return true;
      return c.name.toLowerCase().includes(q) || (c.freqHz / 1e6).toFixed(5).includes(q) || String(c.num + 1).includes(q);
    });

    const list = $('chanList');
    if (!filtered.length) {
      list.innerHTML = '<div class="empty">Sin canales en este filtro. Pulsa LEER RADIO para cargarlos.</div>';
      return;
    }
    list.innerHTML = filtered.slice(0, 80).map((c) => {
      const tags = [c.mode, c.txTone ? `TX ${c.txTone}` : '', c.rxOnly ? 'RX ONLY' : '', c.isHf ? 'HF' : ''].filter(Boolean).join(' · ');
      return `<div class="iitem">
        <div class="iitem-main">
          <div class="iitem-title">#${String(c.num + 1).padStart(3, '0')} ${esc(c.name || 'Sin nombre')}</div>
          <div class="iitem-sub">${esc(tags)}</div>
        </div>
        <div class="iitem-freq">${(c.freqHz / 1e6).toFixed(4)}</div>
        <button type="button" class="mini" data-goch="${c.num}" data-hf="${c.isHf ? 1 : 0}" data-freq="${c.freqHz}" data-mode="${c.mode}">IR</button>
      </div>`;
    }).join('');
    list.querySelectorAll('[data-goch]').forEach((b) => {
      b.onclick = async () => {
        const chNum = +b.dataset.goch, isHf = b.dataset.hf === '1';
        const fHz = +b.dataset.freq, m = b.dataset.mode;
        if (isHf) {
          await selectModule('hf', false);
          getApp().tuneDirectFromExternal(fHz, m);
          return;
        }
        if (isConnected()) {
          await getAdapter().tuneSlot(targetZoneSlot, FL.TUNE_OP.CHANNEL, chNum);
          selSlot = targetZoneSlot;
          await selectModule('slots', true);
        } else {
          const s = DEMO_DATA.radioState.slots[targetZoneSlot];
          s.onChannel = true; s.channel = chNum; s.freqHz = fHz; s.mode = m;
          s.name = channels.find((x) => x.num === chNum)?.name || '';
          selSlot = targetZoneSlot;
          selectModule('slots', false);
        }
      };
    });
  }

  $('zoneTargetSlot').querySelectorAll('[data-zslot]').forEach((b) => {
    b.onclick = () => {
      targetZoneSlot = +b.dataset.zslot;
      $('zoneTargetSlot').querySelectorAll('[data-zslot]').forEach((x) => x.classList.toggle('active', x === b));
    };
  });
  $('zoneSearch').oninput = () => renderZones();
  $('btnZoneClear').onclick = () => { $('zoneSearch').value = ''; renderZones(); };
  $('btnReloadZones').onclick = () => refreshActiveModule();

  // ---- 4. SATÉLITES ----
  function renderSats() {
    const ui = store.lastUi;
    const sats = isConnected() ? store.sats : DEMO_DATA.sats;
    if (ui && ui.pass) {
      $('satScrTitle').textContent = `PASE ACTIVO · ${ui.pass.name}`;
      $('satStateBadge').textContent = ui.pass.up_now ? 'SOBRE HORIZONTE' : `MAX ${ui.pass.max || 0}°`;
      $('satMainReadout').textContent = `DN ${ui.pass.down} MHz`;
      $('satSubLeft').textContent = `UP ${ui.pass.up} MHz`;
      $('satSubRight').textContent = `TONO ${ui.pass.tone} · TRIM ${ui.pass.trim || 0} Hz`;
    } else if (ui && ui.sat) {
      $('satScrTitle').textContent = `SATÉLITES · ${String(ui.sat.state || '').toUpperCase()}`;
      $('satStateBadge').textContent = `${ui.sat.passes || 0} PASES`;
      $('satMainReadout').textContent = ui.sat.state === 'no-clock' ? 'FALTA RELOJ UTC' : ui.sat.state === 'no-position' ? 'FALTA POSICIÓN GPS' : `${ui.sat.passes || 0} PASES LISTOS`;
      $('satSubLeft').textContent = `ALARMA ${ui.sat.alarm || 0} min`;
      $('satSubRight').textContent = `CALC ${ui.sat.done || 0}/${ui.sat.all || 0}`;
    } else {
      $('satScrTitle').textContent = 'SATÉLITES · MENU 0 3 6';
      $('satStateBadge').textContent = isConnected() ? 'LISTO' : 'DEMO';
      $('satMainReadout').textContent = 'PULSA ABRIR SAT';
      $('satSubLeft').textContent = 'DOPPLER EN VIVO';
      $('satSubRight').textContent = 'SINCRONIZA RELOJ EN GPS';
    }

    const passWrap = $('satPassList');
    if (ui && ui.screen && ui.screen.id === 'SatList' && ui.rows.length) {
      passWrap.innerHTML = ui.rows.map((r) => `<div class="iitem${r.sel ? ' sel' : ''}">
        <div class="iitem-main"><div class="iitem-title">${esc(r.name)}</div></div>
        <div class="iitem-freq" style="font-size:11px">${esc(r.value)}</div>
      </div>`).join('');
    } else {
      passWrap.innerHTML = '<div class="empty">Pulsa ABRIR SAT para ver los pases calculados en tiempo real por la radio.</div>';
    }

    $('satMeta').textContent = store.satInfo && store.satInfo.declDeg !== null ? `· DECL ${store.satInfo.declDeg.toFixed(1)}°` : '';
    const cat = $('satCatalogList');
    cat.innerHTML = sats.length ? sats.map((s) => {
      const tps = s.tps.map((t) => `${t.kind}: DN ${(t.downHz / 1e6).toFixed(3)} / UP ${t.upHz ? (t.upHz / 1e6).toFixed(3) : 'RX'}${t.toneHz ? ` (${t.toneHz}Hz)` : ''}`).join(' · ');
      return `<div class="iitem"><div class="iitem-main">
        <div class="iitem-title">${esc(s.name)} <span class="badge">#${s.norad}</span></div>
        <div class="iitem-sub">${esc(tps || 'Sin transpondedores')}</div>
      </div><span class="badge on">${esc(s.status)}</span></div>`;
    }).join('') : '<div class="empty">Sin satélites cargados en la radio (usa Ferrite Console para cargar TLEs).</div>';
  }

  $('btnOpenSat').onclick = async () => { if (isConnected()) { await getAdapter().openMenuPath(['MENU', '0', '3', '6']); renderSats(); } };
  $('btnReloadSats').onclick = () => refreshActiveModule();
  $('secSats').querySelectorAll('[data-satkey]').forEach((b) => {
    b.onclick = async () => { if (isConnected()) { await getAdapter().sendKey(b.dataset.satkey); renderSats(); } };
  });
  $('secSats').querySelectorAll('[data-satknob]').forEach((b) => {
    b.onclick = async () => { if (isConnected()) { await getAdapter().sendKnob(+b.dataset.satknob); renderSats(); } };
  });

  // ---- 5. APRS ----
  let aprsSubTab = 'heard';
  $('aprsTabs').querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      aprsSubTab = b.dataset.atab;
      $('aprsTabs').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
      $('aprsHeardPane').hidden = aprsSubTab !== 'heard';
      $('aprsMsgsPane').hidden = aprsSubTab !== 'msgs';
      $('aprsTxPane').hidden = aprsSubTab !== 'tx';
      renderAprs();
    };
  });

  function renderAprs() {
    const heard = isConnected() ? store.heard : DEMO_DATA.heard;
    const msgs = isConnected() ? store.msgs : DEMO_DATA.msgs;
    $('aprsHeardList').innerHTML = heard.length ? heard.map((h) => {
      const grid = h.lat !== null ? FL.toMaidenhead(h.lat, h.lon) : '';
      return `<div class="iitem"><div class="iitem-main">
        <div class="iitem-title">${esc(h.call)} <span class="badge">×${h.times}</span> ${grid ? `<span class="badge on">${grid}</span>` : ''}</div>
        <div class="iitem-sub">${esc(h.comment || 'Sin comentario')}${h.via ? ` · vía ${esc(h.via)}` : ''}</div>
      </div><div class="iitem-freq" style="font-size:11px">${fmtAgo(h.agoS)}</div></div>`;
    }).join('') : '<div class="empty">Ninguna estación APRS escuchada todavía.</div>';

    $('aprsMsgsList').innerHTML = msgs.length ? msgs.map((m) => `<div class="iitem"><div class="iitem-main">
      <div class="iitem-title">${m.inbound ? '← DE' : '→ A'} ${esc(m.peer)} <span class="badge">${esc(m.state)}</span></div>
      <div class="iitem-sub">${esc(m.text)}</div>
    </div><div class="iitem-freq" style="font-size:10px">${fmtAgo(m.agoS)}</div></div>`).join('')
      : '<div class="empty">Sin mensajes APRS en memoria.</div>';

    const ad = getAdapter();
    const unlocked = !!(ad && ad.txUnlocked);
    $('aprsTxLockNote').className = unlocked ? 'note' : 'note warn';
    $('aprsTxLockNote').textContent = unlocked
      ? 'APRS TX AUTORIZADO: los envíos manuales salen al aire si APRS está activo en la radio.'
      : 'CANDADO RX-ONLY ACTIVO: desbloquéalo en SISTEMA para autorizar baliza o mensajes APRS manuales.';
    $('btnAprsSend').disabled = !unlocked;
    $('btnAprsBeacon').disabled = !unlocked;
  }

  $('btnReloadAprs').onclick = $('btnReloadMsgs').onclick = () => refreshActiveModule();
  $('aprsSendForm').onsubmit = async (e) => {
    e.preventDefault();
    const to = $('aprsTo').value.trim().toUpperCase(), txt = $('aprsText').value.trim();
    if (!to || !txt) return;
    $('aprsTxStatus').hidden = false;
    if (!isConnected()) {
      DEMO_DATA.msgs.unshift({ inbound: false, state: 'Pendiente (DEMO)', agoS: 0, peer: to, text: txt });
      $('aprsTxStatus').textContent = `Mensaje simulado en cola hacia ${to}.`;
      $('aprsText').value = '';
      renderAprs(); return;
    }
    try {
      await getAdapter().sendAprsMsg(to, txt);
      $('aprsTxStatus').textContent = `Mensaje enviado a la cola de la radio hacia ${to}.`;
      $('aprsText').value = '';
      await refreshActiveModule();
    } catch (err) {
      $('aprsTxStatus').textContent = `Rechazado: ${err.message}`;
    }
  };
  $('btnAprsBeacon').onclick = async () => {
    $('aprsTxStatus').hidden = false;
    if (!isConnected()) { $('aprsTxStatus').textContent = 'Baliza simulada (modo DEMO).'; return; }
    try {
      await getAdapter().sendAprsBeacon();
      $('aprsTxStatus').textContent = 'Baliza APRS disparada en la radio.';
    } catch (err) {
      $('aprsTxStatus').textContent = `No enviada: ${err.message}`;
    }
  };

  // ---- 6. GPS, RELOJ Y WAYPOINTS ----
  function renderGps() {
    const st = currentState().radio;
    const wps = isConnected() ? store.waypoints : DEMO_DATA.waypoints;
    const fixTxt = ['GPS OFF', 'BUSCANDO SATÉLITES', 'GPS FIX 3D'][st.gpsState] || 'GPS';
    $('gpsFixBadge').textContent = fixTxt;
    $('gpsSatsBadge').textContent = `${st.sats || 0} SATS`;
    $('gpsGrid').textContent = FL.toMaidenhead(st.lat, st.lon);
    $('gpsCoords').textContent = st.lat !== null ? `${st.lat.toFixed(5)}, ${st.lon.toFixed(5)}` : 'SIN POSICIÓN';
    if (store.clock && store.clock.utc) {
      $('gpsClock').textContent = 'UTC ' + new Date(store.clock.utc * 1000).toISOString().slice(11, 19);
    } else {
      $('gpsClock').textContent = 'UTC ' + new Date().toISOString().slice(11, 19);
    }
    $('wpList').innerHTML = wps.length ? wps.map((w) => {
      const km = haversineKm(st.lat, st.lon, w.lat, w.lon);
      return `<div class="iitem"><div class="iitem-main">
        <div class="iitem-title">${esc(w.name)} <span class="badge">${esc(w.source)}</span></div>
        <div class="iitem-sub">${w.lat.toFixed(4)}, ${w.lon.toFixed(4)} · ${FL.toMaidenhead(w.lat, w.lon)}</div>
      </div><div class="iitem-freq" style="font-size:11px">${km !== null ? km.toFixed(1) + ' km' : '—'}</div></div>`;
    }).join('') : '<div class="empty">Sin waypoints guardados en la radio.</div>';
  }

  $('btnSyncClock').onclick = async () => {
    if (!isConnected()) { $('gpsNote').textContent = 'Reloj UTC sincronizado en modo DEMO.'; renderGps(); return; }
    try {
      store.clock = await getAdapter().syncClockNow();
      $('gpsNote').textContent = `Reloj UTC de la radio sincronizado (${new Date(store.clock.utc * 1000).toISOString().slice(11, 19)} UTC).`;
      renderGps();
    } catch (err) { $('gpsNote').textContent = `Error reloj: ${err.message}`; }
  };

  $('btnSendGps').onclick = () => {
    if (!navigator.geolocation) { $('gpsNote').textContent = 'Este navegador no soporta geolocalización.'; return; }
    $('gpsNote').textContent = 'Obteniendo GPS del teléfono…';
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const { latitude, longitude, altitude, accuracy } = pos.coords;
      if (!isConnected()) {
        DEMO_DATA.radioState.radio.lat = latitude; DEMO_DATA.radioState.radio.lon = longitude;
        $('gpsNote').textContent = `Posición capturada (DEMO): ${FL.toMaidenhead(latitude, longitude)} (±${Math.round(accuracy)} m).`;
        renderGps(); return;
      }
      try {
        await getAdapter().sendPhoneGps(latitude, longitude, altitude, accuracy);
        $('gpsNote').textContent = `Posición enviada a la radio (solo uso local): ${FL.toMaidenhead(latitude, longitude)} (±${Math.round(accuracy)} m).`;
        renderGps();
      } catch (err) { $('gpsNote').textContent = `Error GPS: ${err.message}`; }
    }, (err) => { $('gpsNote').textContent = `Permiso GPS denegado o no disponible (${err.message}).`; }, { enableHighAccuracy: true, timeout: 10000 });
  };
  $('btnReloadWp').onclick = () => refreshActiveModule();

  // ---- 7. HERRAMIENTAS Y ESCÁNER ----
  const TOOL_PATHS = {
    scope:   ['MENU', '0', '3', '1', '6'],
    counter: ['MENU', '0', '3', '2'],
    tone:    ['MENU', '0', '3', '5'],
    sstv:    ['MENU', '0', '3', '7'],
    rxlog:   ['MENU', '0', '3', '9'],
    favs:    ['MENU', '0', '3', '8'],
  };

  function renderTools() {
    const ui = store.lastUi;
    if (ui && ui.screen) {
      $('toolScrName').textContent = ui.screen.name || 'PANTALLA RADIO';
      $('toolScrId').textContent = ui.screen.id || '—';
      let txt = '';
      if (ui.scope) txt = `CENTRO ${ui.scope.centre} MHz · PASO ${ui.scope.step} Hz\nMARCADOR ${ui.scope.marker} MHz · BARRIDOS ${ui.scope.sweeps || 0}`;
      else if (ui.counter) txt = `FRECUENCIA MEDIDA: ${ui.counter.freq} MHz\nNIVEL ${ui.counter.s || '—'} · ${ui.counter.hold ? 'RETENIDO' : 'EN VIVO'}`;
      else if (ui.tsearch) txt = `TONO DETECTADO: ${ui.tsearch.found || 'Buscando…'}\nSEÑAL ${ui.tsearch.s || '—'} · HITS: ${ui.tsearch.hits || '—'}`;
      else if (ui.sstv) txt = `SSTV VISTA ${ui.sstv.view} · MODO ${ui.sstv.mode || '—'}\nLÍNEAS ${ui.sstv.lines || 0} · ${ui.sstv.complete ? 'COMPLETA' : 'EN CURSO'}`;
      else if (ui.rows.length) txt = ui.rows.slice(0, 8).map((r) => `${r.sel ? '▸ ' : '  '}${r.name}  ${r.value}`).join('\n');
      else txt = ui.lines.slice(0, 6).join('\n');
      $('toolLiveContent').textContent = txt;
    }
    const presets = isConnected() ? store.presets : DEMO_DATA.presets;
    $('presetList').innerHTML = presets.length ? presets.map((p) => `<div class="iitem">
      <div class="iitem-main">
        <div class="iitem-title">${esc(p.name)} <span class="badge">${esc(p.mode)}</span></div>
        <div class="iitem-sub">${(p.startHz / 1e6).toFixed(3)} – ${(p.endHz / 1e6).toFixed(3)} MHz</div>
      </div>
    </div>`).join('') : '<div class="empty">Sin presets de escaneo guardados.</div>';
  }

  $('toolLaunchGrid').querySelectorAll('[data-tool]').forEach((b) => {
    b.onclick = async () => {
      const path = TOOL_PATHS[b.dataset.tool];
      if (!isConnected()) { $('toolLiveContent').textContent = `Modo DEMO: conecta la radio o SIM FERRITE para abrir ${b.textContent.trim()}.`; return; }
      await getAdapter().openMenuPath(path);
      renderTools();
    };
  });
  $('toolKeypad').querySelectorAll('[data-tkey]').forEach((b) => {
    b.onclick = async () => { if (isConnected()) { await getAdapter().sendKey(b.dataset.tkey); renderTools(); } };
  });
  $('toolKeypad').querySelectorAll('[data-tknob]').forEach((b) => {
    b.onclick = async () => { if (isConnected()) { await getAdapter().sendKnob(+b.dataset.tknob); renderTools(); } };
  });

  // ---- 8. EVENTOS Y REGISTROS ----
  function renderLog() {
    const entries = isConnected() ? store.log : DEMO_DATA.log;
    const filtered = activeLogFilter === 'ALL' ? entries : entries.filter((e) => e.source === activeLogFilter);
    $('logList').innerHTML = filtered.length ? filtered.map((e) => `<div class="iitem"><div class="iitem-main">
      <div class="iitem-title"><span class="badge on">${esc(e.source)}</span> ${esc(e.name || 'Evento')} <span class="badge">${esc(e.slot)}</span></div>
      <div class="iitem-sub">${esc(e.text || '—')}${e.freqHz ? ` · ${fmtMhz(e.freqHz)}` : ''}</div>
    </div><div class="iitem-freq" style="font-size:10px">${fmtAgo(e.agoS)}</div></div>`).join('')
      : '<div class="empty">Sin eventos para este filtro.</div>';
  }
  $('logFilters').querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      activeLogFilter = b.dataset.lsrc;
      $('logFilters').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
      renderLog();
    };
  });
  $('btnReloadLog').onclick = () => refreshActiveModule();

  // ---- 9. SISTEMA Y SEGURIDAD ----
  function renderSys() {
    const ad = getAdapter();
    const st = currentState().radio;
    const inf = store.sysDiag && store.sysDiag.info ? store.sysDiag.info : { version: isConnected() ? 'FICO 0.9.8' : 'DEMO', callsign: 'CX0048', channels: DEMO_DATA.channels.length, zones: DEMO_DATA.zones.length, presets: DEMO_DATA.presets.length, build: 'tx' };
    const boxes = [
      ['FIRMWARE', inf.version],
      ['INDICATIVO', inf.callsign || 'CX0048'],
      ['BATERÍA', `${st.batteryPct}% · ${(st.batteryMv / 1000).toFixed(2)} V`],
      ['MEMORIAS', `${inf.channels} CH · ${inf.zones} Z · ${inf.presets} PR`],
      ['COMPILACIÓN', String(inf.build || 'rx').toUpperCase()],
      ['ENLACE BLE', isConnected() ? 'ACTIVO (v1)' : 'MODO DEMO'],
    ];
    $('sysGrid').innerHTML = boxes.map(([k, v]) => `<div class="kvbox"><small>${k}</small><b>${esc(v)}</b></div>`).join('');
    if (store.sysDiag && store.sysDiag.uiRadio) $('sysRaw').textContent = store.sysDiag.uiRadio.trim();
    const unlocked = !!(ad && ad.txUnlocked);
    $('btnLockRx').classList.toggle('active', !unlocked);
    $('btnUnlockAprs').classList.toggle('active', unlocked);
  }

  $('btnLockRx').onclick = () => { if (getAdapter()) getAdapter().txUnlocked = false; renderSys(); renderAprs(); };
  $('btnUnlockAprs').onclick = () => { if (getAdapter()) getAdapter().txUnlocked = true; renderSys(); renderAprs(); };
  $('btnReloadSys').onclick = () => refreshActiveModule();

  // ---- Conexión con eventos reactivos del adaptador compartido ----
  function wireAdapter() {
    const ad = getAdapter();
    if (!ad) return;
    ad.onRadioState = (st) => {
      store.radioState = st;
      if (['slots', 'gps', 'sys'].includes(activeMod)) renderActiveModule();
    };
    ad.onUiScreen = (ui) => {
      store.lastUi = ui;
      if (['sats', 'tools'].includes(activeMod)) renderActiveModule();
    };
    ad.onAprsPush = (kind, item) => {
      if (kind === 'heard') store.heard.unshift(item);
      else if (kind === 'msg') store.msgs.unshift(item);
      if (activeMod === 'aprs') renderAprs();
    };
    ad.onLogPush = (entry) => {
      store.log.unshift(entry);
      if (activeMod === 'log') renderLog();
    };
  }

  wireAdapter();
  renderSlots();
  window.FicoSections = { selectModule, refreshActiveModule, toggleMenu };
})();
