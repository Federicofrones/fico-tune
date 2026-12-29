/* FICO TUNE — Suite Completa Ferrite / FICO 0.9.8 (Sincronización Bidireccional Confirmada de 9 Secciones)
 * - Al entrar a cualquier sección desde el celular en SIM o BLE REAL, navega automáticamente la pantalla física de la radio
 *   usando rutas verificadas contra `nav.rs`, confirma el `screen.id` resultante y avisa si falla o vence el tiempo.
 * - Al cambiar de pantalla con botones físicos en la radio, la app sigue automáticamente la pantalla sin enviar ecos ni bucles.
 * - Diferenciación estricta DEMO / SIM BLE / BLE REAL.
 * - Solo recepción (RX ONLY): sin transmisión APRS ni PTT.
 */
(() => {
  'use strict';

  const FL = window.FerriteLink;
  const $ = (id) => document.getElementById(id);

  const T = FL.SCREEN_TARGET;
  // Rutas verificadas: directas (`target` FerriteF `OPEN_SCREEN 0x38`) + fallback legacy (`nav.rs` MENU0)
  const MODULES = {
    acars: { el:'secFlights', title:'VUELOS', sub:'ACARS / ADS-B', mask:FL.SUB.UI | FL.SUB.STATE,
      nav:{expectedScreens:['Acars'], label:'ACARS'} },
    hf: {
      el: 'secHf', title: 'HF · ONDA CORTA', sub: 'SI4732 / VFO ANALÓGICO',
      mask: FL.SUB.UI | FL.SUB.STATE,
      nav: { target: T.HF, keys: ['MENU', '0', '3', '3'], fallbackKeys: null, expectedScreens: ['Hf'], label: 'HF' },
    },
    slots: {
      el: 'secSlots', title: 'SLOTS A · B · C', sub: 'VHF · UHF · AÉREA · FM',
      mask: FL.SUB.UI | FL.SUB.STATE,
      nav: { target: T.HOME, keys: [], fallbackKeys: null, expectedScreens: ['Home'], label: 'Inicio (Slots A·B·C)' },
    },
    zones: {
      el: 'secZones', title: 'ZONAS Y CANALES', sub: 'MEMORIAS RT-950 PRO',
      mask: FL.SUB.UI | FL.SUB.STATE,
      nav: { target: T.ZONES, keys: ['MENU', '0', '2', '3'], fallbackKeys: null, expectedScreens: ['Zones', 'Browse'], label: 'Zonas' },
    },
    sats: {
      el: 'secSats', title: 'SATÉLITES', sub: 'DOPPLER · TRANSPONDEDORES',
      mask: FL.SUB.UI | FL.SUB.STATE,
      nav: { target: T.SATS, keys: ['MENU', '0', '3', '6'], fallbackKeys: null, expectedScreens: ['SatList', 'SatPass', 'SatPoint', 'SatAlarm', 'SatOptions'], label: 'Satélites' },
    },
    aprs: {
      el: 'secAprs', title: 'APRS · SOLO RX', sub: 'ESTACIONES · MENSAJES',
      mask: FL.SUB.UI | FL.SUB.STATE | FL.SUB.HEARD | FL.SUB.MSGS,
      nav: { target: T.APRS_HEARD, keys: ['MENU', '0', '5', '1'], fallbackKeys: null, expectedScreens: ['Aprs', 'AprsSent', 'Msgs', 'QuickMsgs', 'Contacts'], label: 'APRS' },
    },
    gps: {
      el: 'secGps', title: 'GPS · RELOJ · WP', sub: 'POSICIÓN · MAIDENHEAD',
      mask: FL.SUB.UI | FL.SUB.STATE,
      nav: { target: T.GPS, keys: ['MENU', '0', '6', '2'], fallbackKeys: null, expectedScreens: ['Gps', 'PosEntry'], label: 'GPS' },
    },
    tools: {
      el: 'secTools', title: 'HERRAMIENTAS', sub: 'SCOPE · CONTADOR · ESCÁNER',
      mask: FL.SUB.UI | FL.SUB.STATE,
      nav: { target: T.FAVORITES, keys: ['MENU', '0', '3', '8'], fallbackKeys: null, expectedScreens: ['Favorites', 'Scope', 'Counter', 'ToneSearch', 'Sstv', 'RxActivity', 'Scan', 'ScanLists'], label: 'Herramientas' },
    },
    log: {
      el: 'secLog', title: 'REGISTRO DE EVENTOS', sub: 'APRS · DTMF · SAME · GPS',
      mask: FL.SUB.UI | FL.SUB.STATE | FL.SUB.LOG,
      nav: { target: T.LOG, keys: ['MENU', '0', '4', '1'], fallbackKeys: null, expectedScreens: ['Log'], label: 'Eventos' },
    },
    sys: {
      el: 'secSys', title: 'SISTEMA Y RADIO', sub: 'FICO SYSTEM INFO · RX ONLY',
      mask: FL.SUB.UI | FL.SUB.STATE,
      nav: { target: T.SYS_INFO, keys: ['MENU', '0', '9', '9', '5'], fallbackKeys: ['MENU', '0', '9', '8'], expectedScreens: ['Info', 'Status', 'Link'], label: 'Sistema' },
    },
  };

  // Herramientas individuales con su target directo FerriteF + ruta legacy y pantalla confirmada exacta
  const TOOL_SPECS = {
    scope:   { target: T.SCOPE,       keys: ['MENU', '0', '3', '1', '6'], expectedScreens: ['Scope'], label: 'Espectro (Band Scope)' },
    counter: { target: T.COUNTER,     keys: ['MENU', '0', '3', '2'],      expectedScreens: ['Counter'], label: 'Contador de Frecuencia' },
    tone:    { target: T.TONE_SEARCH, keys: ['MENU', '0', '3', '5'],      expectedScreens: ['ToneSearch'], label: 'Buscador de Tonos' },
    sstv:    { target: T.SSTV,        keys: ['MENU', '0', '3', '7'],      expectedScreens: ['Sstv'], label: 'SSTV' },
    rxlog:   { target: T.RX_ACTIVITY, keys: ['MENU', '0', '3', '9'],      expectedScreens: ['RxActivity'], label: 'Log RX FICO' },
    favs:    { target: T.FAVORITES,   keys: ['MENU', '0', '3', '8'],      expectedScreens: ['Favorites'], label: 'Favoritos' },
  };

  // Mapeo pantalla física de la radio -> sección en el celular (solo pantallas estables, nunca menús transitorios)
  const SCREEN_TO_MOD = { Acars:'acars',
    Hf: 'hf',
    Home: 'slots',
    Zones: 'zones', Browse: 'zones',
    SatList: 'sats', SatPass: 'sats', SatPoint: 'sats', SatAlarm: 'sats', SatOptions: 'sats',
    Aprs: 'aprs', AprsSent: 'aprs', Msgs: 'aprs', QuickMsgs: 'aprs', Contacts: 'aprs',
    Gps: 'gps', PosEntry: 'gps',
    Favorites: 'tools', Scope: 'tools', Counter: 'tools', ToneSearch: 'tools', Sstv: 'tools', RxActivity: 'tools', Scan: 'tools', ScanLists: 'tools',
    Log: 'log',
    Info: 'sys', Status: 'sys', Link: 'sys',
  };

  const SCREEN_TO_TOOL = {
    Scope: 'scope', Counter: 'counter', ToneSearch: 'tone', Sstv: 'sstv', RxActivity: 'rxlog', Favorites: 'favs',
  };

  let activeMod = 'hf';
  let selSlot = 0;
  let targetZoneSlot = 0;
  let activeZoneFilter = 'ALL';
  let activeLogFilter = 'ALL';
  let aprsSubTab = 'heard';

  // Control anti-duplicados de selección y reintentos
  let inFlightMod = null;
  let modLoadSeq = 0;
  let lastFailedRetry = null;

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
    clock: null,
    lastUi: null,
    loaded: { zones: false, sats: false, aprs: false, gps: false, tools: false, log: false, sys: false },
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
  function getLinkMode() { return getApp() ? getApp().getLinkMode() : 'demo'; }
  function isDemo() { return getLinkMode() === 'demo'; }
  function isConnected() { const a = getAdapter(); return !!(a && a.connected); }

  function toggleMenu(force) {
    const menu = $('moduleMenu');
    const open = typeof force === 'boolean' ? force : menu.hidden;
    menu.hidden = !open;
    $('btnMenu').classList.toggle('active', open);
    $('btnMenu').setAttribute('aria-expanded', String(open));
  }

  $('btnMenu').onclick = () => toggleMenu();

  function applyModuleDom(modId) {
    activeMod = modId;
    Object.entries(MODULES).forEach(([k, m]) => { $(m.el).hidden = k !== modId; });
    $('moduleMenu').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.mod === modId));
    $('modTitle').textContent = MODULES[modId].title;
    $('modSub').textContent = MODULES[modId].sub;
  }

  function screenMatchesMod(screenId, modId) {
    if (!screenId || !MODULES[modId]) return false;
    return MODULES[modId].nav.expectedScreens.includes(screenId);
  }

  function navSpecForMod(modId) {
    if (modId === 'aprs' && aprsSubTab === 'msgs') {
      return { target: T.APRS_MSGS, keys: ['MENU', '0', '5', '2'], fallbackKeys: null, expectedScreens: ['Msgs', 'QuickMsgs'], label: 'Mensajes APRS' };
    }
    return MODULES[modId].nav;
  }

  /** Cambia de sección.
   * - source === 'user': en SIM o BLE REAL navega automáticamente la pantalla física de la radio y confirma el resultado.
   * - source === 'radio': actualiza el celular pasivamente para seguir un botón físico de la radio sin devolver teclas ni bucles.
   */
  async function selectModule(modId, opts = {}) {
    if (!MODULES[modId]) return;
    const { source = 'user', forceNav = false, skipScroll = false } = typeof opts === 'boolean'
      ? { source: 'user', forceNav: opts }
      : opts;

    toggleMenu(false);
    const ad = getAdapter();

    // Evitar órdenes duplicadas si el usuario toca la misma sección que ya se está sincronizando
    if (source === 'user' && !forceNav && inFlightMod === modId && ad && ad.isNavigating()) {
      return;
    }

    const prevMod = activeMod;
    applyModuleDom(modId);
    if (!skipScroll && prevMod !== modId) window.scrollTo(0, 0);
    renderActiveModule();

    if (!isConnected() || !ad) return;

    // Mantener suscripciones adecuadas al módulo (siempre incluye UI | STATE dentro de setSubscriptionMask)
    ad.setSubscriptionMask(MODULES[modId].mask).catch(() => {});

    const seq = ++modLoadSeq;
    if (modId === 'acars') { window.dispatchEvent(new Event('flightSync')); return; }

    if (source === 'user') {
      const curScr = ad.lastUi?.screen?.id || '';
      const alreadySynced = !forceNav && screenMatchesMod(curScr, modId) && (
        modId !== 'aprs' || (aprsSubTab === 'msgs' ? curScr === 'Msgs' : curScr === 'Aprs')
      );

      if (!alreadySynced) {
        inFlightMod = modId;
        const spec = navSpecForMod(modId);
        lastFailedRetry = () => selectModule(modId, { source: 'user', forceNav: true });
        const res = await ad.navigateTo(spec);
        if (inFlightMod === modId) inFlightMod = null;
        if (res.superseded || seq !== modLoadSeq) return;
        if (res.ok) lastFailedRetry = null;
        // Aunque falle la navegación de pantalla, seguimos leyendo datos por protocolo si el enlace sigue vivo
      } else {
        lastFailedRetry = null;
        if (getApp()) getApp().showSyncBanner('ok', `Sincronizado · ${MODULES[modId].nav.label}`);
      }
    }

    if (seq !== modLoadSeq || !isConnected()) return;
    await loadModuleData(modId, seq);
  }

  $('moduleMenu').querySelectorAll('button').forEach((b) => {
    b.onclick = () => selectModule(b.dataset.mod, { source: 'user' });
  });

  async function loadModuleData(modId = activeMod, seq = ++modLoadSeq) {
    if (!isConnected()) { renderActiveModule(); return; }
    const ad = getAdapter();
    try {
      if (modId === 'slots') {
        const st = await ad.refreshState();
        if (st) store.radioState = st;
      } else if (modId === 'zones') {
        const [zones, channels] = await Promise.all([ad.loadZones(), ad.loadChannels(160)]);
        if (seq !== modLoadSeq) return;
        store.zones = zones; store.channels = channels; store.loaded.zones = true;
      } else if (modId === 'sats') {
        const { sats, info } = await ad.loadSatellites();
        if (seq !== modLoadSeq) return;
        store.sats = sats; store.satInfo = info; store.loaded.sats = true;
      } else if (modId === 'aprs') {
        const { heard, msgs } = await ad.loadAprs();
        if (seq !== modLoadSeq) return;
        store.heard = heard; store.msgs = msgs; store.loaded.aprs = true;
      } else if (modId === 'gps') {
        const [st, clk, wps] = await Promise.all([
          ad.refreshState(),
          ad.readClock().catch(() => null),
          ad.loadWaypoints().catch(() => []),
        ]);
        if (seq !== modLoadSeq) return;
        if (st) store.radioState = st;
        store.clock = clk; store.waypoints = wps; store.loaded.gps = true;
      } else if (modId === 'tools') {
        const presets = await ad.loadPresets().catch(() => []);
        if (seq !== modLoadSeq) return;
        store.presets = presets; store.loaded.tools = true;
      } else if (modId === 'log') {
        const log = await ad.loadLog(35);
        if (seq !== modLoadSeq) return;
        store.log = log; store.loaded.log = true;
      } else if (modId === 'sys') {
        const diag = await ad.loadSystemDiagnostics();
        if (seq !== modLoadSeq) return;
        store.sysDiag = diag; store.loaded.sys = true;
      }
    } catch (err) {
      if (isConnected() && getApp()) {
        getApp().showSyncBanner('warn', `Lectura parcial en ${MODULES[modId]?.nav.label || modId}: ${err.message}`, () => loadModuleData(modId));
      }
    }
    if (seq === modLoadSeq) renderActiveModule();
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

  // ---- Al conectar en SIM o BLE REAL, alinear pasivamente el celular a la pantalla real actual de la radio ----
  function onLinkModeChanged(mode) {
    if (mode === 'demo') {
      lastFailedRetry = null;
      inFlightMod = null;
      renderActiveModule();
      return;
    }
    if (mode === 'sim' || mode === 'connected') {
      const ad = getAdapter();
      const ui = ad?.lastUi;
      if (ui) store.lastUi = ui;
      if (ad?.lastRadioState) store.radioState = ad.lastRadioState;
      const scrId = ui?.screen?.id || '';
      const mapped = SCREEN_TO_MOD[scrId];
      if (mapped) {
        if (mapped === 'aprs') setAprsSubTabUi(scrId === 'Msgs' ? 'msgs' : 'heard');
        selectModule(mapped, { source: 'radio', skipScroll: true });
        if (getApp()) getApp().showSyncBanner('ok', `Sincronizado con pantalla actual · ${ui.screen?.name || scrId}`);
      } else {
        renderActiveModule();
        if (scrId && getApp()) {
          getApp().showSyncBanner('warn', `Radio en "${scrId}". Elige una sección en MENÚ para sincronizar.`);
        }
      }
      return;
    }
    // disconnected: conservar últimos datos conocidos sin volver a DEMO_DATA
    inFlightMod = null;
    renderActiveModule();
  }

  function retryCurrentSync() {
    if (!isConnected()) return;
    if (lastFailedRetry) lastFailedRetry();
    else selectModule(activeMod, { source: 'user', forceNav: true });
  }

  // ---- 2. RENDER & CONTROLES SLOTS A·B·C ----
  function currentState() {
    if (isDemo()) return DEMO_DATA.radioState;
    return store.radioState;
  }

  function renderSlots() {
    const st = currentState();
    const wrap = $('slotCards');
    if (!st) {
      wrap.innerHTML = '<div class="empty">Sin estado de slots todavía. Conecta la radio o pulsa ACTUALIZAR SLOTS.</div>';
      return;
    }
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
      if (isDemo()) {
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
      if (!isConnected()) return;
      const ad = getAdapter();
      try {
        if (op === 'step') await ad.tuneSlot(selSlot, FL.TUNE_OP.STEP, v);
        else if (op === 'group') await ad.tuneSlot(selSlot, FL.TUNE_OP.GROUP, v);
        else if (op === 'mode') await ad.setSlot(selSlot, { modeId: v });
        else if (op === 'active') await ad.setSlot(selSlot, { active: true });
        else if (op === 'scan') {
          const cur = currentState()?.slots?.[selSlot];
          await ad.tuneSlot(selSlot, FL.TUNE_OP.SCAN, cur && cur.scanning ? 0 : 1);
        } else if (op === 'quiet') await ad.tuneSlot(selSlot, FL.TUNE_OP.QUIET, v);
        renderSlots();
      } catch (err) {
        if (getApp()) getApp().showSyncBanner('error', `Error en Slot ${'ABC'[selSlot]}: ${err.message}`);
      }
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
    if (isDemo()) {
      const s = DEMO_DATA.radioState.slots[selSlot];
      s.onChannel = false; s.freqHz = hz; s.name = 'VFO';
      renderSlots(); return;
    }
    if (!isConnected()) return;
    try {
      await getAdapter().setSlot(selSlot, { vfo: true, freqHz: hz, active: true });
      renderSlots();
    } catch (err) {
      if (getApp()) getApp().showSyncBanner('error', `No se pudo sintonizar Slot ${'ABC'[selSlot]}: ${err.message}`);
    }
  };
  $('btnRefreshSlots').onclick = () => selectModule('slots', { source: 'user', forceNav: true });

  // ---- 3. ZONAS Y CANALES ----
  function renderZones() {
    const zones = isDemo() ? DEMO_DATA.zones : store.zones;
    const channels = isDemo() ? DEMO_DATA.channels : store.channels;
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
      list.innerHTML = `<div class="empty">${isConnected() ? 'Sin canales en este filtro. Pulsa LEER RADIO para recargar.' : 'Sin datos de canales. Conecta la radio y pulsa LEER RADIO.'}</div>`;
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
          await selectModule('hf', { source: 'user' });
          getApp().tuneDirectFromExternal(fHz, m);
          return;
        }
        if (isConnected()) {
          try {
            await getAdapter().tuneSlot(targetZoneSlot, FL.TUNE_OP.CHANNEL, chNum);
            selSlot = targetZoneSlot;
            await selectModule('slots', { source: 'user' });
          } catch (err) {
            if (getApp()) getApp().showSyncBanner('error', `Error al abrir canal #${chNum + 1}: ${err.message}`);
          }
        } else if (isDemo()) {
          const s = DEMO_DATA.radioState.slots[targetZoneSlot];
          s.onChannel = true; s.channel = chNum; s.freqHz = fHz; s.mode = m;
          s.name = channels.find((x) => x.num === chNum)?.name || '';
          selSlot = targetZoneSlot;
          selectModule('slots', { source: 'user' });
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
  $('btnReloadZones').onclick = () => selectModule('zones', { source: 'user', forceNav: true });

  // ---- 4. SATÉLITES ----
  function renderSats() {
    const ui = store.lastUi;
    const sats = isDemo() ? DEMO_DATA.sats : store.sats;
    const onSatScreen = ui && ui.screen && MODULES.sats.nav.expectedScreens.includes(ui.screen.id);

    if (onSatScreen && ui.pass) {
      $('satScrTitle').textContent = `PASE ACTIVO · ${ui.pass.name}`;
      $('satStateBadge').textContent = ui.pass.up_now ? 'SOBRE HORIZONTE' : `MAX ${ui.pass.max || 0}°`;
      $('satMainReadout').textContent = `DN ${ui.pass.down} MHz`;
      $('satSubLeft').textContent = `UP ${ui.pass.up} MHz`;
      $('satSubRight').textContent = `TONO ${ui.pass.tone} · TRIM ${ui.pass.trim || 0} Hz`;
    } else if (onSatScreen && ui.sat) {
      $('satScrTitle').textContent = `SATÉLITES · ${String(ui.sat.state || '').toUpperCase()}`;
      $('satStateBadge').textContent = `${ui.sat.passes || 0} PASES`;
      $('satMainReadout').textContent = ui.sat.state === 'no-clock' ? 'FALTA RELOJ UTC'
        : ui.sat.state === 'no-position' ? 'FALTA POSICIÓN GPS'
        : `${ui.sat.passes || 0} PASES LISTOS`;
      $('satSubLeft').textContent = `ALARMA ${ui.sat.alarm || 0} min`;
      $('satSubRight').textContent = `CALC ${ui.sat.done || 0}/${ui.sat.all || 0}`;
    } else if (isDemo()) {
      $('satScrTitle').textContent = 'SATÉLITES · MENU 0 3 6';
      $('satStateBadge').textContent = 'DEMO';
      $('satMainReadout').textContent = 'MODO DEMO LOCAL';
      $('satSubLeft').textContent = 'DOPPLER EN VIVO';
      $('satSubRight').textContent = 'CONECTA BLE REAL O SIM';
    } else {
      $('satScrTitle').textContent = `SATÉLITES · RADIO EN ${ui?.screen?.id || '—'}`;
      const satBusy = isConnected() && getAdapter()?.isNavigating();
      $('satStateBadge').textContent = !isConnected() ? 'DESCONECTADO' : (satBusy ? 'SINCRONIZANDO' : 'DESINCRON.');
      $('satMainReadout').textContent = isConnected() ? 'PULSA RESINCRON.' : 'SIN CONEXIÓN BLE';
      $('satSubLeft').textContent = 'RUTA MENU 0 3 6';
      $('satSubRight').textContent = 'VERIFICA PANTALLA RADIO';
    }

    const passWrap = $('satPassList');
    if (onSatScreen && ui.rows && ui.rows.length) {
      passWrap.innerHTML = ui.rows.map((r, idx) => `<div class="iitem${r.sel ? ' sel' : ''}" data-satrow="${idx}" style="cursor:pointer">
        <div class="iitem-main"><div class="iitem-title">${esc(r.name)}</div></div>
        <div class="iitem-freq" style="font-size:11px">${esc(r.value)}</div>
      </div>`).join('');
      passWrap.querySelectorAll('[data-satrow]').forEach((el) => {
        el.onclick = async () => {
          const ad = getAdapter();
          if (!isConnected() || !ad || !ad.hasFerriteF) return;
          try {
            await ad.satSet({ open: true, row: +el.dataset.satrow, view: 1 });
            renderSats();
          } catch (err) {
            if (getApp()) getApp().showSyncBanner('error', `Error pase SAT: ${err.message}`);
          }
        };
      });
    } else {
      passWrap.innerHTML = `<div class="empty">${isDemo() ? 'En BLE real o SIM, al entrar en Satélites la radio abre MENU 0 3 6 y lista aquí los pases en vivo.' : 'Sin lista de pases activa en la pantalla de la radio.'}</div>`;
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

  $('btnOpenSat').onclick = () => selectModule('sats', { source: 'user', forceNav: true });
  $('btnReloadSats').onclick = () => loadModuleData('sats');
  $('secSats').querySelectorAll('[data-satkey]').forEach((b) => {
    b.onclick = async () => {
      if (!isConnected()) return;
      const ad = getAdapter(), k = b.dataset.satkey;
      try {
        if (ad.hasFerriteF) {
          const rows = store.lastUi?.rows || [];
          const curIdx = Math.max(0, rows.findIndex((r) => r.sel));
          if (k === 'MENU') await ad.satSet({ open: true, view: 1 });
          else if (k === 'BACK') await ad.satSet({ open: true, view: 0 });
          else if (k === 'UP' && rows.length) await ad.satSet({ open: true, row: (curIdx + rows.length - 1) % rows.length });
          else if (k === 'DOWN' && rows.length) await ad.satSet({ open: true, row: (curIdx + 1) % rows.length });
          else await ad.sendKey(k);
        } else {
          await ad.sendKey(k);
        }
        renderSats();
      } catch (err) {
        if (getApp()) getApp().showSyncBanner('error', `Error SAT: ${err.message}`);
      }
    };
  });
  $('secSats').querySelectorAll('[data-satknob]').forEach((b) => {
    b.onclick = async () => {
      if (!isConnected()) return;
      const ad = getAdapter(), d = +b.dataset.satknob;
      try {
        if (ad.hasFerriteF) await ad.satSet({ open: true, trimDelta: d });
        else await ad.sendKnob(d);
        renderSats();
      } catch (err) {
        if (getApp()) getApp().showSyncBanner('error', `Error trim SAT: ${err.message}`);
      }
    };
  });

  // ---- 5. APRS (SOLO RECEPCIÓN) ----
  function setAprsSubTabUi(tab) {
    aprsSubTab = tab === 'msgs' ? 'msgs' : 'heard';
    $('aprsTabs').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x.dataset.atab === aprsSubTab));
    $('aprsHeardPane').hidden = aprsSubTab !== 'heard';
    $('aprsMsgsPane').hidden = aprsSubTab !== 'msgs';
  }

  $('aprsTabs').querySelectorAll('button').forEach((b) => {
    b.onclick = async () => {
      const next = b.dataset.atab;
      if (next === aprsSubTab && isConnected() && screenMatchesMod(store.lastUi?.screen?.id, 'aprs')) return;
      setAprsSubTabUi(next);
      renderAprs();
      if (isConnected()) {
        const spec = navSpecForMod('aprs');
        lastFailedRetry = () => getAdapter().navigateTo(spec);
        const res = await getAdapter().navigateTo(spec);
        if (res.ok) lastFailedRetry = null;
        await loadModuleData('aprs');
      }
    };
  });

  function renderAprs() {
    const heard = isDemo() ? DEMO_DATA.heard : store.heard;
    const msgs = isDemo() ? DEMO_DATA.msgs : store.msgs;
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
  }

  $('btnReloadAprs').onclick = $('btnReloadMsgs').onclick = () => selectModule('aprs', { source: 'user', forceNav: true });

  // ---- 6. GPS, RELOJ Y WAYPOINTS ----
  function renderGps() {
    const stObj = currentState();
    const st = stObj ? stObj.radio : null;
    const wps = isDemo() ? DEMO_DATA.waypoints : store.waypoints;
    const ui = store.lastUi;

    if (st) {
      const fixTxt = ['GPS OFF', 'BUSCANDO SATÉLITES', 'GPS FIX 3D'][st.gpsState] || 'GPS';
      $('gpsFixBadge').textContent = (ui && ui.gps && ui.gps.state) ? ui.gps.state.toUpperCase() : fixTxt;
      $('gpsSatsBadge').textContent = `${st.sats || 0} SATS`;
      $('gpsGrid').textContent = FL.toMaidenhead(st.lat, st.lon);
      $('gpsCoords').textContent = st.lat !== null ? `${st.lat.toFixed(5)}, ${st.lon.toFixed(5)}` : 'SIN POSICIÓN';
    } else {
      $('gpsFixBadge').textContent = 'SIN DATOS';
      $('gpsSatsBadge').textContent = '0 SATS';
      $('gpsGrid').textContent = '——';
      $('gpsCoords').textContent = 'LAT — · LON —';
    }
    if (store.clock && store.clock.utc) {
      $('gpsClock').textContent = 'UTC ' + new Date(store.clock.utc * 1000).toISOString().slice(11, 19);
    } else {
      $('gpsClock').textContent = isDemo() ? ('UTC ' + new Date().toISOString().slice(11, 19)) : 'UTC —';
    }
    $('wpList').innerHTML = wps.length ? wps.map((w) => {
      const km = st ? haversineKm(st.lat, st.lon, w.lat, w.lon) : null;
      return `<div class="iitem"><div class="iitem-main">
        <div class="iitem-title">${esc(w.name)} <span class="badge">${esc(w.source)}</span></div>
        <div class="iitem-sub">${w.lat.toFixed(4)}, ${w.lon.toFixed(4)} · ${FL.toMaidenhead(w.lat, w.lon)}</div>
      </div><div class="iitem-freq" style="font-size:11px">${km !== null ? km.toFixed(1) + ' km' : '—'}</div></div>`;
    }).join('') : '<div class="empty">Sin waypoints guardados en la radio.</div>';
  }

  $('btnSyncClock').onclick = async () => {
    if (isDemo()) { $('gpsNote').textContent = 'Reloj UTC sincronizado en modo DEMO.'; renderGps(); return; }
    if (!isConnected()) return;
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
      if (isDemo()) {
        DEMO_DATA.radioState.radio.lat = latitude; DEMO_DATA.radioState.radio.lon = longitude;
        $('gpsNote').textContent = `Posición capturada (DEMO): ${FL.toMaidenhead(latitude, longitude)} (±${Math.round(accuracy)} m).`;
        renderGps(); return;
      }
      if (!isConnected()) return;
      try {
        await getAdapter().sendPhoneGps(latitude, longitude, altitude, accuracy);
        $('gpsNote').textContent = `Posición enviada a la radio (solo uso local): ${FL.toMaidenhead(latitude, longitude)} (±${Math.round(accuracy)} m).`;
        renderGps();
      } catch (err) { $('gpsNote').textContent = `Error GPS: ${err.message}`; }
    }, (err) => { $('gpsNote').textContent = `Permiso GPS denegado o no disponible (${err.message}).`; }, { enableHighAccuracy: true, timeout: 10000 });
  };
  $('btnReloadWp').onclick = () => selectModule('gps', { source: 'user', forceNav: true });

  // ---- 7. HERRAMIENTAS Y ESCÁNER ----
  function renderTools() {
    const ui = store.lastUi;
    const activeToolKey = ui?.screen?.id ? SCREEN_TO_TOOL[ui.screen.id] : null;
    $('toolLaunchGrid').querySelectorAll('[data-tool]').forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === activeToolKey);
    });

    if (!isDemo() && ui && ui.screen) {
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
    } else if (isDemo()) {
      $('toolScrName').textContent = 'PANTALLA RADIO · DEMO';
      $('toolScrId').textContent = 'DEMO';
      $('toolLiveContent').textContent = 'Modo DEMO: conecta BLE REAL o SIM BLE para abrir y controlar herramientas directamente en la radio.';
    }
    const presets = isDemo() ? DEMO_DATA.presets : store.presets;
    $('presetList').innerHTML = presets.length ? presets.map((p) => `<div class="iitem">
      <div class="iitem-main">
        <div class="iitem-title">${esc(p.name)} <span class="badge">${esc(p.mode)}</span></div>
        <div class="iitem-sub">${(p.startHz / 1e6).toFixed(3)} – ${(p.endHz / 1e6).toFixed(3)} MHz</div>
      </div>
    </div>`).join('') : '<div class="empty">Sin presets de escaneo guardados.</div>';
  }

  $('toolLaunchGrid').querySelectorAll('[data-tool]').forEach((b) => {
    b.onclick = async () => {
      const spec = TOOL_SPECS[b.dataset.tool];
      if (!spec) return;
      if (isDemo()) {
        $('toolLiveContent').textContent = `Modo DEMO: conecta BLE REAL o SIM BLE para abrir ${spec.label}.`;
        return;
      }
      if (!isConnected()) return;
      lastFailedRetry = () => getAdapter().navigateTo(spec).then(() => renderTools());
      const res = await getAdapter().navigateTo(spec);
      if (res.ok) lastFailedRetry = null;
      renderTools();
    };
  });
  $('toolKeypad').querySelectorAll('[data-tkey]').forEach((b) => {
    b.onclick = async () => {
      if (!isConnected()) return;
      try { await getAdapter().sendKey(b.dataset.tkey); renderTools(); } catch (err) {
        if (getApp()) getApp().showSyncBanner('error', `Error tecla herramienta: ${err.message}`);
      }
    };
  });
  $('toolKeypad').querySelectorAll('[data-tknob]').forEach((b) => {
    b.onclick = async () => {
      if (!isConnected()) return;
      try { await getAdapter().sendKnob(+b.dataset.tknob); renderTools(); } catch (err) {
        if (getApp()) getApp().showSyncBanner('error', `Error dial herramienta: ${err.message}`);
      }
    };
  });

  // ---- 8. EVENTOS Y REGISTROS ----
  function renderLog() {
    const entries = isDemo() ? DEMO_DATA.log : store.log;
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
  $('btnReloadLog').onclick = () => selectModule('log', { source: 'user', forceNav: true });

  function renderBleDarkUi(st) {
    const ad = getAdapter();
    const supported = !!(st ? st.supported : (ad && ad.connected && ad.hasFerriteF));
    const active = !!(st ? st.bleDark : (ad && ad.bleDarkState && ad.bleDarkState.bleDark));
    const quick = $('btnBleDarkQuick');
    if (quick) {
      quick.hidden = !supported;
      quick.classList.toggle('active', active);
      quick.textContent = active ? 'LCD ON' : 'LCD OFF';
      quick.setAttribute('aria-pressed', String(active));
    }
    const bOn = $('btnBleDarkOn'), bOff = $('btnBleDarkOff'), note = $('bleDarkNote');
    if (bOn && bOff) {
      bOn.disabled = !supported;
      bOff.disabled = !supported && isConnected();
      bOn.classList.toggle('active', supported && active);
      bOff.classList.toggle('active', !active);
    }
    if (note) {
      if (!isConnected()) {
        note.textContent = 'En FerriteF permite apagar pantalla y teclado de la radio manteniendo recepción y control remoto (despierta con cualquier tecla física o al desconectar). En Ferrite anterior usa 0 7 4 1 = 5 s.';
      } else if (!supported) {
        note.textContent = 'Firmware Ferrite anterior detectado (sin BLE DARK): configurá 0 7 4 1 = 5 s, 0 7 4 4 = Keys y 0 7 4 5 = Off en la radio para minimizar pantalla encendida.';
      } else if (active) {
        note.textContent = 'BLE DARK ACTIVO: LCD en reposo (SLPIN) y retroiluminación en 0 % durante control remoto. Cualquier tecla física, botón LCD ON o desconexión (> 15 s) reactiva la pantalla.';
      } else {
        note.textContent = 'FerriteF detectado: activá BLE DARK para apagar pantalla y teclado de la radio durante sesiones BLE largas.';
      }
    }
  }

  async function toggleBleDark(enable) {
    const ad = getAdapter();
    if (!ad || !ad.connected || !ad.hasFerriteF) return;
    try {
      await ad.setBleDark(enable);
    } catch (err) {
      if (getApp()) getApp().showSyncBanner('error', `BLE DARK: ${err.message}`);
    }
  }

  if ($('btnBleDarkQuick')) $('btnBleDarkQuick').onclick = () => toggleBleDark(!(getAdapter()?.bleDarkState?.bleDark));
  if ($('btnBleDarkOn')) $('btnBleDarkOn').onclick = () => toggleBleDark(true);
  if ($('btnBleDarkOff')) $('btnBleDarkOff').onclick = () => toggleBleDark(false);

  function renderBleRateUi(rate) {
    const ad = getAdapter();
    const r = rate || (ad ? ad.bleRate : FL.BT_BAUD_STD);
    const live = isConnected();
    const fast = r >= FL.BT_BAUD_FAST;
    const bStd = $('btnBleRate9600'), bFast = $('btnBleRateFast'), note = $('bleRateNote');
    if (bStd && bFast) {
      bStd.disabled = !live;
      bFast.disabled = !live;
      bStd.classList.toggle('active', !fast);
      bFast.classList.toggle('active', live && fast);
    }
    if (note) {
      note.textContent = !live
        ? 'Modo opcional BT513 a 115200 baud (desbloqueo FF31 con retorno automático a 9600 si Bluefy o el módulo no responden).'
        : fast
          ? 'BLE RÁPIDO ACTIVO (115200 baud · ~1.4 KB/s, ×5 sobre 9600). Lecturas STREAM aceleradas.'
          : 'BLE estándar activo (9600 baud · ~282 B/s). Pulsá 115200 RÁPIDO para probar el modo de alta velocidad BT513.';
    }
  }
  if ($('btnBleRate9600')) $('btnBleRate9600').onclick = () => getAdapter()?.setBleFast(false).catch(() => {});
  if ($('btnBleRateFast')) $('btnBleRateFast').onclick = () => getAdapter()?.setBleFast(true).catch(() => {});

  // ---- 9. SISTEMA Y SEGURIDAD (RX-ONLY PERMANENTE) ----
  function renderSys() {
    const lm = getLinkMode();
    const ad = getAdapter();
    const st = currentState()?.radio;
    const inf = isDemo()
      ? { version: 'DEMO LOCAL', callsign: 'CX0048', channels: DEMO_DATA.channels.length, zones: DEMO_DATA.zones.length, presets: DEMO_DATA.presets.length, build: 'rx' }
      : (store.sysDiag?.info || ad?.radioInfo || { version: '—', callsign: '—', channels: 0, zones: 0, presets: 0, build: 'rx' });
    const protoTag = ad?.hasFerriteF ? 'FERRITEF' : 'LEGACY';
    const linkLabel = lm === 'connected' ? `BLE REAL · ${protoTag}`
      : lm === 'sim' ? `SIM BLE · ${protoTag}`
      : lm === 'demo' ? 'MODO DEMO'
      : 'DESCONECTADO';
    const battTxt = st ? `${st.batteryPct}% · ${(st.batteryMv / 1000).toFixed(2)} V` : '—';
    const boxes = [
      ['FIRMWARE', inf.version],
      ['INDICATIVO', inf.callsign || '—'],
      ['BATERÍA', battTxt],
      ['MEMORIAS', `${inf.channels} CH · ${inf.zones} Z · ${inf.presets} PR`],
      ['PANTALLA RADIO', store.lastUi?.screen?.id || (isDemo() ? 'DEMO' : '—')],
      ['ENLACE', linkLabel],
    ];
    $('sysGrid').innerHTML = boxes.map(([k, v]) => `<div class="kvbox"><small>${k}</small><b>${esc(v)}</b></div>`).join('');
    if (isDemo()) {
      $('sysRaw').textContent = 'Modo DEMO: conecta BLE REAL o SIM BLE para leer el diagnóstico de hardware del RT-950 Pro.';
    } else if (store.sysDiag && store.sysDiag.uiRadio) {
      $('sysRaw').textContent = store.sysDiag.uiRadio.trim();
    } else if (store.lastUi && store.lastUi.lines) {
      $('sysRaw').textContent = store.lastUi.lines.join('\n');
    }
    renderBleDarkUi();
    renderBleRateUi();
  }

  $('btnReloadSys').onclick = () => selectModule('sys', { source: 'user', forceNav: true });

  // ---- Sincronización reactiva RADIO (botones físicos / eventos) → CELULAR (sin ecos ni bucles) ----
  function wireAdapter() {
    const ad = getAdapter();
    if (!ad) return;

    ad.onRadioState = (st) => {
      store.radioState = st;
      if (['slots', 'gps', 'sys'].includes(activeMod)) renderActiveModule();
    };

    ad.onUiScreen = (ui, fromPush) => {
      store.lastUi = ui;
      const scrId = ui?.screen?.id || '';

      // Seguir cambios físicos de la radio solo cuando proviene de LiveView push y no estamos navegando nosotros
      if (activeMod !== 'acars' && fromPush && ad.connected && !ad.isNavigating() && scrId) {
        const mapped = SCREEN_TO_MOD[scrId];
        if (mapped) {
          if (mapped === 'aprs') {
            const wantSub = (scrId === 'Msgs' || scrId === 'QuickMsgs') ? 'msgs' : 'heard';
            if (wantSub !== aprsSubTab) setAprsSubTabUi(wantSub);
          }
          if (mapped !== activeMod) {
            selectModule(mapped, { source: 'radio', skipScroll: true });
            if (getApp()) getApp().showSyncBanner('ok', `Radio → ${ui.screen.name || scrId}`);
            return;
          }
        }
      }

      if (['sats', 'tools', 'gps', 'sys', 'zones', 'aprs'].includes(activeMod)) {
        renderActiveModule();
      }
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

    ad.onBleDark = (st) => renderBleDarkUi(st);
    ad.onBleRate = (r) => renderBleRateUi(r);
  }

  wireAdapter();
  renderSlots();
  window.FicoSections = {
    selectModule,
    refreshActiveModule: () => loadModuleData(activeMod),
    onLinkModeChanged,
    retryCurrentSync,
    toggleMenu,
    getActiveModule: () => activeMod,
  };
})();
