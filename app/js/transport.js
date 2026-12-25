/* FICO TUNE — Adaptadores BLE de Baja Latencia (Capacitor CoreBluetooth/Android, Web Bluetooth/Bluefy y Simulador Ferrite 0.9.8)
 * Optimizado para respuesta inmediata del dial:
 * - Pacing inteligente por intervalo real (0 ms de espera artificial en tramas <= 20 B espaciadas, >= 25 ms garantizados entre ráfagas).
 * - Coalescencia de pasos KNOB (±20) sin bloqueo por lectura completa UI(0) en cada clic.
 * - Confirmación reactiva mediante deltas ligeros de Live View (SUBSCRIBE SUB_UI, ~25 B) + reconciliación suave al soltar.
 */
(() => {
  'use strict';

  const FL = window.FerriteLink;
  const enc = new TextEncoder();

  function detectBleBackend() {
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.BluetoothLe) {
      return 'capacitor';
    }
    if (typeof navigator !== 'undefined' && navigator.bluetooth && typeof navigator.bluetooth.requestDevice === 'function') {
      return 'webble';
    }
    return 'none';
  }

  function isIOSDevice() {
    if (typeof navigator === 'undefined') return false;
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  /** Transporte Web Bluetooth estándar (Android Chrome, Desktop Chrome/Edge, y Bluefy en iPhone 15). */
  class WebBlePort {
    constructor() {
      this.onData = null;
      this.onClose = null;
      this.device = null;
      this.ch = null;
      this._q = Promise.resolve();
      this._lastChunkAt = 0;
    }

    async connect() {
      if (!navigator.bluetooth) {
        throw new Error(isIOSDevice()
          ? 'Safari iOS bloquea Web Bluetooth. Abre esta URL HTTPS en Bluefy (App Store) o usa la app Capacitor iOS.'
          : 'Web Bluetooth requiere HTTPS o localhost en Chrome/Edge.');
      }
      this.device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [0xFFE0] }],
        optionalServices: [FL.BLE_SERVICE_UUID],
      });
      this.device.addEventListener('gattserverdisconnected', () => {
        if (this.onClose) this.onClose();
      });
      const server = await this.device.gatt.connect();
      const svc = await server.getPrimaryService(0xFFE0);
      this.ch = await svc.getCharacteristic(0xFFE1);
      this.ch.addEventListener('characteristicvaluechanged', (e) => {
        const v = e.target.value;
        if (this.onData) this.onData(new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice());
      });
      await this.ch.startNotifications();
      return this.device.name || 'RT-950 PRO';
    }

    write(bytes) {
      const run = async () => {
        for (let i = 0; i < bytes.length; i += FL.BLE_CHUNK) {
          const elapsed = performance.now() - this._lastChunkAt;
          if (elapsed < FL.BLE_PACE_MS) {
            await FL.sleep(FL.BLE_PACE_MS - elapsed);
          }
          const part = bytes.slice(i, i + FL.BLE_CHUNK);
          if (this.ch.writeValueWithoutResponse) await this.ch.writeValueWithoutResponse(part);
          else await this.ch.writeValue(part);
          this._lastChunkAt = performance.now();
        }
      };
      const p = this._q.then(run, run);
      this._q = p.catch(() => {});
      return p;
    }

    async close() {
      try { if (this.ch) await this.ch.stopNotifications(); } catch { /* ignore */ }
      try { if (this.device && this.device.gatt.connected) this.device.gatt.disconnect(); } catch { /* ignore */ }
    }
  }

  /** Transporte nativo Capacitor (@capacitor-community/bluetooth-le) — CoreBluetooth en iPhone 15 y GATT en APK Android. */
  class CapacitorBlePort {
    constructor() {
      this.onData = null;
      this.onClose = null;
      this.deviceId = null;
      this.ble = window.Capacitor.Plugins.BluetoothLe;
      this._q = Promise.resolve();
      this._lastChunkAt = 0;
    }

    async connect() {
      await this.ble.initialize();
      const dev = await this.ble.requestDevice({
        services: [FL.BLE_SERVICE_UUID],
      });
      this.deviceId = dev.deviceId;
      await this.ble.connect({
        deviceId: this.deviceId,
        onDisconnect: () => { if (this.onClose) this.onClose(); },
      });
      await this.ble.startNotifications({
        deviceId: this.deviceId,
        service: FL.BLE_SERVICE_UUID,
        characteristic: FL.BLE_CHAR_UUID,
      }, (res) => {
        if (!this.onData || !res || !res.value) return;
        if (typeof res.value === 'string') {
          const hex = res.value.replace(/\s+/g, '');
          const arr = new Uint8Array(hex.length / 2);
          for (let i = 0; i < arr.length; i++) arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
          this.onData(arr);
        } else if (res.value.buffer) {
          this.onData(new Uint8Array(res.value.buffer, res.value.byteOffset, res.value.byteLength).slice());
        }
      });
      return dev.name || 'RT-950 PRO';
    }

    write(bytes) {
      const run = async () => {
        for (let i = 0; i < bytes.length; i += FL.BLE_CHUNK) {
          const elapsed = performance.now() - this._lastChunkAt;
          if (elapsed < FL.BLE_PACE_MS) {
            await FL.sleep(FL.BLE_PACE_MS - elapsed);
          }
          const part = bytes.slice(i, i + FL.BLE_CHUNK);
          let hex = '';
          for (let k = 0; k < part.length; k++) hex += part[k].toString(16).padStart(2, '0');
          await this.ble.writeWithoutResponse({
            deviceId: this.deviceId,
            service: FL.BLE_SERVICE_UUID,
            characteristic: FL.BLE_CHAR_UUID,
            value: hex,
          });
          this._lastChunkAt = performance.now();
        }
      };
      const p = this._q.then(run, run);
      this._q = p.catch(() => {});
      return p;
    }

    async close() {
      if (!this.deviceId) return;
      try {
        await this.ble.stopNotifications({
          deviceId: this.deviceId,
          service: FL.BLE_SERVICE_UUID,
          characteristic: FL.BLE_CHAR_UUID,
        });
      } catch { /* ignore */ }
      try { await this.ble.disconnect({ deviceId: this.deviceId }); } catch { /* ignore */ }
    }
  }

  /** Simulador de protocolo Ferrite 0.9.8 (COBS+CRC16 real, chunks de 20 B, MENU 0 3 3 -> Screen::Hf, SI4732/Chip1). */
  class SimFerritePort {
    constructor(opts = {}) {
      this.onData = null;
      this.onClose = null;
      this.rx = new FL.Deframer();
      this.pin = opts.pin || null;
      this.authed = !this.pin;
      this.screen = opts.startInHf ? 'Hf' : 'Home';
      this.menuSeq = '';
      this.freq = opts.freqHz || 7074000;
      this.mode = opts.mode || 'LSB';
      this.stepIdx = 2; // 100 Hz en SSB
      this.bwIdx = 0;   // 3 kHz en SSB
      this.entryDigits = '';
      this.entryDot = false;
      this.pendingPages = [];
      this.subUi = false;
      this.evSeq = 0;
      this.lvSeq = 0;
      this._qsbTimer = null;
      this._urgentTimer = null;
      this.rssi = -85;
      this.snr = 18;
    }

    _rxKind() {
      if (this.freq >= 18000000) return 2;
      return ['USB', 'LSB', 'CW'].includes(this.mode) ? 1 : 0;
    }

    _stepsList() {
      return [
        [1000, 5000, 9000, 10000],
        [10, 50, 100, 1000],
        [5000, 10000, 12500, 25000],
      ][this._rxKind()];
    }

    _stepNames() {
      return [
        ['1 kHz', '5 kHz', '9 kHz', '10 kHz'],
        ['10 Hz', '50 Hz', '100 Hz', '1 kHz'],
        ['5 kHz', '10 kHz', '12.5 kHz', '25 kHz'],
      ][this._rxKind()];
    }

    _bwNames() {
      return [
        ['6 kHz', '4 kHz', '3 kHz', '2 kHz'],
        ['3 kHz', '2.2 kHz', '1.2 kHz', '0.5 kHz'],
        ['Wide', 'Narrow'],
      ][this._rxKind()];
    }

    _allowedModes() {
      return this.freq >= 18000000 ? ['AM', 'FM'] : ['AM', 'USB', 'LSB', 'CW'];
    }

    _clampMode() {
      const ok = this._allowedModes();
      if (!ok.includes(this.mode)) this.mode = this.freq >= 18000000 ? 'FM' : 'AM';
      const maxBw = this._rxKind() === 2 ? 1 : 3;
      if (this.bwIdx > maxBw) this.bwIdx = 0;
    }

    _bandName() {
      const f = this.freq;
      for (const [lo, hi, n] of [
        [153000, 279000, 'LW'], [530000, 1710000, 'MW'], [1800000, 2000000, '160 m'],
        [3500000, 4000000, '80 m'], [5900000, 6200000, '49 m'], [7000000, 7200000, '40 m'],
        [7200000, 7450000, '41 m'], [9400000, 9900000, '31 m'], [10100000, 10150000, '30 m'],
        [11600000, 12100000, '25 m'], [14000000, 14350000, '20 m'], [15100000, 15800000, '19 m'],
        [18068000, 18168000, '17 m'], [21000000, 21450000, '15 m'], [24890000, 24990000, '12 m'],
        [26965000, 27405000, 'CB'], [28000000, 29700000, '10 m'], [50000000, 54000000, '6 m'],
      ]) {
        if (f >= lo && f <= hi) return n;
      }
      return '';
    }

    _signalText() {
      const d = Math.round(this.rssi);
      const sPart = d <= -73
        ? `S${Math.max(0, Math.min(9, Math.floor(Math.max(0, d + 127) / 6)))}`
        : `S9+${Math.floor((d + 73) / 10) * 10}`;
      return this.freq >= 18000000 ? sPart : `${sPart}  SNR ${Math.max(0, Math.round(this.snr))}`;
    }

    async connect() {
      this._qsbTimer = setInterval(() => {
        const t = Date.now() / 1000;
        const base = (this.freq >= 7000000 && this.freq <= 7300000) ? -83
          : (this.freq >= 11600000 && this.freq <= 12100000) ? -67
          : (this.freq >= 14000000 && this.freq <= 14350000) ? -89
          : -98;
        this.rssi = base + Math.sin(t * 1.1) * 7 + Math.cos(t * 2.7) * 3;
        this.snr = Math.max(0, Math.round((this.rssi + 112) * 0.72));
        if (this.subUi && this.authed) this._pushLiveViewFull();
      }, 600);
      return 'RT-950 PRO (Sim)';
    }

    async write(bytes) {
      for (let i = 0; i < bytes.length; i += FL.BLE_CHUNK) {
        const chunk = bytes.slice(i, i + FL.BLE_CHUNK);
        for (const f of this.rx.push(chunk)) this._handle(f);
        await FL.sleep(2);
      }
    }

    _sendWire(wire) {
      setTimeout(async () => {
        for (let i = 0; i < wire.length; i += FL.BLE_CHUNK) {
          if (this.onData) this.onData(wire.slice(i, i + FL.BLE_CHUNK));
          await FL.sleep(3);
        }
      }, 5);
    }

    _reply(f, status, rest = []) {
      this._sendWire(FL.buildFrame(f.ty | FL.ANSWER, f.seq, [status, ...rest], true));
    }

    _uiLines() {
      const bar = 'bar lock=0 scan=0 watch=0 inbox=0 alert=0 gps=fix bt_on=1 bt=1 battery=86 low=0 cutoff=0 dry=0 lpm=0 vox=0 clock=14:30 utc=1 call="CX0048"';
      if (this.screen !== 'Hf') {
        return [
          'screen Home "Home" title=""',
          'state dark=0 locked=0 active=A keyed=- remote=0 mode=off fm=0',
          bar,
          'card A active=1 head="VFO · VHF" state="idle" freq=145.50000 name="" mode="FM" tone="" shift="" power="LOW" s="S0" meter=0 rx=0 scan=0 kind=slot',
          'hints "SLOT" "A·B·C" "OK" "Quick"',
        ];
      }
      const f5 = (Math.floor(this.freq / 10) / 100000).toFixed(5);
      const rx = this.freq >= 18000000 ? 'CHIP 1' : 'SI4732';
      const step = this._stepNames()[this.stepIdx % 4];
      const bw = this._bwNames()[this.bwIdx % this._bwNames().length];
      return [
        'screen Hf "HF mode" title="HF"',
        'state dark=0 locked=0 active=A keyed=- remote=0 mode=hf fm=0',
        bar,
        `hf freq=${f5} band="${this._bandName()}" rx="${rx}" mode="${this.mode}" step="${step}" bw="${bw}" bfo="BFO 0" signal="${this._signalText()}" entry="${this.entryDigits}" tx=0 seek=0`,
        'hints "Knob" "Tune" "<>" "Step" "Hold MENU" "More"',
      ];
    }

    _scheduleUrgentLiveView() {
      if (!this.subUi || !this.authed) return;
      clearTimeout(this._urgentTimer);
      // En sub.rs real de Ferrite: urgent = 100 ms tras KEY/KNOB
      this._urgentTimer = setTimeout(() => this._pushLiveViewFull(), 85);
    }

    _pushLiveViewFull() {
      const lines = this._uiLines();
      let h = 0x811C9DC5;
      const ops = [];
      for (let idx = 0; idx < lines.length; idx++) {
        const b = Array.from(enc.encode(lines[idx]));
        for (const c of b) h = Math.imul((h ^ c) >>> 0, 0x01000193) >>> 0;
        h = Math.imul((h ^ 0x0A) >>> 0, 0x01000193) >>> 0;
        ops.push((0 << 6) | idx, b.length, ...b);
      }
      this.lvSeq = (this.lvSeq + 1) & 0xFF;
      const check = h & 0xFFFF;
      const evPayload = [FL.SUB.EV_UI, this.lvSeq, 1, check & 0xFF, (check >> 8) & 0xFF, lines.length, ...ops];
      if (evPayload.length <= FL.MAX_PAYLOAD) {
        this.evSeq = (this.evSeq + 1) & 0xFF;
        this._sendWire(FL.buildFrame(FL.MSG.EVENT, this.evSeq, evPayload, true));
      }
    }

    _handleKey(k, act) {
      if (k === FL.KNOB) {
        if (this.screen === 'Hf') {
          const delta = (act << 24) >> 24;
          const stepHz = this._stepsList()[this.stepIdx % 4];
          this.freq = Math.max(150000, Math.min(63999990, this.freq + delta * stepHz));
          this._clampMode();
        }
        return;
      }
      if (act !== FL.KEY_ACT.SHORT) return;
      const C = FL.KEY_CODES;
      if (this.screen !== 'Hf') {
        if (k === C.BACK) { this.menuSeq = ''; return; }
        if (k === C.MENU) { this.menuSeq = 'M'; return; }
        if (this.menuSeq === 'M' && k === C['0']) { this.menuSeq = 'M0'; return; }
        if (this.menuSeq === 'M0' && k === C['3']) { this.menuSeq = 'M03'; return; }
        if (this.menuSeq === 'M03' && k === C['3']) { this.menuSeq = ''; this.screen = 'Hf'; return; }
        return;
      }
      const digitEntry = Object.entries(C).find(([name, code]) => code === k && /^[0-9]$/.test(name));
      if (digitEntry) {
        if (this.entryDigits.replace('.', '').length < 8) this.entryDigits += digitEntry[0];
        return;
      }
      if (this.entryDigits.length > 0) {
        if (k === C.STAR && !this.entryDot) {
          this.entryDigits += '.';
          this.entryDot = true;
          return;
        }
        if (k === C.MENU || (k === C.STAR && this.entryDot)) {
          const v = parseFloat(this.entryDigits);
          const hz = this.entryDot ? Math.round(v * 1e6) : Math.round(v * 1e3);
          if (hz >= 150000 && hz < 64000000) {
            this.freq = Math.round(hz / 10) * 10;
            this._clampMode();
          }
          this.entryDigits = '';
          this.entryDot = false;
          return;
        }
        if (k === C.BACK || k === C.LEFT) {
          this.entryDigits = '';
          this.entryDot = false;
          return;
        }
      }
      if (k === C.SIDE2) {
        const order = ['AM', 'USB', 'LSB', 'CW', 'FM'].filter((m) => this._allowedModes().includes(m));
        const idx = order.indexOf(this.mode);
        this.mode = order[(idx + 1) % order.length];
        if (['USB', 'LSB', 'CW'].includes(this.mode)) this.stepIdx = 2;
        this._clampMode();
      } else if (k === C.LEFT) {
        this.stepIdx = Math.min(3, this.stepIdx + 1);
      } else if (k === C.RIGHT) {
        this.stepIdx = Math.max(0, this.stepIdx - 1);
      } else if (k === C.STAR) {
        const maxBw = this._rxKind() === 2 ? 1 : 3;
        this.bwIdx = Math.min(maxBw, this.bwIdx + 1);
      } else if (k === C.HASH) {
        this.bwIdx = Math.max(0, this.bwIdx - 1);
      }
    }

    _handle(f) {
      const p = f.payload;
      if (f.ty === FL.MSG.HELLO) {
        this.subUi = false;
        const ver = FL.ascii('FICO 0.9.8');
        return this._reply(f, 0, [FL.PROTOCOL, 240, this.authed ? 1 : 0, ver.length, ...ver, 0, 0, 3, 3, 1, 0, 0, 0]);
      }
      if (f.ty === FL.MSG.AUTH) {
        const given = String.fromCharCode(...p);
        if (this.authed || given === this.pin) {
          this.authed = true;
          return this._reply(f, 0);
        }
        return this._reply(f, 4);
      }
      if (!this.authed) return this._reply(f, 5);

      switch (f.ty) {
        case FL.MSG.INFO: {
          const ver = FL.ascii('FICO 0.9.8');
          const call = FL.ascii('CX0048');
          return this._reply(f, 0, [ver.length, ...ver, 48, 0, 3, 0, 2, 120, 0, 2, call.length, ...call, 0, ...new Array(12).fill(0), 3, 3]);
        }
        case FL.MSG.UI: {
          const bytes = Array.from(enc.encode(this._uiLines().join('\n') + '\n'));
          this.pendingPages = [];
          for (let i = 0; i < bytes.length; i += 200) this.pendingPages.push(bytes.slice(i, i + 200));
          const first = this.pendingPages.shift() || [];
          return this._reply(f, 0, [this.pendingPages.length ? 1 : 0, ...first]);
        }
        case FL.MSG.MORE: {
          const nxt = this.pendingPages.shift();
          return this._reply(f, 0, nxt ? [this.pendingPages.length ? 1 : 0, ...nxt] : [0]);
        }
        case FL.MSG.KEY:
          this._handleKey(p[0], p[1]);
          this._scheduleUrgentLiveView();
          return this._reply(f, 0);
        case FL.MSG.SUBSCRIBE:
          this.subUi = !!(p[0] & FL.SUB.UI);
          this._reply(f, 0, [p[0], 1]);
          if (this.subUi && !(p[2] & FL.SUB.RENEW)) setTimeout(() => this._pushLiveViewFull(), 30);
          return;
        default:
          return this._reply(f, 2);
      }
    }

    async close() {
      clearInterval(this._qsbTimer);
      clearTimeout(this._urgentTimer);
      this._qsbTimer = null;
      if (this.onClose) this.onClose();
    }
  }

  /** Controlador HF de baja latencia:
   * - Durante giros del dial envía únicamente tramas cortas KNOB (7 bytes, ~60-85 ms RTT) sin bloquear con UI(0).
   * - Recibe confirmación asíncrona por deltas LiveView (EVENT 0x51, ~25-40 bytes) o fallback silencioso tras 480 ms.
   */
  class FerriteHfAdapter {
    constructor() {
      this.port = null;
      this.session = null;
      this.connected = false;
      this.awaitingPin = false;
      this.deviceName = '';
      this.radioInfo = null;
      this.onState = null;
      this.onConnection = null;

      this._renewTimer = null;
      this._settleTimer = null;
      this._knobAccum = 0;
      this._flushing = false;
      this._pendingOp = null;
      this._lastKnobSentAt = 0;
      this._lastLiveAt = 0;
      this.lastConfirmed = null;
    }

    /** True mientras quedan pasos KNOB en cola o acaban de enviarse (< 260 ms), para evitar rebote visual en los dígitos. */
    hasPendingTune() {
      return this._knobAccum !== 0 || this._flushing || (performance.now() - this._lastKnobSentAt < 260);
    }

    capabilitiesFor(freqHz, mode) {
      const chip1 = freqHz >= 18000000;
      const ssb = !chip1 && ['USB', 'LSB', 'CW'].includes(mode);
      return {
        minHz: 150000,
        maxHz: 63999990,
        modes: chip1 ? ['AM', 'FM'] : ['AM', 'USB', 'LSB', 'CW'],
        steps: chip1 ? [5000, 10000] : (ssb ? [10, 100, 1000] : [1000, 5000, 10000]),
        bws: chip1 ? [] : (ssb ? ['0.5', '2.2', '3.0'] : ['3.0', '6.0']),
        rxChip: chip1 ? 'BK4829' : 'SI4732',
      };
    }

    async connect(kind = 'auto', simOpts = {}) {
      await this.disconnect(true);
      this._emitConn('connecting', 'Conectando con RT-950 PRO…');
      try {
        if (kind === 'sim') {
          this.port = new SimFerritePort(simOpts);
        } else {
          const backend = detectBleBackend();
          if (backend === 'capacitor') this.port = new CapacitorBlePort();
          else if (backend === 'webble') this.port = new WebBlePort();
          else {
            throw new Error(isIOSDevice()
              ? 'En iPhone 15 Safari no expone Web Bluetooth. Abre esta URL HTTPS en Bluefy (gratis en App Store) o instala la versión Capacitor iOS.'
              : 'Navegador sin Web Bluetooth. Usa Chrome/Edge en HTTPS o localhost.');
          }
        }
        this.deviceName = await this.port.connect();
        this.port.onClose = () => this._handleUnexpectedClose();
        this.session = new FL.LinkSession(this.port);
        this.session.onLiveUi = (ui) => {
          this._lastLiveAt = performance.now();
          this._ingestUi(ui);
        };
        this.session.onNeedResubscribe = () => {
          if (this.connected && this.session) this.session.subscribeUi(5, false).catch(() => {});
        };

        await this.session.sync();
        const hello = await this.session.hello('FicoTune');
        this.helloInfo = hello;
        if (!hello.mayGo) {
          this.awaitingPin = true;
          this._emitConn('pin', `PIN Bluetooth requerido por ${this.deviceName} · ${hello.version}.`);
          return { needPin: true };
        }
        await this._completeSetup();
        return { needPin: false };
      } catch (err) {
        await this.disconnect(true);
        this._emitConn('disconnected', err.message || 'No se pudo conectar por Bluetooth.');
        throw err;
      }
    }

    async submitPin(pin) {
      if (!this.session || !this.awaitingPin) return;
      this._emitConn('connecting', 'Verificando PIN en la radio…');
      await this.session.auth(pin);
      this.awaitingPin = false;
      await this._completeSetup();
    }

    async _completeSetup() {
      this.radioInfo = await this.session.info();
      let ui = await this.session.ui();
      if (!ui.screen || ui.screen.id !== 'Hf') {
        for (let k = 0; k < 4 && (!ui.screen || ui.screen.id !== 'Home'); k++) {
          await this.session.press('BACK');
          ui = await this.session.ui();
        }
        for (const k of ['MENU', '0', '3', '3']) await this.session.press(k);
        for (let tries = 0; tries < 12; tries++) {
          ui = await this.session.ui();
          if (ui.hf && ui.hf.loading === undefined) break;
          await FL.sleep(220);
        }
      }
      this.connected = true;
      this._ingestUi(ui);
      await this.session.subscribeUi(5, false);
      this._renewTimer = setInterval(() => {
        if (this.connected && this.session) {
          this.session.subscribeUi(5, true).catch(() => {});
        }
      }, 6500);
      const call = this.radioInfo.callsign ? ` · ${this.radioInfo.callsign}` : '';
      this._emitConn('connected', `Conectado a ${this.deviceName} (${this.radioInfo.version}${call}) · RX ONLY`);
    }

    _ingestUi(ui) {
      if (!ui || !ui.hf || ui.hf.loading !== undefined) return;
      const freqHz = FL.mhzStringToHz(ui.hf.freq);
      if (!freqHz) return;
      const mode = ui.hf.mode || 'AM';
      const stepHz = FL.stepLabelToHz(ui.hf.step) || 100;
      const bw = FL.bwLabelToKey(ui.hf.bw) || String(ui.hf.bw || '');
      const sig = FL.parseHfSignal(ui.hf.signal);
      this.lastConfirmed = {
        freqHz,
        mode,
        stepHz,
        stepLabel: ui.hf.step || '',
        bw,
        bwRaw: ui.hf.bw || '',
        band: ui.hf.band || '',
        rx: ui.hf.rx || '',
        signal: sig,
        capabilities: this.capabilitiesFor(freqHz, mode),
      };
      if (this.onState) this.onState(this.lastConfirmed);
    }

    queueKnobSteps(deltaSteps) {
      if (!this.connected || !this.session) return;
      this._knobAccum += deltaSteps;
      this._pump();
    }

    queueDirectFrequency(freqHz, optionalMode = null) {
      if (!this.connected || !this.session) return;
      const clamped = Math.max(150000, Math.min(63999990, Math.round(freqHz / 10) * 10));
      this._knobAccum = 0;
      this._pendingOp = { kind: 'freq', freqHz: clamped, mode: optionalMode };
      this._pump();
    }

    queueMode(targetMode) {
      if (!this.connected || !this.session) return;
      this._pendingOp = { kind: 'mode', mode: targetMode };
      this._pump();
    }

    queueStep(targetStepHz) {
      if (!this.connected || !this.session) return;
      this._pendingOp = { kind: 'step', stepHz: targetStepHz };
      this._pump();
    }

    queueBw(targetBw) {
      if (!this.connected || !this.session) return;
      this._pendingOp = { kind: 'bw', bw: targetBw };
      this._pump();
    }

    _scheduleQuietFallbackRead(sentAt) {
      clearTimeout(this._settleTimer);
      this._settleTimer = setTimeout(async () => {
        if (!this.connected || !this.session || this._flushing || this._knobAccum !== 0) return;
        // Solo consulta UI(0) si LiveView no entregó ya el delta posterior al último giro
        if (this._lastLiveAt < sentAt) {
          try {
            const ui = await this.session.ui();
            this._ingestUi(ui);
          } catch { /* ignore */ }
        }
      }, 450);
    }

    async _pump() {
      if (this._flushing || !this.connected || !this.session) return;
      this._flushing = true;
      clearTimeout(this._settleTimer);
      try {
        while (this.connected && this.session && (this._knobAccum !== 0 || this._pendingOp)) {
          if (this._pendingOp) {
            const op = this._pendingOp;
            this._pendingOp = null;
            await this._execOp(op);
            if (this.connected && this.session) {
              const ui = await this.session.ui();
              this._ingestUi(ui);
            }
          } else if (this._knobAccum !== 0) {
            // Vía rápida: 7 bytes COBS KNOB sin bloquear con lectura completa UI(0) (~75 ms RTT real)
            const batch = Math.max(-20, Math.min(20, this._knobAccum));
            this._knobAccum -= batch;
            this._lastKnobSentAt = performance.now();
            await this.session.knob(batch);
            this._lastKnobSentAt = performance.now();
          }
        }
        if (this.connected && this._lastKnobSentAt > 0) {
          this._scheduleQuietFallbackRead(this._lastKnobSentAt);
        }
      } catch {
        // Desconexiones o timeouts puntuales gestionados en sesión
      } finally {
        this._flushing = false;
      }
    }

    async _execOp(op) {
      const s = this.session;
      if (!s) return;
      if (op.kind === 'freq') {
        const f10 = Math.round(op.freqHz / 10);
        const whole = Math.floor(f10 / 100000);
        const frac = String(f10 % 100000).padStart(5, '0').replace(/0+$/, '');
        // Solo enviamos dígitos directos si ya sabemos que estamos en Hf
        if (!this.lastConfirmed) {
          const ui = await s.ui();
          if (!ui.screen || ui.screen.id !== 'Hf') {
            for (const k of ['MENU', '0', '3', '3']) await s.press(k);
          }
        }
        for (const ch of String(whole)) await s.press(ch);
        await s.press('STAR');
        for (const ch of (frac || '0')) await s.press(ch);
        await s.press('MENU');
        if (op.mode) await this._cycleModeTo(op.mode);
      } else if (op.kind === 'mode') {
        await this._cycleModeTo(op.mode);
      } else if (op.kind === 'step') {
        await this._stepTo(op.stepHz);
      } else if (op.kind === 'bw') {
        await this._bwTo(op.bw);
      }
    }

    async _cycleModeTo(wantMode) {
      let curMode = this.lastConfirmed ? this.lastConfirmed.mode : null;
      const freqNow = this.lastConfirmed ? this.lastConfirmed.freqHz : 7105000;
      const allowed = this.capabilitiesFor(freqNow, curMode || 'AM').modes;
      if (!allowed.includes(wantMode)) return;
      if (curMode) {
        // Calculamos cuántos clics de SIDE2 exactos separan el modo actual del deseado (sin UI(0) intermedios!)
        const order = ['AM', 'USB', 'LSB', 'CW', 'FM'].filter((m) => allowed.includes(m));
        const i0 = order.indexOf(curMode);
        const i1 = order.indexOf(wantMode);
        if (i0 >= 0 && i1 >= 0) {
          const clicks = (i1 - i0 + order.length) % order.length;
          for (let k = 0; k < clicks; k++) await this.session.press('SIDE2');
          return;
        }
      }
      for (let i = 0; i < 5; i++) {
        const ui = await this.session.ui();
        this._ingestUi(ui);
        if (!ui.hf || ui.hf.mode === wantMode) return;
        await this.session.press('SIDE2');
      }
    }

    async _stepTo(wantStepHz) {
      for (let i = 0; i < 4; i++) {
        const ui = await this.session.ui();
        this._ingestUi(ui);
        if (!ui.hf) return;
        const cur = FL.stepLabelToHz(ui.hf.step);
        if (!cur || cur === wantStepHz) return;
        await this.session.press(wantStepHz > cur ? 'LEFT' : 'RIGHT');
      }
    }

    async _bwTo(wantBw) {
      const wantNum = parseFloat(wantBw);
      if (!Number.isFinite(wantNum)) return;
      for (let i = 0; i < 4; i++) {
        const ui = await this.session.ui();
        this._ingestUi(ui);
        if (!ui.hf) return;
        const curNum = parseFloat(FL.bwLabelToKey(ui.hf.bw));
        if (!Number.isFinite(curNum) || Math.abs(curNum - wantNum) < 0.05) return;
        await this.session.press(wantNum < curNum ? 'STAR' : 'HASH');
      }
    }

    _handleUnexpectedClose() {
      const wasConnected = this.connected || this.awaitingPin;
      this._cleanupSync();
      if (wasConnected) {
        this._emitConn('disconnected', 'Radio desconectada. El estado del dial se conserva sin cambios.');
      }
    }

    _cleanupSync() {
      this.connected = false;
      this.awaitingPin = false;
      this._knobAccum = 0;
      this._pendingOp = null;
      clearInterval(this._renewTimer);
      clearTimeout(this._settleTimer);
      this._renewTimer = null;
      this._settleTimer = null;
      if (this.session) {
        this.session.close();
        this.session = null;
      }
    }

    async disconnect(silent = false) {
      const p = this.port;
      this.port = null;
      if (p) p.onClose = null;
      this._cleanupSync();
      if (p) { try { await p.close(); } catch { /* ignore */ } }
      if (!silent) this._emitConn('disconnected', 'Desconectado manualmente.');
    }

    _emitConn(state, message) {
      if (this.onConnection) this.onConnection(state, message);
    }
  }

  window.FicoTransport = Object.freeze({
    detectBleBackend, isIOSDevice, WebBlePort, CapacitorBlePort, SimFerritePort, FerriteHfAdapter,
  });
})();
