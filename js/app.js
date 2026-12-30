/* FICO TUNE — Deep Glass / Studio v2.1 (UI + Física Óptica + Enlace RX-ONLY DEMO / SIM / BLE REAL)
 * Conserva 100% el arte vectorial, paleta, proporciones y flujo canónico de FicoTune_Codex/index.html.
 */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const ns = 'http://www.w3.org/2000/svg';

  function el(n, a, p) {
    const x = document.createElementNS(ns, n);
    Object.entries(a).forEach(([k, v]) => x.setAttribute(k, v));
    p.appendChild(x);
    return x;
  }

  // Estado canónico inicial en sesión offline DEMO (§3.1: 7.105000 MHz, LSB, 100 Hz, BW 3.0 kHz)
  let freq = 7105000;
  let step = 100;
  let mode = 'LSB';
  let bw = '3.0';
  let rot = 0;
  let last = null;
  let carry = 0;
  let pointer = null;

  // Modo de enlace estrictamente diferenciado: 'demo' | 'sim' | 'connected' (BLE real) | 'connecting' | 'disconnected'
  let linkMode = 'demo';
  let pendingControl = null;
  let activeCaps = null;

  const isLiveLink = () => linkMode === 'connected' || linkMode === 'sim';
  const adapter = window.FicoTransport ? new window.FicoTransport.FerriteHfAdapter() : null;

  // ---- Banner compacto de estado de sincronización radio ↔ celular ----
  let syncHideTimer = null;
  let syncRetryHandler = null;

  function showSyncBanner(kind, text, retryFn = null) {
    const bar = $('syncBanner');
    const txt = $('syncText');
    const btn = $('btnSyncRetry');
    if (!bar || !txt) return;
    clearTimeout(syncHideTimer);
    if (!text) {
      bar.hidden = true;
      syncRetryHandler = null;
      return;
    }
    bar.hidden = false;
    bar.dataset.k = kind || 'busy';
    txt.textContent = text;
    syncRetryHandler = typeof retryFn === 'function' ? retryFn : null;
    if (btn) btn.hidden = !syncRetryHandler;
    if (kind === 'ok') {
      syncHideTimer = setTimeout(() => {
        if (bar.dataset.k === 'ok') bar.hidden = true;
      }, 2400);
    }
  }

  if ($('btnSyncRetry')) {
    $('btnSyncRetry').onclick = () => {
      if (syncRetryHandler) syncRetryHandler();
    };
  }

  // ---- Construcción exacta del Dial de aluminio canónico (§5) ----
  for (let i = 0; i < 100; i++) {
    const a = i * Math.PI / 50;
    const r = i % 10 === 0 ? 155 : i % 5 === 0 ? 161 : 168;
    el('line', {
      x1: 190 + Math.sin(a) * 173, y1: 190 - Math.cos(a) * 173,
      x2: 190 + Math.sin(a) * r,   y2: 190 - Math.cos(a) * r,
      stroke: i % 10 === 0 ? '#d3e1e5' : i % 5 === 0 ? '#95a9b0' : '#52666e',
      'stroke-width': i % 10 === 0 ? 1.5 : 0.8,
    }, $('dialTicks'));
  }
  for (let i = 0; i < 10; i++) {
    const a = i * Math.PI / 5;
    el('text', {
      x: 190 + Math.sin(a) * 149,
      y: 193 - Math.cos(a) * 149,
      'text-anchor': 'middle',
      'font-size': 8,
      fill: '#a9bec5',
      'font-family': 'monospace',
    }, $('dialNums')).textContent = String(i * 10).padStart(2, '0');
  }
  for (let i = 0; i < 144; i++) {
    const a = i * Math.PI / 72;
    el('line', {
      x1: 190 + Math.sin(a) * 132, y1: 190 - Math.cos(a) * 132,
      x2: 190 + Math.sin(a) * 114, y2: 190 - Math.cos(a) * 114,
      stroke: i % 2 ? '#162126' : '#809298',
      'stroke-width': 1.5,
      'stroke-opacity': i % 2 ? '.9' : '.55',
    }, $('grooves'));
  }
  for (let i = 0; i < 195; i++) {
    el('circle', {
      cx: 190, cy: 190, r: 4 + i * 0.5,
      fill: 'none',
      stroke: i % 3 ? '#ffffff' : '#243b44',
      'stroke-opacity': '.12',
      'stroke-width': '.28',
    }, $('texture'));
  }

  // ---- Construcción exacta de la escala y grano del S-meter Deep Glass (§6) ----
  const g = $('dgticks');
  const cx = 210, cy = 257;
  const angle = (db) => -65 + Math.max(0, Math.min(114, db + 127)) * 130 / 114;
  function pt(a, r) {
    return [cx + Math.sin(a * Math.PI / 180) * r, cy - Math.cos(a * Math.PI / 180) * r];
  }
  function arc(a, b, r, c, w) {
    const p = pt(a, r), q = pt(b, r);
    el('path', { d: `M${p[0]} ${p[1]} A${r} ${r} 0 0 1 ${q[0]} ${q[1]}`, fill: 'none', stroke: c, 'stroke-width': w }, g);
  }
  arc(-65, angle(-73), 194, '#384331', 1.6);
  arc(angle(-73), 65, 194, '#a64133', 3.2);
  arc(-65, 65, 184, '#a89d7b', 0.5);
  for (let db = -127; db <= -13; db += 2) {
    const a = angle(db);
    const m = db <= -73 ? (db + 127) % 6 === 0 : (db + 73) % 20 === 0;
    const p = pt(a, 194), q = pt(a, m ? 176 : 186);
    el('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1], stroke: db > -73 ? '#9b4032' : '#424934', 'stroke-width': m ? 1.5 : 0.6 }, g);
  }
  for (const [db, v] of [[-127, '0'], [-121, '1'], [-109, '3'], [-97, '5'], [-85, '7'], [-73, '9'], [-53, '+20'], [-33, '+40'], [-13, '+60']]) {
    const p = pt(angle(db), 165);
    el('text', {
      x: p[0], y: p[1] + 4,
      'text-anchor': 'middle', 'font-family': 'Arial',
      'font-size': v.length > 1 ? 10 : 12, 'font-weight': '600',
      fill: db > -73 ? '#934231' : '#3d4835',
    }, g).textContent = v;
  }
  for (let i = 0; i < 500; i++) {
    el('circle', {
      cx: 13 + ((i * 193.73) % 394),
      cy: 15 + ((i * 83.31) % 255),
      r: i % 3 === 0 ? 0.45 : 0.25,
      fill: i % 2 ? '#635735' : '#fff',
    }, $('dggrain'));
  }

  // ---- Feedback háptico discreto (Capacitor iOS / Android Vibration API) ----
  let lastHapticAt = 0;
  function hapticTick() {
    const now = performance.now();
    if (now - lastHapticAt < 22) return;
    lastHapticAt = now;
    try {
      if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Haptics) {
        window.Capacitor.Plugins.Haptics.selectionChanged().catch(() => {});
      } else if (navigator.vibrate) {
        navigator.vibrate(3);
      }
    } catch { /* sin soporte háptico */ }
  }

  const knob = $('knob');
  const fmtStep = () => (step >= 1000 ? (step / 1000) + ' kHz' : step + ' Hz');

  function band() {
    for (const [a, b, s] of [
      [1800000, 2000000, '160 m'], [3500000, 4000000, '80 m'], [7000000, 7300000, '40 m'],
      [10100000, 10150000, '30 m'], [14000000, 14350000, '20 m'], [18068000, 18168000, '17 m'],
      [21000000, 21450000, '15 m'], [24890000, 24990000, '12 m'], [28000000, 29700000, '10 m'],
      [50000000, 54000000, '6 m'],
    ]) {
      if (freq >= a && freq <= b) return s;
    }
    return 'HF';
  }

  function drawDial() {
    $('knobRotate').setAttribute('transform', `rotate(${rot} 190 190)`);
    const counter = `rotate(${-rot} 0.5 0.5)`;
    const gm = $('fsmetalD'), gh = $('fsholeD');
    if (gm) gm.setAttribute('gradientTransform', counter);
    if (gh) gh.setAttribute('gradientTransform', counter);
  }

  function applyCapabilities() {
    const isReal = linkMode !== 'demo' && activeCaps;
    $('modes').querySelectorAll('button').forEach((b) => {
      b.disabled = isReal ? !activeCaps.modes.includes(b.textContent) : false;
      b.classList.toggle('pending', !!(pendingControl && pendingControl.tray === 'modes' && pendingControl.value === b.textContent));
    });
    $('steps').querySelectorAll('button').forEach((b) => {
      const s = +b.dataset.step;
      b.disabled = isReal ? !activeCaps.steps.includes(s) : false;
      b.classList.toggle('pending', !!(pendingControl && pendingControl.tray === 'steps' && pendingControl.value === s));
    });
    $('filters').querySelectorAll('button').forEach((b) => {
      const v = b.dataset.bw;
      b.disabled = isReal ? !activeCaps.bws.includes(v) : false;
      b.classList.toggle('pending', !!(pendingControl && pendingControl.tray === 'filters' && pendingControl.value === v));
    });
  }

  function draw() {
    const p = (freq / 1e6).toFixed(6).split('.');
    const html = `${p[0]}.${p[1].slice(0, 3)}<span class="fine">${p[1].slice(3)}</span><span style="font-size:10px;letter-spacing:0"> MHz</span>`;
    for (const id of ['tFreq', 'rFreq']) $(id).innerHTML = html;
    for (const id of ['tMode', 'rMode']) $(id).textContent = mode;
    for (const id of ['tBand', 'rBand']) $(id).textContent = band();
    $('tStep').textContent = 'STEP ' + fmtStep();
    $('dialStep').textContent = fmtStep();
    const bwLabel = /^\d/.test(String(bw)) ? `BW ${bw} kHz` : `BW ${bw}`;
    for (const id of ['tBw', 'rBw']) $(id).textContent = bwLabel;
    knob.setAttribute('aria-valuenow', freq);
    $('modes').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.textContent === mode));
    $('steps').querySelectorAll('button').forEach((b) => b.classList.toggle('active', +b.dataset.step === step));
    $('bands').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.textContent.replace('m', ' m') === band()));
    $('filters').querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.bw === bw));
    applyCapabilities();
    drawDial();
  }

  function freqLimits() {
    return linkMode === 'demo' ? [100000, 64000000] : [150000, 63999990];
  }

  function tune(n, turn = true) {
    const [lo, hi] = freqLimits();
    freq = Math.max(lo, Math.min(hi, freq + n * step));
    if (turn) rot += n * 3.6;
    hapticTick();
    draw();
    if (isLiveLink() && adapter) {
      adapter.queueKnobSteps(n);
    }
  }

  // ---- Interacción táctil / puntero / rueda / teclado del dial (§5) ----
  function angleAt(e) {
    const r = knob.ownerSVGElement.getBoundingClientRect();
    const x = e.clientX - r.left - r.width / 2;
    const y = e.clientY - r.top - r.height / 2;
    return Math.hypot(x, y) < r.width * 0.075 ? null : Math.atan2(y, x) * 180 / Math.PI;
  }

  knob.addEventListener('pointerdown', (e) => {
    if (pointer !== null) return;
    const a = angleAt(e);
    if (a === null) return;
    e.preventDefault();
    pointer = e.pointerId;
    knob.setPointerCapture(pointer);
    last = a;
    carry = 0;
  });

  knob.addEventListener('pointermove', (e) => {
    if (e.pointerId !== pointer) return;
    const a = angleAt(e);
    if (a === null) { last = null; return; }
    if (last === null) { last = a; return; }
    const d = (a - last + 540) % 360 - 180;
    last = a;
    rot += d;
    carry += d;
    const n = Math.trunc(carry / 3.6);
    if (n) {
      carry -= n * 3.6;
      tune(n, false);
    } else {
      drawDial();
    }
  });

  function endPointer(e) {
    if (e.pointerId === pointer) {
      pointer = null;
      last = null;
      carry = 0;
    }
  }
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((t) => knob.addEventListener(t, endPointer));

  knob.addEventListener('wheel', (e) => {
    e.preventDefault();
    tune(e.deltaY < 0 ? 1 : -1);
  }, { passive: false });

  knob.addEventListener('keydown', (e) => {
    if (['ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      tune(['ArrowRight', 'ArrowUp'].includes(e.key) ? 1 : -1);
    }
  });

  // ---- Controles de bandeja (en modo live esperan confirmación de la radio, §5 y §7) ----
  $('modes').querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      if (b.disabled) return;
      const want = b.textContent;
      hapticTick();
      if (isLiveLink() && adapter) {
        pendingControl = { tray: 'modes', value: want };
        applyCapabilities();
        adapter.queueMode(want);
      } else if (linkMode === 'demo') {
        mode = want;
        draw();
      }
    };
  });

  $('steps').querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      if (b.disabled) return;
      const want = +b.dataset.step;
      hapticTick();
      if (isLiveLink() && adapter) {
        pendingControl = { tray: 'steps', value: want };
        applyCapabilities();
        adapter.queueStep(want);
      } else if (linkMode === 'demo') {
        step = want;
        draw();
      }
    };
  });

  $('filters').querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      if (b.disabled) return;
      const want = b.dataset.bw;
      hapticTick();
      if (isLiveLink() && adapter) {
        pendingControl = { tray: 'filters', value: want };
        applyCapabilities();
        adapter.queueBw(want);
      } else if (linkMode === 'demo') {
        bw = want;
        draw();
      }
    };
  });

  $('bands').querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      const wantF = +b.dataset.f;
      const wantM = b.dataset.m;
      hapticTick();
      if (isLiveLink() && adapter) {
        const caps = adapter.capabilitiesFor(wantF, wantM);
        const effM = caps.modes.includes(wantM) ? wantM : 'AM';
        pendingControl = { tray: 'modes', value: effM };
        applyCapabilities();
        adapter.queueDirectFrequency(wantF, effM);
      } else if (linkMode === 'demo') {
        freq = wantF;
        mode = wantM;
        draw();
      }
    };
  });

  // ---- Entrada directa en MHz (acepta punto, coma decimal de iOS español y kHz enteros) ----
  function parseFrequencyInput(raw) {
    const clean = String(raw || '').trim().replace(',', '.').replace(/\s*(mhz|khz)\s*$/i, (_, u) => ` ${u.toLowerCase()}`);
    if (!clean) return null;
    const parts = clean.split(' ');
    const num = Number(parts[0]);
    if (!Number.isFinite(num) || num <= 0) return null;
    if (parts[1] === 'khz' || (!parts[0].includes('.') && num >= 100)) {
      return Math.round(num * 1e3);
    }
    return Math.round(num * 1e6);
  }

  function toggleEntry() {
    $('entry').hidden = !$('entry').hidden;
    $('freqInput').classList.remove('bad');
    $('freqInput').value = (freq / 1e6).toFixed(6);
    if (!$('entry').hidden) {
      $('freqInput').focus();
      try { $('freqInput').select(); } catch { /* ignore */ }
    }
  }

  $('tFreq').onclick = toggleEntry;
  $('tFreq').onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleEntry();
    }
  };

  $('entry').onsubmit = (e) => {
    e.preventDefault();
    const hz = parseFrequencyInput($('freqInput').value);
    const [lo, hi] = freqLimits();
    if (hz !== null && hz >= lo && hz <= hi) {
      $('freqInput').classList.remove('bad');
      $('entry').hidden = true;
      if (isLiveLink() && adapter) {
        adapter.queueDirectFrequency(hz, null);
      } else if (linkMode === 'demo') {
        freq = hz;
        draw();
      }
    } else {
      $('freqInput').classList.add('bad');
    }
  };

  // ---- S-meter con amortiguación balística uniforme basada en delta temporal (§6) ----
  let demoTimer = null;
  let currentDb = -127;
  let targetDb = -127;
  let animFrame = 0;
  let lastAnimTs = 0;
  let realReading = { valid: false, sText: '—', rssiDbm: null, snrDb: null };

  function setNeedleAngleFromDb(v) {
    const a = angle(v);
    $('dgneedle').setAttribute('transform', `rotate(${a} 210 257)`);
    $('dgshadow').setAttribute('transform', `rotate(${a} 210 257)`);
  }

  function renderMeter(v) {
    setNeedleAngleFromDb(v);
    if (linkMode === 'demo') {
      $('sigSrc').textContent = 'RF SIGNAL · DEMO';
      $('rssiLbl').textContent = 'RSSI SIMULADO';
      $('snrLbl').textContent = 'SNR SIMULADO';
      $('fdglevel').textContent = v <= -73
        ? 'S' + Math.max(0, Math.min(9, Math.round((v + 127) / 6)))
        : 'S9 +' + Math.round(v + 73);
      $('fdgrssi').textContent = '−' + Math.round(-v) + ' dBm';
      $('fdgsnr').textContent = Math.max(0, Math.round(v + 103)) + ' dB';
    } else if (linkMode === 'sim' || linkMode === 'connected') {
      const isSim = linkMode === 'sim';
      $('sigSrc').textContent = isSim ? 'RF SIGNAL · SIM BLE' : 'RF SIGNAL · RT-950 PRO';
      $('rssiLbl').textContent = isSim ? 'RSSI (SIM)' : 'RSSI';
      $('snrLbl').textContent = isSim ? 'SNR (SIM)' : 'SNR';
      if (!realReading.valid) {
        $('fdglevel').textContent = '—';
        $('fdgrssi').textContent = '—';
        $('fdgsnr').textContent = '—';
      } else {
        $('fdglevel').textContent = realReading.sText;
        $('fdgrssi').textContent = realReading.rssiDbm !== null
          ? '−' + Math.round(-realReading.rssiDbm) + ' dBm'
          : '—';
        $('fdgsnr').textContent = realReading.snrDb !== null
          ? Math.round(realReading.snrDb) + ' dB'
          : '—';
      }
    } else {
      $('sigSrc').textContent = 'RF SIGNAL · SIN DATOS';
      $('rssiLbl').textContent = 'RSSI';
      $('snrLbl').textContent = 'SNR';
      $('fdglevel').textContent = '—';
      $('fdgrssi').textContent = '—';
      $('fdgsnr').textContent = '—';
    }
  }

  function animate(ts) {
    const dt = lastAnimTs ? Math.min(0.1, Math.max(0.001, (ts - lastAnimTs) / 1000)) : (1 / 60);
    lastAnimTs = ts;
    const tau = targetDb > currentDb ? 0.065 : 0.18;
    const alpha = 1 - Math.exp(-dt / tau);
    currentDb += (targetDb - currentDb) * alpha;
    renderMeter(currentDb);
    if (Math.abs(targetDb - currentDb) > 0.05) {
      animFrame = requestAnimationFrame(animate);
    } else {
      currentDb = targetDb;
      renderMeter(currentDb);
      animFrame = 0;
      lastAnimTs = 0;
    }
  }

  function moveMeter(v) {
    targetDb = Math.max(-127, Math.min(-13, v));
    if (!animFrame) {
      lastAnimTs = 0;
      animFrame = requestAnimationFrame(animate);
    }
  }

  function stopDemoSignal() {
    clearInterval(demoTimer);
    demoTimer = null;
    $('fdgstart').classList.remove('active');
    $('fdgstop').classList.add('active');
    moveMeter(-127);
  }

  $('fdgstart').onclick = () => {
    if (linkMode !== 'demo' || demoTimer) return;
    $('fdgstart').classList.add('active');
    $('fdgstop').classList.remove('active');
    moveMeter(-91);
    demoTimer = setInterval(() => moveMeter(-105 + Math.random() * 40), 420);
  };
  $('fdgstop').onclick = stopDemoSignal;

  // ---- Navegación entre vistas SINTONIZAR / RECEPCIÓN (§3) ----
  function view(rx) {
    $('tuning').hidden = rx;
    $('reception').hidden = !rx;
    $('tabTune').classList.toggle('active', !rx);
    $('tabRx').classList.toggle('active', rx);
    if (!rx && linkMode === 'demo') stopDemoSignal();
    draw();
    renderMeter(currentDb);
    window.scrollTo(0, 0);
  }

  $('tabTune').onclick = $('back').onclick = () => view(false);
  $('tabRx').onclick = $('listen').onclick = () => view(true);

  // ---- Gestión de enlace DEMO / SIM BLE / BLE REAL ----
  function updateLinkUi(state, infoText) {
    const pill = $('linkPill');
    const demoBtns = $('demoButtons');
    const footLeft = $('footLeft');
    $('pinForm').hidden = state !== 'pin';

    if (state === 'demo') {
      linkMode = 'demo';
      activeCaps = null;
      pendingControl = null;
      pill.dataset.s = 'demo';
      pill.textContent = '● DEMO';
      if (footLeft) footLeft.textContent = 'RT-950 PRO · DEMO';
      demoBtns.hidden = false;
      $('btnDemo').classList.add('active');
      $('btnConnect').classList.remove('active');
      $('btnSim').classList.remove('active');
      $('linkInfo').textContent = infoText || 'Modo DEMO: sin radio conectada. Los valores de señal son locales de ejemplo.';
      showSyncBanner('ok', '');
      stopDemoSignal();
      if (window.FicoSections) window.FicoSections.onLinkModeChanged('demo');
    } else if (state === 'connecting' || state === 'pin') {
      stopDemoSignal();
      linkMode = 'connecting';
      pill.dataset.s = 'connecting';
      pill.textContent = state === 'pin' ? '● PIN BLE' : '● CONECTANDO';
      if (footLeft) footLeft.textContent = 'RT-950 PRO · CONECTANDO';
      demoBtns.hidden = true;
      $('linkInfo').textContent = infoText || 'Negociando enlace Ferrite…';
      if (state === 'pin') {
        $('linkPanel').hidden = false;
        pill.setAttribute('aria-expanded', 'true');
        $('pinInput').value = '';
        $('pinInput').focus();
      }
      realReading = { valid: false, sText: '—', rssiDbm: null, snrDb: null };
      moveMeter(-127);
    } else if (state === 'sim') {
      stopDemoSignal();
      linkMode = 'sim';
      pill.dataset.s = 'sim';
      pill.textContent = '● SIM BLE';
      if (footLeft) footLeft.textContent = 'RT-950 PRO · SIM BLE';
      demoBtns.hidden = true;
      $('btnSim').classList.add('active');
      $('btnConnect').classList.remove('active');
      $('btnDemo').classList.remove('active');
      $('linkInfo').textContent = infoText || 'SIMULADOR BLE local (protocolo COBS+CRC16 real) · RX ONLY.';
      if (window.FicoSections) window.FicoSections.onLinkModeChanged('sim');
    } else if (state === 'connected') {
      stopDemoSignal();
      linkMode = 'connected';
      pill.dataset.s = 'connected';
      pill.textContent = '● BLE REAL';
      if (footLeft) footLeft.textContent = 'RT-950 PRO · BLE REAL';
      demoBtns.hidden = true;
      $('btnConnect').classList.add('active');
      $('btnSim').classList.remove('active');
      $('btnDemo').classList.remove('active');
      $('linkInfo').textContent = infoText || 'BLE REAL conectado a RT-950 PRO · RX ONLY.';
      if (window.FicoSections) window.FicoSections.onLinkModeChanged('connected');
    } else {
      stopDemoSignal();
      linkMode = 'disconnected';
      pendingControl = null;
      pill.dataset.s = 'disconnected';
      pill.textContent = '● SIN RADIO';
      if (footLeft) footLeft.textContent = 'RT-950 PRO · SIN RADIO';
      demoBtns.hidden = true;
      $('btnConnect').classList.remove('active');
      $('btnSim').classList.remove('active');
      $('btnDemo').classList.remove('active');
      $('linkInfo').textContent = infoText || 'Desconectado. El dial y las vistas conservan el último estado conocido.';
      realReading = { valid: false, sText: '—', rssiDbm: null, snrDb: null };
      moveMeter(-127);
      if (window.FicoSections) window.FicoSections.onLinkModeChanged('disconnected');
    }
    draw();
    renderMeter(currentDb);
  }

  $('linkPill').onclick = () => {
    const open = $('linkPanel').hidden;
    $('linkPanel').hidden = !open;
    $('linkPill').setAttribute('aria-expanded', String(open));
  };

  if (adapter) {
    adapter.onConnection = (st, msg) => updateLinkUi(st, msg);
    adapter.onSyncStatus = (kind, text) => {
      const retryFn = (kind === 'error' || kind === 'warn') && window.FicoSections
        ? () => window.FicoSections.retryCurrentSync()
        : null;
      showSyncBanner(kind, text, retryFn);
    };
    adapter.onState = (st) => {
      const activelyTurning = pointer !== null || adapter.hasPendingTune();
      if (!activelyTurning) {
        freq = st.freqHz;
      }
      mode = st.mode;
      step = st.stepHz;
      bw = st.bw;
      activeCaps = st.capabilities;
      pendingControl = null;
      realReading = st.signal;
      draw();
      moveMeter(st.signal.valid ? st.signal.eqDbm : -127);
    };

    let pairing = false;
    $('btnAllBle').onclick = () => pairRadio('scanAll');
    $('btnConnect').onclick = () => pairRadio('auto');
    async function pairRadio(kind) {
      if (pairing) return;
      pairing = true;
      $('btnAllBle').disabled = $('btnConnect').disabled = true;
      $('btnConnect').classList.add('active');
      $('btnSim').classList.remove('active');
      $('btnDemo').classList.remove('active');
      try {
        const res = await adapter.connect(kind);
        if (!res.needPin) {
          $('linkPanel').hidden = true;
          $('linkPill').setAttribute('aria-expanded', 'false');
        }
      } catch (err) {
        $('linkPanel').hidden = false;
        $('linkPill').setAttribute('aria-expanded','true');
        if (err.name === 'NotFoundError') $('linkInfo').textContent = 'No se eligió una radio o falta el servicio FFE0. Probá buscar todos los BLE.';
      } finally {
        pairing = false;
        $('btnAllBle').disabled = $('btnConnect').disabled = false;
      }
    };

    $('btnSim').onclick = async () => {
      $('btnSim').classList.add('active');
      $('btnConnect').classList.remove('active');
      $('btnDemo').classList.remove('active');
      try {
        await adapter.connect('sim');
        $('linkPanel').hidden = true;
        $('linkPill').setAttribute('aria-expanded', 'false');
      } catch { /* ignore */ }
    };

    $('btnDemo').onclick = async () => {
      await adapter.disconnect(true);
      updateLinkUi('demo');
      $('linkPanel').hidden = true;
      $('linkPill').setAttribute('aria-expanded', 'false');
    };

    $('pinForm').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await adapter.submitPin($('pinInput').value);
        $('linkPanel').hidden = true;
        $('linkPill').setAttribute('aria-expanded', 'false');
      } catch (err) {
        $('linkInfo').textContent = `PIN rechazado: ${err.message}`;
      }
    };
  }

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  draw();
  renderMeter(-127);
  if ($('footLeft')) $('footLeft').textContent = 'RT-950 PRO · DEMO';

  window.FicoApp = {
    adapter,
    isLiveLink,
    getLinkMode: () => linkMode,
    showSyncBanner,
    tuneDirectFromExternal(hz, m) {
      if (isLiveLink() && adapter) {
        adapter.queueDirectFrequency(hz, m || null);
      } else if (linkMode === 'demo') {
        freq = hz;
        if (m) mode = m;
        draw();
      }
    },
  };

  if (location.hash === '#recepcion') view(true);
  const params = new URLSearchParams(location.search);
  if (params.has('sim') && adapter) {
    const startScreen = params.get('start') || 'Home';
    adapter.connect('sim', {
      pin: params.get('pin') || null,
      startScreen,
      locked: params.get('locked') === '1',
      ferriteF: params.get('legacy') !== '1',
    }).catch(() => {});
  }
})();
