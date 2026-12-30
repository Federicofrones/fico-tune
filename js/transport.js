/* FICO TUNE — Adaptadores BLE de Baja Latencia + Sincronización Bidireccional Confirmada (Ferrite / FICO 0.9.8)
 * - Diferenciación estricta: DEMO (sin enlace), SIM (simulador COBS+CRC16 local) y BLE REAL (RT-950 Pro físico).
 * - Navegación confirmada con verificación de screen.id, timeout explícito, detección de teclado bloqueado y fallback.
 * - Prevención de bucles y órdenes duplicadas mediante token monotónico (_navToken) y ventana anti-eco.
 * - Solo recepción (RX ONLY): sin activación de transmisión ni modificación de firmware.
 */
(() => {
  'use strict';

  const FL = window.FerriteLink;
  const enc = new TextEncoder();

  function detectBleBackend() {
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.BluetoothLe) return 'capacitor';
    if (typeof navigator !== 'undefined' && navigator.bluetooth && typeof navigator.bluetooth.requestDevice === 'function') return 'webble';
    return 'none';
  }

  function isIOSDevice() {
    if (typeof navigator === 'undefined') return false;
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  class WebBlePort {
    constructor() {
      this.onData = null; this.onClose = null; this.device = null; this.ch = null; this.ctrlCh = null;
      this._q = Promise.resolve(); this._lastChunkAt = 0; this.paceMs = FL.BLE_PACE_MS;
    }
    setPace(ms) { this.paceMs = Math.max(4, ms); }
    async connect(unfiltered = false) {
      if (!navigator.bluetooth) {
        throw new Error(isIOSDevice()
          ? 'Safari iOS bloquea Web Bluetooth. Abre esta URL HTTPS en Bluefy (App Store) o usa Capacitor iOS.'
          : 'Web Bluetooth requiere HTTPS o localhost en Chrome/Edge.');
      }
      this.stage = 'B1 · Búsqueda y selección en Bluefy';
      this.device = await navigator.bluetooth.requestDevice({
        ...(unfiltered ? {acceptAllDevices: true} : {filters: [{ services: [0xFFE0] }]}),
        optionalServices: [FL.BLE_SERVICE_UUID, FL.BLE_CTRL_SERVICE_UUID],
      });
      this.stage = 'B2 · Enlace con el dispositivo';
      this.device.addEventListener('gattserverdisconnected', () => { if (this.onClose) this.onClose(); });
      const server = await this.device.gatt.connect();
      this.stage = 'B3 · Servicio de radio FFE0';
      const svc = await server.getPrimaryService(0xFFE0);
      this.stage = 'B4 · Canal FFE1';
      this.ch = await svc.getCharacteristic(0xFFE1);
      try {
        const ctrlSvc = await server.getPrimaryService(FL.BLE_CTRL_SERVICE_UUID);
        this.ctrlCh = await ctrlSvc.getCharacteristic(FL.BLE_CTRL_CHAR_UUID);
      } catch {
        this.ctrlCh = null;
      }
      this.stage = 'B5 · Activar recepción';
      this.ch.addEventListener('characteristicvaluechanged', (e) => {
        const v = e.target.value;
        if (this.onData) this.onData((ArrayBuffer.isView(v) ? new Uint8Array(v.buffer,v.byteOffset,v.byteLength) : new Uint8Array(v)).slice());
      });
      await this.ch.startNotifications();
      return this.device.name || 'RT-950 PRO';
    }
    /** LINK-15.1: desbloqueo BT513 a 115200 baud sobre FF31 con escritura con respuesta. */
    async unlockFast115200() {
      if (!this.ctrlCh) return false;
      const buf = new Uint8Array(20);
      buf[0] = 0x3F; buf[1] = 0x3F; buf[2] = 0x3F; buf[3] = 0x3F; buf[4] = 0x02;
      if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(buf.subarray(5));
      else for (let i = 5; i < 20; i++) buf[i] = Math.floor(Math.random() * 256);
      if (this.ctrlCh.writeValueWithResponse) await this.ctrlCh.writeValueWithResponse(buf.buffer);
      else await this.ctrlCh.writeValue(buf.buffer);
      await FL.sleep(220); // dejar drenar eco `!!!!` del módulo antes del HELLO de prueba
      return true;
    }
    write(bytes) {
      const run = async () => {
        for (let i = 0; i < bytes.length; i += FL.BLE_CHUNK) {
          const elapsed = performance.now() - this._lastChunkAt;
          if (elapsed < this.paceMs) await FL.sleep(this.paceMs - elapsed);
          const part = Uint8Array.from(bytes.slice(i, i + FL.BLE_CHUNK)).buffer;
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

  class CapacitorBlePort {
    constructor() {
      this.onData = null; this.onClose = null; this.deviceId = null;
      this.ble = window.Capacitor.Plugins.BluetoothLe;
      this._q = Promise.resolve(); this._lastChunkAt = 0;
    }
    async connect() {
      await this.ble.initialize();
      const dev = await this.ble.requestDevice({ services: [FL.BLE_SERVICE_UUID] });
      this.deviceId = dev.deviceId;
      await this.ble.connect({ deviceId: this.deviceId, onDisconnect: () => { if (this.onClose) this.onClose(); } });
      await this.ble.startNotifications({
        deviceId: this.deviceId, service: FL.BLE_SERVICE_UUID, characteristic: FL.BLE_CHAR_UUID,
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
          if (elapsed < FL.BLE_PACE_MS) await FL.sleep(FL.BLE_PACE_MS - elapsed);
          const part = Uint8Array.from(bytes.slice(i, i + FL.BLE_CHUNK)).buffer;
          let hex = '';
          for (let k = 0; k < part.length; k++) hex += part[k].toString(16).padStart(2, '0');
          await this.ble.writeWithoutResponse({
            deviceId: this.deviceId, service: FL.BLE_SERVICE_UUID, characteristic: FL.BLE_CHAR_UUID, value: hex,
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
      try { await this.ble.stopNotifications({ deviceId: this.deviceId, service: FL.BLE_SERVICE_UUID, characteristic: FL.BLE_CHAR_UUID }); } catch { /* ignore */ }
      try { await this.ble.disconnect({ deviceId: this.deviceId }); } catch { /* ignore */ }
    }
  }

  function padBytes(str, len) {
    const out = new Array(len).fill(0);
    const b = FL.ascii(str);
    for (let i = 0; i < Math.min(len, b.length); i++) out[i] = b[i];
    return out;
  }

  /** Simulador integral Ferrite / FICO 0.9.8 sobre COBS+CRC16 con soporte de pruebas de fallo, retardo, botones físicos y desconexión. */
  class SimFerritePort {
    constructor(opts = {}) {
      this.onData = null; this.onClose = null;
      this.rx = new FL.Deframer();
      this.pin = opts.pin || null;
      this.authed = !this.pin;
      this.ferriteF = opts.ferriteF !== false;
      this.screen = opts.startScreen || (opts.startInHf ? 'Hf' : 'Home');
      this.menuSeq = '';
      this.locked = !!opts.locked;
      this.toast = null;
      this.bleDark = false;
      this.screenDark = false;
      this.ssbPatch = opts.ssbPatch !== false;
      this.btBaud = FL.BT_BAUD_STD;
      this.paceMs = FL.BLE_PACE_MS;

      // Inyección de fallos / pruebas locales
      this.extraDelayMs = opts.delayMs || 0;
      this.lateReplyMs = 0;
      this.dropReplies = 0;
      this.keyFramesReceived = [];
      this.directOpsReceived = [];
      this.menuTransitions = 0;

      // Estado de pantallas
      this.satSel = 0;
      this.satTrim = 0;
      this.zoneSel = 0;
      this.favSel = 0;
      this.freq = opts.freqHz || 7074000;
      this.mode = opts.mode || 'LSB';
      this.stepIdx = 2; this.bwIdx = 0;
      this.entryDigits = ''; this.entryDot = false;
      this.rssi = -85; this.snr = 18;

      this.activeSlot = 0;
      this.batteryPct = 86;
      this.batteryMv = 7940;
      this.gpsState = 2;
      this.gpsSats = 8;
      this.lat = -343375000;
      this.lon = -567136000;
      this.clockUtc = Math.floor(Date.now() / 1000);
      this.clockSrc = 1;
      this.slots = [
        { onChannel: true, ch: 0, zone: 0, freq10: 14694000, mode: 0, power: 0, open: true, scan: false, aprs: false, bcast: false, muted: false, off: false, rssi: -89, name: 'CX1AA RPT' },
        { onChannel: false, ch: 0xFFFF, zone: 0xFFFF, freq10: 11895000, mode: 2, power: 0, open: false, scan: false, aprs: false, bcast: false, muted: false, off: false, rssi: -32768, name: '' },
        { onChannel: false, ch: 0xFFFF, zone: 0xFFFF, freq10: 14493000, mode: 1, power: 0, open: false, scan: false, aprs: true, bcast: false, muted: false, off: false, rssi: -32768, name: 'APRS UY' },
      ];

      this.zones = [
        { idx: 0, name: 'San Jose VHF' },
        { idx: 1, name: 'Aviacion UY' },
        { idx: 2, name: 'UHF & Sat' },
        { idx: 3, name: 'HF Onda Corta' },
      ];
      this.channels = [
        { num: 0, zone: 0, freq10: 14694000, name: 'CX1AA RPT', mode: 0, narrow: 0, rxT: 885, txT: 885, off: -60000, pwr: 1, flags: 0 },
        { num: 1, zone: 0, freq10: 14652000, name: 'VHF Llamada', mode: 0, narrow: 0, rxT: 0, txT: 0, off: 0, pwr: 0, flags: 0 },
        { num: 2, zone: 0, freq10: 14493000, name: 'APRS 144.930', mode: 1, narrow: 1, rxT: 0, txT: 0, off: 0, pwr: 0, flags: 2 },
        { num: 3, zone: 1, freq10: 11810000, name: 'SUMU Torre', mode: 2, narrow: 0, rxT: 0, txT: 0, off: 0, pwr: 0, flags: 4 },
        { num: 4, zone: 1, freq10: 11920000, name: 'MVD Aprox', mode: 2, narrow: 0, rxT: 0, txT: 0, off: 0, pwr: 0, flags: 4 },
        { num: 5, zone: 2, freq10: 43780000, name: 'ISS Downlink', mode: 0, narrow: 0, rxT: 0, txT: 670, off: 0, pwr: 0, flags: 4 },
        { num: 6, zone: 2, freq10: 43679500, name: 'SO-50 Down', mode: 0, narrow: 0, rxT: 0, txT: 670, off: 0, pwr: 0, flags: 4 },
        { num: 7, zone: 3, freq10: 710500, name: '40m Fonia UY', mode: 4, narrow: 0, rxT: 0, txT: 0, off: 0, pwr: 0, flags: 4 },
      ];
      this.presets = [
        { idx: 0, name: 'Banda Aerea', start10: 11800000, end10: 13700000, step: 12, mode: 2 },
        { idx: 1, name: '2m Amateur', start10: 14400000, end10: 14800000, step: 11, mode: 0 },
        { idx: 2, name: 'Marino VHF', start10: 15600000, end10: 15800000, step: 12, mode: 0 },
      ];
      this.sats = [
        { idx: 0, id: 25544, name: 'ISS (ZARYA)', status: 0, flags: 2, tps: [
          { up: 14599000, down: 43780000, tone: 670, arm: 0, kind: 0 },
          { up: 14582500, down: 14582500, tone: 0, arm: 0, kind: 1 },
        ] },
        { idx: 1, id: 27607, name: 'SO-50', status: 0, flags: 2, tps: [{ up: 14585000, down: 43679500, tone: 670, arm: 744, kind: 0 }] },
        { idx: 2, id: 43017, name: 'AO-91', status: 0, flags: 0, tps: [{ up: 43525000, down: 14596000, tone: 670, arm: 0, kind: 0 }] },
      ];
      this.waypoints = [
        { idx: 0, name: 'QTH San Jose', lat: -343375000, lon: -567136000, src: 0 },
        { idx: 1, name: 'Cerro MVD RPT', lat: -348883000, lon: -562598000, src: 2 },
        { idx: 2, name: 'CX2SA Digi', lat: -344610000, lon: -564020000, src: 1 },
      ];
      this.heardList = [
        { call: 'CX1AA-10', sym: '#', agoS: 140, times: 12, lat: -349011000, lon: -561645000, via: 'WIDE1-1*', comment: 'IGate Montevideo 144.930' },
        { call: 'CX2SA-1', sym: '>', agoS: 420, times: 4, lat: -344610000, lon: -564020000, via: 'WIDE2-1', comment: 'Movil Ruta 1 km 65' },
        { call: 'LU4AAO-4', sym: '-', agoS: 980, times: 2, lat: -346037000, lon: -583816000, via: 'CX1AA-10*', comment: 'Propagacion Rio de la Plata' },
      ];
      this.msgList = [
        { inbound: true, state: 0, tries: 0, agoS: 210, peer: 'CX1AA-10', text: '73 Fico! Te copio S9 desde MVD' },
        { inbound: false, state: 3, tries: 1, agoS: 540, peer: 'CX2SA-1', text: 'QSL desde San Jose GF15pp' },
      ];
      this.logEntries = [
        { seq: 104, agoS: 95, src: 0, slot: 2, flags: 3, freq10: 14493000, id: 1, lat: -349011000, lon: -561645000, name: 'CX1AA-10', text: 'APRS Beacon Montevideo' },
        { seq: 103, agoS: 340, src: 5, slot: 0, flags: 0, freq10: 14694000, id: 0, name: 'DTMF', text: '101#' },
        { seq: 102, agoS: 890, src: 7, slot: 0, flags: 2, freq10: 0, id: 0, lat: -343375000, lon: -567136000, name: 'GPS Fix', text: '3D Fix 8 sats GF15pp' },
      ];

      this.pendingPages = [];
      this.subMask = 0;
      this.evSeq = 0; this.lvSeq = 0;
      this._qsbTimer = null; this._urgentTimer = null;
      this._txQ = Promise.resolve();
      this._closed = false;
    }

    // ---- Métodos para simular botones físicos de la radio y condiciones extremas en pruebas ----
    simulatePhysicalScreen(screenId) {
      this.bleDark = false;
      this.screenDark = false;
      this.screen = screenId;
      this.menuSeq = '';
      if (this.authed && (this.subMask & FL.SUB.UI)) this._pushLiveViewFull();
    }
    simulatePhysicalKnob(steps) {
      if (this.bleDark || this.screenDark) {
        this.bleDark = false;
        this.screenDark = false;
        if (this.authed && (this.subMask & FL.SUB.UI)) this._pushLiveViewFull();
        return; // primera interacción física despierta pantalla y se consume (igual que lib.rs)
      }
      this._handleKey(FL.KNOB, steps & 0xFF, true);
      if (this.authed && (this.subMask & FL.SUB.UI)) this._pushLiveViewFull();
    }
    simulatePhysicalKey(name, how = 'short') {
      if (this.bleDark || this.screenDark) {
        this.bleDark = false;
        this.screenDark = false;
        if (this.authed && (this.subMask & FL.SUB.UI)) this._pushLiveViewFull();
        return; // primera tecla física despierta y limpia BLE_DARK
      }
      const code = FL.KEY_CODES[String(name).toUpperCase()];
      if (code === undefined) return;
      this._handleKey(code, how === 'long' ? FL.KEY_ACT.LONG : FL.KEY_ACT.SHORT, true);
      if (this.authed && (this.subMask & FL.SUB.UI)) this._pushLiveViewFull();
    }
    simulatePhysicalSlot(slotIdx, freqHz, name = '') {
      const s = this.slots[slotIdx % 3];
      this.activeSlot = slotIdx % 3;
      if (freqHz) s.freq10 = Math.round(freqHz / 10);
      if (name !== undefined) s.name = name;
      if (this.authed && (this.subMask & FL.SUB.STATE)) this._pushStateEvent();
    }
    setPace(ms) { this.paceMs = ms; }
    async unlockFast115200() {
      await FL.sleep(30);
      return true;
    }
    simulateDisconnect() {
      this.bleDark = false;
      this.screenDark = false;
      this.close();
    }

    _rxKind() { return this.freq >= 18000000 ? 2 : (['USB', 'LSB', 'CW'].includes(this.mode) ? 1 : 0); }
    _stepsList() { return [[1000, 5000, 9000, 10000], [10, 50, 100, 1000], [5000, 10000, 12500, 25000]][this._rxKind()]; }
    _stepNames() { return [['1 kHz', '5 kHz', '9 kHz', '10 kHz'], ['10 Hz', '50 Hz', '100 Hz', '1 kHz'], ['5 kHz', '10 kHz', '12.5 kHz', '25 kHz']][this._rxKind()]; }
    _bwNames() { return [['6 kHz', '4 kHz', '3 kHz', '2 kHz'], ['3 kHz', '2.2 kHz', '1.2 kHz', '0.5 kHz'], ['Wide', 'Narrow']][this._rxKind()]; }
    _allowedModes() { return this.freq >= 18000000 ? ['AM', 'FM'] : ['AM', 'USB', 'LSB', 'CW']; }
    _clampMode() {
      if (!this._allowedModes().includes(this.mode)) this.mode = this.freq >= 18000000 ? 'FM' : 'AM';
      if (this.bwIdx > (this._rxKind() === 2 ? 1 : 3)) this.bwIdx = 0;
    }
    _bandName() {
      const f = this.freq;
      for (const [lo, hi, n] of [[153000,279000,'LW'],[530000,1710000,'MW'],[1800000,2000000,'160 m'],[3500000,4000000,'80 m'],[7000000,7200000,'40 m'],[10100000,10150000,'30 m'],[11600000,12100000,'25 m'],[14000000,14350000,'20 m'],[21000000,21450000,'15 m'],[28000000,29700000,'10 m']]) {
        if (f >= lo && f <= hi) return n;
      }
      return '';
    }
    _signalText() {
      const d = Math.round(this.rssi);
      const s = d <= -73 ? `S${Math.max(0, Math.min(9, Math.floor(Math.max(0, d + 127) / 6)))}` : `S9+${Math.floor((d + 73) / 10) * 10}`;
      return this.freq >= 18000000 ? s : `${s}  SNR ${Math.max(0, Math.round(this.snr))}`;
    }

    _stateBytes() {
      const b = [];
      const rFlags = this.locked ? FL.STATE_FLAG.RADIO_LOCKED : 0;
      b.push(1, this.activeSlot, rFlags, this.batteryPct, ...FL.putU16(this.batteryMv), this.gpsState, this.gpsSats, ...FL.putU32(this.lat >>> 0), ...FL.putU32(this.lon >>> 0));
      for (const s of this.slots) {
        const fl = (s.onChannel ? 1 : 0) | (s.scan ? 2 : 0) | (s.open ? 4 : 0) | (s.aprs ? 16 : 0) | (s.bcast ? 32 : 0) | (s.muted ? 64 : 0) | (s.off ? 128 : 0);
        b.push(fl, ...FL.putU16(s.ch), ...FL.putU16(s.zone), ...FL.putU32(s.freq10), s.mode, s.power, ...FL.putU16((s.open ? s.rssi : -32768) & 0xFFFF), ...padBytes(s.name, 16));
      }
      return b;
    }

    _pushStateEvent() {
      if (this._closed || !this.authed) return;
      this.evSeq = (this.evSeq + 1) & 0xFF;
      this._sendWire(FL.buildFrame(FL.MSG.EVENT, this.evSeq, [FL.SUB.EV_STATE, 0x0F, ...this._stateBytes()], true));
    }

    async connect() {
      this._qsbTimer = setInterval(() => {
        if (this._closed) return;
        const t = Date.now() / 1000;
        const base = (this.freq >= 7000000 && this.freq <= 7300000) ? -83 : (this.freq >= 11600000 && this.freq <= 12100000) ? -67 : -92;
        this.rssi = base + Math.sin(t * 1.1) * 7 + Math.cos(t * 2.7) * 3;
        this.snr = Math.max(0, Math.round((this.rssi + 112) * 0.72));
        this.slots[0].rssi = Math.round(-88 + Math.sin(t * 1.4) * 8);
        if (this.authed && (this.subMask & FL.SUB.UI) && this.screen === 'Hf') this._pushLiveViewFull();
        if (this.authed && (this.subMask & FL.SUB.STATE)) this._pushStateEvent();
      }, 750);
      return 'RT-950 PRO (Sim)';
    }

    async write(bytes) {
      if (this._closed) throw new Error('Simulador desconectado');
      for (let i = 0; i < bytes.length; i += FL.BLE_CHUNK) {
        for (const f of this.rx.push(bytes.slice(i, i + FL.BLE_CHUNK))) this._handle(f);
        await FL.sleep(2);
      }
    }

    _sendWire(wire, delayOverride = 0) {
      if (this._closed) return;
      const run = async () => {
        if (this._closed) return;
        const d = (delayOverride || this.extraDelayMs || 0) + 4;
        await FL.sleep(d);
        if (this._closed) return;
        for (let i = 0; i < wire.length; i += FL.BLE_CHUNK) {
          if (this._closed) return;
          if (this.onData) this.onData(wire.slice(i, i + FL.BLE_CHUNK));
          await FL.sleep(2);
        }
      };
      if (delayOverride > 0) {
        // Respuesta tardía fuera de orden: no bloquea la cola principal
        setTimeout(() => { if (!this._closed && this.onData) this.onData(wire); }, delayOverride);
        return;
      }
      this._txQ = this._txQ.then(run, run);
    }

    _reply(f, status, rest = []) {
      const wire = FL.buildFrame(f.ty | FL.ANSWER, f.seq, [status, ...rest], true);
      if (this.dropReplies > 0) {
        this.dropReplies--;
        if (this.lateReplyMs > 0) {
          const ms = this.lateReplyMs;
          this.lateReplyMs = 0;
          this._sendWire(wire, ms);
        }
        return;
      }
      this._sendWire(wire);
    }

    _statusLineText() {
      const modeMap = { Hf: 'hf', SatList: 'sat', SatPass: 'sat', Scope: 'scope', Counter: 'counter', ToneSearch: 'tone' };
      const m = modeMap[this.screen] || 'off';
      return `st scr=${this.screen} act=${'ABC'[this.activeSlot]} keyed=- remote=0 mode=${m} A=RX/12 B=-/0 C=-/0 xb=0\n`;
    }

    _uiLines() {
      const bar = `bar lock=${this.locked ? 1 : 0} scan=0 watch=1 inbox=1 alert=0 gps=fix bt_on=1 bt=1 battery=${this.batteryPct} low=0 cutoff=0 dry=0 lpm=0 vox=0 clock=14:30 utc=1 call="CX0048"`;
      const modeMap = { Hf: 'hf', SatList: 'sat', SatPass: 'sat', Scope: 'scope', Counter: 'counter', ToneSearch: 'tone' };
      const stateLn = `state dark=${this.screenDark ? 1 : 0} locked=${this.locked ? 1 : 0} active=${'ABC'[this.activeSlot]} keyed=- remote=0 mode=${modeMap[this.screen] || 'off'} fm=0`;
      const toastLn = this.toast ? [`toast "${this.toast[0]}" "${this.toast[1]}"`] : [];

      if (this.screen === 'Hf') {
        const f5 = (Math.floor(this.freq / 10) / 100000).toFixed(5);
        return [
          'screen Hf "HF mode" title="HF"', stateLn, bar, ...toastLn,
          `hf freq=${f5} band="${this._bandName()}" rx="${this.freq >= 18000000 ? 'CHIP 1' : 'SI4732'}" mode="${this.mode}" step="${this._stepNames()[this.stepIdx % 4]}" bw="${this._bwNames()[this.bwIdx % this._bwNames().length]}" bfo="BFO 0" signal="${this._signalText()}" entry="${this.entryDigits}" tx=0 seek=0`,
          'hints "Knob" "Tune" "<>" "Step"',
        ];
      }
      if (this.screen === 'SatList') {
        const passes = [['ISS (ZARYA)', '15:12 68° 10m'], ['SO-50', '16:04 42° 8m'], ['AO-91', '17:28 29° 7m']];
        return [
          'screen SatList "Satellites" title="SAT"', stateLn, bar, ...toastLn,
          'sat state="ready" done=3 all=3 passes=3 alarm=5 picker=0',
          ...passes.map((p, i) => `row ${i + 1} "${p[0]}" "${p[1]}"${i === this.satSel ? ' sel' : ''}`),
          'hints "OK" "Abrir pase" "BACK" "Salir"',
        ];
      }
      if (this.screen === 'SatPass') {
        const s = this.sats[this.satSel % this.sats.length], tp = s.tps[0];
        const dn = ((tp.down + this.satTrim) / 100000).toFixed(5), up = (tp.up / 100000).toFixed(5);
        return [
          'screen SatPass "Satellite pass" title="SAT"', stateLn, bar, ...toastLn,
          'sat state="ready" done=3 all=3 passes=3 alarm=5 picker=0',
          `pass "${s.name}" down=${dn} up=${up} tone=${(tp.tone / 10).toFixed(1)} hd=0 trim=${this.satTrim * 10} tp=1 power=0 uhf_only=1 up_now=1 max=68`,
          'hints "Knob" "Trim Doppler" "BACK" "Lista"',
        ];
      }
      if (this.screen === 'Zones') {
        return [
          'screen Zones "Zones" title="Zones"', stateLn, bar, ...toastLn,
          'head "4 zones · 8 ch"',
          ...this.zones.map((z, i) => `row 0 "${z.name}" "2"${i === this.zoneSel ? ' sel' : ''} kind=zone`),
          'hints "OK" "Open" "BACK" "Back"',
        ];
      }
      if (this.screen === 'Aprs') {
        return [
          'screen Aprs "APRS heard" title="APRS"', stateLn, bar, ...toastLn,
          ...this.heardList.map((h, i) => `row ${i + 1} "${h.call}" "${h.agoS}s"${i === 0 ? ' sel' : ''}`),
          'hints "OK" "Station" "BACK" "Back"',
        ];
      }
      if (this.screen === 'Msgs') {
        return [
          'screen Msgs "APRS messages" title="Msgs"', stateLn, bar, ...toastLn,
          ...this.msgList.map((m, i) => `row ${i + 1} "${m.peer}" "${m.text}"${i === 0 ? ' sel' : ''}`),
          'hints "OK" "Open" "BACK" "Back"',
        ];
      }
      if (this.screen === 'Gps') {
        return [
          'screen Gps "GPS position" title="GPS"', stateLn, bar, ...toastLn,
          'gps "3D Fix" age="1s"',
          'pos "34.33750 S" "56.71360 W"',
          'near "QTH San Jose" "0.0 km" deg=0',
          'hints "BACK" "Back"',
        ];
      }
      if (this.screen === 'Log') {
        return [
          'screen Log "Event log" title="Log"', stateLn, bar, ...toastLn,
          ...this.logEntries.map((e, i) => `row ${i + 1} "${e.name}" "${e.text}"${i === 0 ? ' sel' : ''}`),
          'hints "OK" "Detail" "BACK" "Back"',
        ];
      }
      if (this.screen === 'Info') {
        return [
          'screen Info "FICO System Info" title="Info"', stateLn, bar, ...toastLn,
          'row 0 "Firmware" "FICO 0.9.8"',
          'row 0 "Battery" "86% 7.94V"',
          'hints "BACK" "Back"',
        ];
      }
      if (this.screen === 'Favorites') {
        const favs = ['Band scope', 'HF mode', 'Frequency counter', 'APRS', 'GPS', 'Satellites', 'SSTV'];
        return [
          'screen Favorites "Favorites" title="Favorites"', stateLn, bar, ...toastLn,
          ...favs.map((f, i) => `row ${i + 1} "${f}" ""${i === this.favSel ? ' sel' : ''}`),
          'hints "OK" "Open" "BACK" "Back"',
        ];
      }
      if (this.screen === 'RxActivity') {
        return [
          'screen RxActivity "RX Activity" title="RX Log"', stateLn, bar, ...toastLn,
          'row 1 "146.940 FM [A]" "-88dBm" sel',
          'row 2 "7.074 LSB [HF]" "-83dBm"',
          'hints "OK" "Tune" "BACK" "Back"',
        ];
      }
      if (this.screen === 'Scope') {
        return [
          'screen Scope "Band scope" title="SCOPE"', stateLn, bar, ...toastLn,
          'scope centre=146.52000 step=25000 bars=32 swept=32 blank=0 sweeps=14 marker=146.94000 listen=1',
          'hints "<>" "Marcador" "OK" "Escuchar"',
        ];
      }
      if (this.screen === 'Counter') {
        return [
          'screen Counter "Frequency counter" title="COUNT"', stateLn, bar, ...toastLn,
          'counter freq=146.94012 s="S7" meter=13 live=1 hold=0',
          'hints "OK" "Retener" "BACK" "Salir"',
        ];
      }
      if (this.screen === 'ToneSearch') {
        return [
          'screen ToneSearch "Tone search" title="TONE"', stateLn, bar, ...toastLn,
          'tsearch slot=A found="88.5 Hz" open=1 s="S8" ask=0 hits="88.5,100.0"',
          'hints "OK" "Aplicar" "BACK" "Salir"',
        ];
      }
      if (this.screen === 'Sstv') {
        return [
          'screen Sstv "SSTV" title="SSTV"', stateLn, bar, ...toastLn,
          'sstv view=1 slot="rx" mode="Robot 36" lines=240 complete=1 page="main"',
          'hints "<>" "Imagen" "BACK" "Salir"',
        ];
      }
      return [
        'screen Home "Home" title=""', stateLn, bar, ...toastLn,
        'card A active=1 head="CH 001 · VHF" state="RX" freq=146.94000 name="CX1AA RPT" mode="FM" s="S7" meter=13 rx=1 scan=0 kind=slot',
        'hints "SLOT" "A·B·C" "OK" "Quick"',
      ];
    }

    _radioInfoLines() {
      return [
        'firmware version=FICO_0.9.8 tx=1 bench=0 dry=0 region=2',
        'mcu idcode=0x70050241 ok=1 uid="RT950-FICO-CX0048" mhz=120 temp=34 stack_free=28416 ram_statics=62028',
        'flash id=0xef4016 mb=4 store=mounted layout=3 found=3',
        'cal state=ok fault=none',
        'chips bk0=ok bk1=ok si4732=ok ssb_patch=verified',
        `power battery_pct=${this.batteryPct} battery_mv=${this.batteryMv} uptime_s=1840`,
      ].join('\n') + '\n';
    }

    _scheduleUrgentLiveView() {
      if (this._closed || !this.authed || !(this.subMask & FL.SUB.UI)) return;
      clearTimeout(this._urgentTimer);
      this._urgentTimer = setTimeout(() => this._pushLiveViewFull(), 80);
    }

    _pushLiveViewFull() {
      if (this._closed) return;
      const lines = this._uiLines();
      let h = 0x811C9DC5;
      const lineOps = [];
      for (let idx = 0; idx < lines.length; idx++) {
        const b = Array.from(enc.encode(lines[idx]));
        for (const c of b) h = Math.imul((h ^ c) >>> 0, 0x01000193) >>> 0;
        h = Math.imul((h ^ 0x0A) >>> 0, 0x01000193) >>> 0;
        lineOps.push([(0 << 6) | idx, b.length, ...b]);
      }
      const check = h & 0xFFFF;
      // Dividir en múltiples eventos EV_UI con flag MORE (2) igual que ferrite-core/src/liveview.rs
      const chunks = [];
      let cur = [];
      for (const op of lineOps) {
        if (cur.length && 6 + cur.length + op.length > FL.MAX_PAYLOAD) {
          chunks.push(cur);
          cur = [];
        }
        cur.push(...op);
      }
      if (cur.length || !chunks.length) chunks.push(cur);

      for (let ci = 0; ci < chunks.length; ci++) {
        const isFirst = ci === 0;
        const hasMore = ci < chunks.length - 1;
        const flags = (isFirst ? 1 : 0) | (hasMore ? 2 : 0);
        this.lvSeq = (this.lvSeq + 1) & 0xFF;
        this.evSeq = (this.evSeq + 1) & 0xFF;
        const evPayload = [FL.SUB.EV_UI, this.lvSeq, flags, check & 0xFF, (check >> 8) & 0xFF, lines.length, ...chunks[ci]];
        this._sendWire(FL.buildFrame(FL.MSG.EVENT, this.evSeq, evPayload, true));
      }
    }

    _handleKey(k, act, fromPhysical = false) {
      const C = FL.KEY_CODES;
      if (!fromPhysical) this.keyFramesReceived.push([k, act]);
      if (this.locked) {
        this.toast = ['Keys locked', 'hold # to unlock'];
        return;
      }
      this.toast = null;

      // Hold BACK (LONG): go_home() desde cualquier pantalla (lib.rs:1532)
      if (k === C.BACK && act === FL.KEY_ACT.LONG) {
        this.screen = 'Home';
        this.menuSeq = '';
        this.entryDigits = ''; this.entryDot = false;
        this.menuTransitions++;
        return;
      }

      if (k === FL.KNOB) {
        const delta = (act << 24) >> 24;
        if (this.screen === 'Hf') {
          this.freq = Math.max(150000, Math.min(63999990, this.freq + delta * this._stepsList()[this.stepIdx % 4]));
          this._clampMode();
        } else if (this.screen === 'SatPass') {
          this.satTrim = Math.max(-500, Math.min(500, this.satTrim + delta));
        } else if (this.screen === 'SatList') {
          this.satSel = (this.satSel + delta + 30) % 3;
        }
        return;
      }
      if (act !== FL.KEY_ACT.SHORT) return;

      if (this.screen === 'SatList') {
        if (k === C.BACK) { this.screen = 'Home'; return; }
        if (k === C.UP) { this.satSel = (this.satSel + 2) % 3; return; }
        if (k === C.DOWN) { this.satSel = (this.satSel + 1) % 3; return; }
        if (k === C.MENU) { this.screen = 'SatPass'; return; }
        return;
      }
      if (this.screen === 'SatPass') {
        if (k === C.BACK) { this.screen = 'SatList'; return; }
        return;
      }
      if (this.screen === 'Zones') {
        if (k === C.BACK) { this.screen = 'Home'; return; }
        if (k === C.UP) { this.zoneSel = (this.zoneSel + this.zones.length - 1) % this.zones.length; return; }
        if (k === C.DOWN) { this.zoneSel = (this.zoneSel + 1) % this.zones.length; return; }
        return;
      }
      if (['Aprs', 'Msgs', 'Gps', 'Log', 'Info', 'Scope', 'Counter', 'ToneSearch', 'Sstv', 'Favorites', 'RxActivity'].includes(this.screen)) {
        if (k === C.BACK) this.screen = 'Home';
        return;
      }
      if (this.screen === 'Home') {
        if (k === C.BACK) { this.menuSeq = ''; return; }
        if (k === C.MENU) { this.menuSeq = 'M'; return; }
        const d = Object.entries(C).find(([name, code]) => code === k && /^[0-9]$/.test(name));
        if (d && this.menuSeq.startsWith('M')) {
          this.menuSeq += d[0];
          const MAP = {
            M023: 'Zones',
            M0316: 'Scope',
            M032: 'Counter',
            M033: 'Hf',
            M035: 'ToneSearch',
            M036: 'SatList',
            M037: 'Sstv',
            M038: 'Favorites',
            M039: 'RxActivity',
            M041: 'Log',
            M051: 'Aprs',
            M052: 'Msgs',
            M062: 'Gps',
            M098: 'Info',
            M0995: 'Info',
          };
          if (MAP[this.menuSeq]) {
            this.screen = MAP[this.menuSeq];
            this.menuSeq = '';
            this.menuTransitions++;
          }
        }
        return;
      }
      // En Screen::Hf
      const digitEntry = Object.entries(C).find(([name, code]) => code === k && /^[0-9]$/.test(name));
      if (digitEntry) {
        if (this.entryDigits.replace('.', '').length < 8) this.entryDigits += digitEntry[0];
        return;
      }
      if (this.entryDigits.length > 0) {
        if (k === C.STAR && !this.entryDot) { this.entryDigits += '.'; this.entryDot = true; return; }
        if (k === C.MENU || (k === C.STAR && this.entryDot)) {
          const v = parseFloat(this.entryDigits);
          const hz = this.entryDot ? Math.round(v * 1e6) : Math.round(v * 1e3);
          if (hz >= 150000 && hz < 64000000) { this.freq = Math.round(hz / 10) * 10; this._clampMode(); }
          this.entryDigits = ''; this.entryDot = false;
          return;
        }
        if (k === C.BACK || k === C.LEFT) { this.entryDigits = ''; this.entryDot = false; return; }
      }
      if (k === C.BACK) { this.screen = 'Home'; this.menuTransitions++; return; }
      if (k === C.SIDE2) {
        const order = ['AM', 'USB', 'LSB', 'CW', 'FM'].filter((m) => this._allowedModes().includes(m));
        this.mode = order[(order.indexOf(this.mode) + 1) % order.length];
        if (['USB', 'LSB', 'CW'].includes(this.mode)) this.stepIdx = 2;
        this._clampMode();
      } else if (k === C.LEFT) this.stepIdx = Math.min(3, this.stepIdx + 1);
      else if (k === C.RIGHT) this.stepIdx = Math.max(0, this.stepIdx - 1);
      else if (k === C.STAR) this.bwIdx = Math.min(this._rxKind() === 2 ? 1 : 3, this.bwIdx + 1);
      else if (k === C.HASH) this.bwIdx = Math.max(0, this.bwIdx - 1);
    }

    _readManyReply(w, first, count) {
      const items = [];
      if (w === FL.WHAT.ZONE) {
        for (const z of this.zones) if (z.idx >= first && z.idx < first + count) items.push([z.idx, [...padBytes(z.name, 16), 1, 1, 0, 0, 0, 0, 0xFF, 0xFF]]);
      } else if (w === FL.WHAT.CHANNEL) {
        for (const c of this.channels) if (c.num >= first && c.num < first + count) {
          items.push([c.num, [...FL.putU16(c.num), ...FL.putU16(c.zone), ...FL.putU32(c.freq10), ...padBytes(c.name, 16),
            c.mode, c.narrow, ...FL.putU16(c.rxT), ...FL.putU16(c.txT), ...FL.putU32(c.off >>> 0), c.pwr, 11, 4, 0, 0, c.flags, 0]]);
        }
      } else if (w === FL.WHAT.PRESET) {
        for (const pr of this.presets) if (pr.idx >= first && pr.idx < first + count) {
          items.push([pr.idx, [...padBytes(pr.name, 12), ...FL.putU32(pr.start10), ...FL.putU32(pr.end10), pr.step, pr.mode, 0, 0]]);
        }
      } else if (w === FL.WHAT.SAT) {
        for (const s of this.sats) if (s.idx >= first && s.idx < first + count) {
          const rec = new Array(152).fill(0);
          rec[0] = s.status; rec[1] = s.flags; rec[2] = s.tps.length;
          FL.putU32(s.id).forEach((v, i) => rec[4 + i] = v);
          padBytes(s.name, 16).forEach((v, i) => rec[8 + i] = v);
          s.tps.forEach((tp, k) => {
            const o = 72 + 16 * k;
            FL.putU32(tp.up).forEach((v, i) => rec[o + i] = v);
            FL.putU32(tp.down).forEach((v, i) => rec[o + 4 + i] = v);
            FL.putU16(tp.tone).forEach((v, i) => rec[o + 8 + i] = v);
            FL.putU16(tp.arm).forEach((v, i) => rec[o + 10 + i] = v);
            rec[o + 12] = tp.kind;
          });
          items.push([s.idx, rec]);
        }
      } else if (w === FL.WHAT.SAT_INFO && first === 0) {
        items.push([0, [...FL.putU16((-112) & 0xFFFF), 0, 0, ...FL.putU32(this.clockUtc - 86400), ...FL.putU32(this.clockUtc), 0, 0, 0, 0]]);
      } else if (w === FL.WHAT.WAYPOINT) {
        for (const wp of this.waypoints) if (wp.idx >= first && wp.idx < first + count) {
          items.push([wp.idx, [...padBytes(wp.name, 16), ...FL.putU32(wp.lat >>> 0), ...FL.putU32(wp.lon >>> 0), wp.src]]);
        }
      }
      const out = [0, 0];
      let nextIdx = first;
      for (const [idx, rec] of items) {
        if (out.length + 3 + rec.length > 235) break;
        out.push(...FL.putU16(idx), rec.length, ...rec);
        nextIdx = idx + 1;
      }
      out[0] = nextIdx & 0xFF; out[1] = (nextIdx >> 8) & 0xFF;
      return out;
    }

    _handle(f) {
      if (this._closed) return;
      const p = f.payload;
      if (f.ty === FL.MSG.HELLO) {
        this.subMask = 0;
        this.bleDark = false;
        this.screenDark = false;
        const ver = FL.ascii(this.ferriteF ? 'v0.9.9-ff2' : 'FICO 0.9.8');
        const caps = this.ferriteF ? FL.CAPS.FERRITEF : 0;
        return this._reply(f, 0, [FL.PROTOCOL, 240, this.authed ? 1 : 0, ver.length, ...ver, 1, caps, 3, 3, 1, 0, 0, 0]);
      }
      if (f.ty === FL.MSG.AUTH) {
        if (this.authed || String.fromCharCode(...p) === this.pin) { this.authed = true; return this._reply(f, 0); }
        return this._reply(f, 4);
      }
      if (!this.authed) return this._reply(f, 5);

      switch (f.ty) {
        case FL.MSG.INFO: {
          const ver = FL.ascii(this.ferriteF ? 'v0.9.9-ff2' : 'FICO 0.9.8'), call = FL.ascii('CX0048');
          return this._reply(f, 0, [ver.length, ...ver, ...FL.putU16(this.channels.length), ...FL.putU16(this.zones.length), this.presets.length, 165, 1, 2, call.length, ...call, 1, ...new Array(12).fill(0), 3, 3]);
        }
        case FL.MSG.STATE: return this._reply(f, 0, this._stateBytes());
        case FL.MSG.SLOT: {
          const s = this.slots[p[0] % 3], mask = p[1] || 0;
          let o = 2;
          if (mask & 32) { s.onChannel = false; s.ch = 0xFFFF; s.zone = 0xFFFF; s.name = ''; }
          if (mask & 1) { s.freq10 = FL.u32le(p, o); o += 4; }
          if (mask & 2) { s.mode = p[o++]; }
          if (mask & 64) this.activeSlot = p[0] % 3;
          return this._reply(f, 0, [p[0] % 3, this.activeSlot === p[0] % 3 ? 1 : 0, ...FL.putU16(s.ch), ...FL.putU32(s.freq10), s.mode, s.power, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        }
        case FL.MSG.TUNE: {
          const idx = p[0] % 3, op = p[1], s = this.slots[idx];
          if (op === FL.TUNE_OP.CHANNEL) {
            const chNum = FL.u16le(p, 2), ch = this.channels.find((c) => c.num === chNum);
            if (!ch) return this._reply(f, 9, FL.ascii('canal vacío'));
            if (ch.freq10 < 1800000) return this._reply(f, 9, FL.ascii('canal HF: abrir en modo HF'));
            s.onChannel = true; s.ch = ch.num; s.zone = ch.zone; s.freq10 = ch.freq10; s.mode = ch.mode; s.name = ch.name;
          } else if (op === FL.TUNE_OP.STEP) {
            s.freq10 = Math.max(6400000, s.freq10 + ((p[2] << 24) >> 24) * 1250);
          } else if (op === FL.TUNE_OP.GROUP) {
            s.freq10 = Math.max(6400000, s.freq10 + ((p[2] << 24) >> 24) * 100000);
          } else if (op === FL.TUNE_OP.ZONE) {
            const z = FL.u16le(p, 2), ch = this.channels.find((c) => c.zone === z && c.freq10 >= 1800000);
            if (ch) { s.onChannel = true; s.ch = ch.num; s.zone = z; s.freq10 = ch.freq10; s.mode = ch.mode; s.name = ch.name; }
          } else if (op === FL.TUNE_OP.SCAN) { s.scan = p[2] === 1; }
          else if (op === FL.TUNE_OP.QUIET) { s.muted = p[2] === 1; s.off = p[2] === 2; }
          return this._reply(f, 0, [idx, this.activeSlot === idx ? 1 : 0, ...FL.putU16(s.ch), ...FL.putU32(s.freq10), s.mode, s.power, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        }
        case FL.MSG.READ_MANY: return this._reply(f, 0, this._readManyReply(p[0], FL.u16le(p, 1), FL.u16le(p, 3)));
        case FL.MSG.STREAM: {
          const inner = p[0];
          const ip = p.slice(1);
          const pages = [];
          if (inner === FL.MSG.READ_MANY) {
            const what = ip[0], end = FL.u16le(ip, 1) + FL.u16le(ip, 3);
            let cur = FL.u16le(ip, 1);
            for (let g = 0; g < 16 && cur < end; g++) {
              const rep = this._readManyReply(what, cur, end - cur);
              pages.push(rep);
              const nxt = FL.u16le(rep, 0);
              if (nxt <= cur) break;
              cur = nxt;
            }
          } else if (inner === FL.MSG.UI) {
            const what = ip[0] || 0;
            const str = what === 2 ? this._statusLineText() : (what === 4 ? this._radioInfoLines() : (this._uiLines().join('\n') + '\n'));
            const bytes = Array.from(enc.encode(str));
            for (let i = 0; i < bytes.length || i === 0; i += 200) {
              const chunk = bytes.slice(i, i + 200);
              const more = i + 200 < bytes.length ? 1 : 0;
              pages.push([more, ...chunk]);
              if (!more) break;
            }
          } else {
            return this._reply(f, 3);
          }
          let seq = f.seq;
          for (let i = 0; i < pages.length; i++) {
            const ty = (i < pages.length - 1 ? FL.MSG.STREAM_MORE : FL.MSG.STREAM) | FL.ANSWER;
            this._sendWire(FL.buildFrame(ty, seq, [0, ...pages[i]], true));
            seq = (seq + 1) & 0xFF;
          }
          return;
        }
        case FL.MSG.BAUD: {
          const rate = FL.u32le(p, 0);
          if (rate === FL.BT_BAUD_STD || rate === FL.BT_BAUD_FAST) {
            this.btBaud = rate;
            return this._reply(f, 0);
          }
          return this._reply(f, 4);
        }
        case FL.MSG.HEARD: {
          const from = p[0] || 0, out = [this.heardList.length];
          for (let i = from; i < this.heardList.length; i++) {
            const st = this.heardList[i], call = FL.ascii(st.call), via = FL.ascii(st.via), cmt = FL.ascii(st.comment);
            const item = [1, call.length, ...call, st.sym.charCodeAt(0), ...FL.putU32(st.agoS), ...FL.putU16(st.times), ...FL.putU32(st.lat >>> 0), ...FL.putU32(st.lon >>> 0), via.length, ...via, cmt.length, ...cmt];
            if (out.length + item.length > 235) break;
            out.push(...item);
          }
          return this._reply(f, 0, out);
        }
        case FL.MSG.MSGS: {
          const from = p.length >= 2 ? FL.u16le(p, 0) : 0, out = [...FL.putU16(this.msgList.length)];
          for (let i = from; i < this.msgList.length; i++) {
            const m = this.msgList[i], pr = FL.ascii(m.peer), tx = FL.ascii(m.text);
            const item = [m.inbound ? 1 : 0, m.state, m.tries, ...FL.putU32(m.agoS), pr.length, ...pr, tx.length, ...tx];
            if (out.length + item.length > 235) break;
            out.push(...item);
          }
          return this._reply(f, 0, out);
        }
        case FL.MSG.LOG_READ: {
          const before = FL.u32le(p, 0), list = this.logEntries.filter((e) => e.seq < before);
          const top = (this.logEntries[0]?.seq || 0) + 1, out = [...FL.putU32(top), ...FL.putU16(this.logEntries.length), 0];
          let cnt = 0;
          for (const e of list) {
            const nm = FL.ascii(e.name), tx = FL.ascii(e.text);
            const item = [...FL.putU32(e.seq), ...FL.putU32(e.agoS), e.src, e.slot, e.flags, ...FL.putU32(e.freq10), ...FL.putU32(e.id), 0, 0, 0, 0];
            if (e.flags & 2) item.push(...FL.putU32(e.lat >>> 0), ...FL.putU32(e.lon >>> 0));
            item.push(nm.length, ...nm, tx.length, ...tx);
            if (out.length + item.length > 235) break;
            out.push(...item); cnt++;
          }
          out[6] = cnt;
          return this._reply(f, 0, out);
        }
        case FL.MSG.CLOCK:
          if (p.length === 4) { this.clockUtc = FL.u32le(p, 0); this.clockSrc = 2; }
          return this._reply(f, 0, [...FL.putU32(this.clockUtc), this.clockSrc]);
        case FL.MSG.PHONE_POS:
          this.lat = FL.i32le(p, 0); this.lon = FL.i32le(p, 4); this.gpsState = 2;
          return this._reply(f, 0);
        case FL.MSG.OPEN_SCREEN: {
          if (!this.ferriteF) return this._reply(f, 2);
          if (p.length !== 1) return this._reply(f, 3);
          this.directOpsReceived.push(['OPEN_SCREEN', p[0]]);
          if (this.locked) return this._reply(f, 9, FL.ascii('keys locked'));
          const T = FL.SCREEN_TARGET;
          const map = {
            [T.HOME]: 'Home', [T.HF]: 'Hf', [T.ZONES]: 'Zones', [T.SATS]: 'SatList',
            [T.APRS_HEARD]: 'Aprs', [T.APRS_MSGS]: 'Msgs', [T.GPS]: 'Gps',
            [T.FAVORITES]: 'Favorites', [T.SCOPE]: 'Scope', [T.COUNTER]: 'Counter',
            [T.TONE_SEARCH]: 'ToneSearch', [T.SSTV]: 'Sstv', [T.RX_ACTIVITY]: 'RxActivity',
            [T.LOG]: 'Log', [T.SYS_INFO]: 'Info', [T.ABOUT]: 'Info', [T.STATUS]: 'Status',
          };
          const dst = map[p[0]];
          if (!dst) return this._reply(f, 9, FL.ascii('unknown screen target'));
          this.screen = dst;
          this.menuSeq = '';
          this.menuTransitions++;
          this._scheduleUrgentLiveView();
          const idb = FL.ascii(this.screen);
          return this._reply(f, 0, [p[0], idb.length, ...idb]);
        }
        case FL.MSG.HF_SET: {
          if (!this.ferriteF) return this._reply(f, 2);
          const mask = p[0] || 0;
          if (mask & ~0x3F) return this._reply(f, 3);
          this.directOpsReceived.push(['HF_SET', mask]);
          if (mask !== 0 && this.locked) return this._reply(f, 9, FL.ascii('keys locked'));
          let o = 1;
          let targetF = this.freq;
          if (mask & FL.HF_MASK.FREQ) {
            if (o + 4 > p.length) return this._reply(f, 3);
            const fHz = FL.u32le(p, o) * 10; o += 4;
            if (fHz < 150000 || fHz >= 64000000) return this._reply(f, 9, FL.ascii('freq out of HF range'));
            targetF = fHz;
          }
          let reqMode = null;
          if (mask & FL.HF_MASK.MODE) {
            if (o + 1 > p.length) return this._reply(f, 3);
            const mName = FL.HF_ID_TO_MODE[p[o++]];
            if (!mName) return this._reply(f, 9, FL.ascii('invalid HF mode'));
            reqMode = mName;
          }
          let reqStep = null;
          if (mask & FL.HF_MASK.STEP) {
            if (o + 1 > p.length) return this._reply(f, 3);
            reqStep = p[o++];
            if (reqStep > 3) return this._reply(f, 9, FL.ascii('step index 0..3'));
          }
          let reqBw = null;
          if (mask & FL.HF_MASK.BW) {
            if (o + 1 > p.length) return this._reply(f, 3);
            reqBw = p[o++];
            if (reqBw > 3) return this._reply(f, 9, FL.ascii('bw index 0..3'));
          }
          if (mask & FL.HF_MASK.STEP_DELTA) {
            if (o + 1 > p.length) return this._reply(f, 3);
            const delta = (p[o++] << 24) >> 24;
            if (Math.abs(delta) > 20) return this._reply(f, 9, FL.ascii('step delta max 20'));
            targetF = Math.max(150000, Math.min(63999990, targetF + delta * this._stepsList()[this.stepIdx % 4]));
          }
          if (reqMode) {
            const allowed = targetF >= 18000000 ? ['AM', 'FM'] : (this.ssbPatch ? ['AM', 'USB', 'LSB', 'CW'] : ['AM']);
            if (!allowed.includes(reqMode)) return this._reply(f, 9, FL.ascii('mode not allowed here'));
            this.mode = reqMode;
          }
          this.freq = targetF;
          this._clampMode();
          if (reqStep !== null) this.stepIdx = reqStep;
          if (reqBw !== null) this.bwIdx = Math.min(this._rxKind() === 2 ? 1 : 3, reqBw);
          if (mask & FL.HF_MASK.OPEN) { this.screen = 'Hf'; this.menuTransitions++; }
          if (mask !== 0) this._scheduleUrgentLiveView();
          const inHf = this.screen === 'Hf' ? 1 : 0;
          const mId = FL.HF_MODE_TO_ID[this.mode] ?? 2;
          const flags = (this.ssbPatch ? 1 : 0) | (this.freq >= 18000000 ? 2 : 0);
          return this._reply(f, 0, [
            inHf, ...FL.putU32(Math.round(this.freq / 10)), mId, this.stepIdx % 4,
            this.bwIdx % (this._rxKind() === 2 ? 2 : 4), flags,
            ...FL.putU16(Math.round(this.rssi) & 0xFFFF), Math.max(0, Math.round(this.snr)), 255,
          ]);
        }
        case FL.MSG.BLE_DARK: {
          if (!this.ferriteF) return this._reply(f, 2);
          if (p.length > 1 || (p.length === 1 && p[0] > 1)) return this._reply(f, 3);
          this.directOpsReceived.push(['BLE_DARK', p.length ? p[0] : -1]);
          if (p.length === 1) {
            this.bleDark = p[0] === 1;
            this.screenDark = this.bleDark;
            this._scheduleUrgentLiveView();
          }
          return this._reply(f, 0, [this.bleDark ? 1 : 0, this.screenDark ? 1 : 0, this.screenDark ? 0 : 70]);
        }
        case FL.MSG.SAT_SET: {
          if (!this.ferriteF) return this._reply(f, 2);
          const mask = p[0] || 0;
          if (mask & ~0x3F) return this._reply(f, 3);
          this.directOpsReceived.push(['SAT_SET', mask]);
          if (mask !== 0 && this.locked) return this._reply(f, 9, FL.ascii('keys locked'));
          let o = 1;
          if ((mask & FL.SAT_MASK.OPEN) && !['SatList', 'SatPass'].includes(this.screen)) {
            this.screen = 'SatList';
            this.menuTransitions++;
          }
          if (mask & FL.SAT_MASK.ROW) {
            const row = p[o++];
            if (row >= this.sats.length) return this._reply(f, 9, FL.ascii('pass row out of range'));
            this.satSel = row;
          }
          if (mask & FL.SAT_MASK.VIEW) {
            const v = p[o++];
            this.screen = v === 0 ? 'SatList' : 'SatPass';
          }
          if (mask & FL.SAT_MASK.TRIM_DELTA) {
            const d = (p[o++] << 24) >> 24;
            this.satTrim = Math.max(-500, Math.min(500, this.satTrim + d * 10));
          }
          if (mask & FL.SAT_MASK.TRIM_RESET) this.satTrim = 0;
          if (mask & FL.SAT_MASK.TP) o++;
          if (mask !== 0) this._scheduleUrgentLiveView();
          const s = this.sats[this.satSel % this.sats.length], tp = s.tps[0];
          const inSat = ['SatList', 'SatPass'].includes(this.screen) ? 1 : 0;
          const page = this.screen === 'SatPass' ? 1 : 0;
          const nm = FL.ascii(s.name);
          return this._reply(f, 0, [
            inSat, page, 4, this.sats.length, this.satSel, this.satSel, 0,
            ...FL.putU16(this.satTrim & 0xFFFF),
            ...FL.putU32((tp.down + this.satTrim) >>> 0),
            ...FL.putU32(tp.up >>> 0),
            ...FL.putU16(tp.tone),
            nm.length, ...nm,
          ]);
        }
        case FL.MSG.UI: {
          const what = p[0] || 0;
          const str = what === 2 ? this._statusLineText() : (what === 4 ? this._radioInfoLines() : (this._uiLines().join('\n') + '\n'));
          const bytes = Array.from(enc.encode(str));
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
          this._handleKey(p[0], p[1], false);
          this._scheduleUrgentLiveView();
          return this._reply(f, 0);
        case FL.MSG.SUBSCRIBE:
          this.subMask = p[0];
          this._reply(f, 0, [p[0], 1]);
          if ((p[0] & FL.SUB.UI) && !(p[2] & FL.SUB.RENEW)) setTimeout(() => this._pushLiveViewFull(), 30);
          if ((p[0] & FL.SUB.STATE) && !(p[2] & FL.SUB.RENEW)) setTimeout(() => this._pushStateEvent(), 40);
          return;
        default: return this._reply(f, 2);
      }
    }

    async close() {
      if (this._closed) return;
      this._closed = true;
      clearInterval(this._qsbTimer); clearTimeout(this._urgentTimer);
      this._qsbTimer = null;
      if (this.onClose) this.onClose();
    }
  }

  /** Controlador integral RX-ONLY con navegación confirmada, prevención de bucles/duplicados y sincronización en ambos sentidos. */
  class FerriteHfAdapter {
    constructor() {
      this.port = null; this.session = null;
      this.connected = false; this.awaitingPin = false;
      this.transportKind = 'none'; // 'none' | 'sim' | 'ble'
      this.deviceName = ''; this.radioInfo = null;
      this.hasFerriteF = false;
      this.bleDarkState = { bleDark: false, screenDark: false, backlightPct: 100 };
      this.bleRate = FL.BT_BAUD_STD;
      this.lastSatState = null;

      this.onState = null;       // HF state
      this.onRadioState = null;  // STATE (radio + slots A/B/C)
      this.onUiScreen = null;    // UI parsed (LiveView / confirmación)
      this.onAprsPush = null;
      this.onLogPush = null;
      this.onConnection = null;
      this.onSyncStatus = null;  // (kind: 'ok'|'busy'|'warn'|'error', text: string)
      this.onBleDark = null;     // (state: { supported, bleDark, screenDark, backlightPct })
      this.onBleRate = null;     // (rate: 9600 | 115200)

      this._subMask = FL.SUB.UI | FL.SUB.STATE;
      this._renewTimer = null; this._settleTimer = null;
      this._knobAccum = 0; this._flushing = false; this._pendingOp = null;
      this._lastKnobSentAt = 0; this._lastLiveAt = 0;

      // Control anti-bucle y anti-duplicados de navegación
      this._navToken = 0;
      this._navigating = false;
      this._suppressFollowUntil = 0;

      this.lastConfirmed = null;
      this.lastRadioState = null;
      this.lastUi = null;
    }

    isSim() { return this.transportKind === 'sim'; }
    isRealBle() { return this.transportKind === 'ble'; }
    isNavigating() { return this._navigating || performance.now() < this._suppressFollowUntil; }

    hasPendingTune() {
      return this._knobAccum !== 0 || this._flushing || (performance.now() - this._lastKnobSentAt < 260);
    }

    capabilitiesFor(freqHz, mode) {
      const chip1 = freqHz >= 18000000;
      const ssb = !chip1 && ['USB', 'LSB', 'CW'].includes(mode);
      return {
        minHz: 150000, maxHz: 63999990,
        modes: chip1 ? ['AM', 'FM'] : ['AM', 'USB', 'LSB', 'CW'],
        steps: chip1 ? [5000, 10000] : (ssb ? [10, 100, 1000] : [1000, 5000, 10000]),
        bws: chip1 ? [] : (ssb ? ['0.5', '2.2', '3.0'] : ['3.0', '6.0']),
        rxChip: chip1 ? 'BK4829' : 'SI4732',
      };
    }

    async connect(kind = 'auto', simOpts = {}) {
      await this.disconnect(true);
      const isSimMode = kind === 'sim';
      this.transportKind = isSimMode ? 'sim' : 'ble';
      this._emitConn('connecting', isSimMode ? 'Iniciando simulador Ferrite COBS+CRC16…' : 'Conectando por BLE real con RT-950 PRO…');
      try {
        if (isSimMode) {
          this.port = new SimFerritePort(simOpts);
        } else {
          const backend = detectBleBackend();
          if (backend === 'capacitor') this.port = new CapacitorBlePort();
          else if (backend === 'webble') this.port = new WebBlePort();
          else {
            throw new Error(isIOSDevice()
              ? 'En iPhone 15 Safari bloquea Web Bluetooth. Abre FICO TUNE en Bluefy (App Store) para BLE real.'
              : 'Navegador sin Web Bluetooth. Usa Chrome/Edge en HTTPS o localhost.');
          }
        }
        this.deviceName = await this.port.connect(kind === 'scanAll');
        this.port.onClose = () => this._handleUnexpectedClose();
        this.session = new FL.LinkSession(this.port);
        this.session.onLiveUi = (ui) => { this._lastLiveAt = performance.now(); this._ingestUi(ui, true); };
        this.session.onLiveState = (st) => { this.lastRadioState = st; if (this.onRadioState) this.onRadioState(st); };
        this.session.onHeardEvent = (st) => { if (this.onAprsPush) this.onAprsPush('heard', st); };
        this.session.onMsgEvent = (m) => { if (this.onAprsPush) this.onAprsPush('msg', m); };
        this.session.onLogEvent = (e) => { if (this.onLogPush) this.onLogPush(e); };
        this.session.onNeedResubscribe = () => {
          if (this.connected && this.session) this.session.subscribe(this._subMask, 5, false).catch(() => {});
        };

        this.port.stage = 'B6 · Sincronización Ferrite';
        await this.session.sync();
        this.port.stage = 'B7 · Identificación Ferrite';
        const hello = await this.session.hello('FicoTune');
        this.helloInfo = hello;
        this.hasFerriteF = !!hello.hasFerriteF;
        this.readAcars = !this.isSim() && !this.hasFerriteF && /(?:^|[^0-9])0[.]9[.]19(?![0-9])/.test(hello.version);
        this._subMask = (this._subMask & ~64) | (this.readAcars ? 64 : 0);
        this.bleDarkState = { bleDark: false, screenDark: false, backlightPct: 100 };
        if (!hello.mayGo) {
          this.awaitingPin = true;
          this._emitConn('pin', `PIN Bluetooth requerido por ${this.deviceName} · ${hello.version}.`);
          return { needPin: true };
        }
        this.port.stage = 'B8 · Lectura inicial';
        await this._completeSetup();
        return { needPin: false };
      } catch (err) {
        const stage = this.port?.stage || 'B0 · Inicio de Bluetooth';
        const detail = (typeof err === 'string' ? err : err?.message || err?.error?.message || err?.error || err?.name || err?.code);
        const hint = stage.startsWith('B1') ? ' Si la lista está vacía, revisá el permiso Bluetooth de Bluefy y que la radio no esté conectada a otra app.' : '';
        await this.disconnect(true);
        this._emitConn('disconnected', stage + ' · ' + (detail || 'Sin detalle del navegador') + hint);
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
      try {
        const st = await this.session.state();
        if (st) { this.lastRadioState = st; if (this.onRadioState) this.onRadioState(st); }
      } catch { /* fallback */ }
      // Leer estado actual real de la radio SIN imponer ni cambiar pantalla por sorpresa si ya está en una válida
      const ui = await this.session.ui();
      this.connected = true;
      this._ingestUi(ui, false);
      await this.session.subscribe(this._subMask, 5, false);
      window.dispatchEvent(new Event('flightSync'));
      this._renewTimer = setInterval(() => {
        if (this.connected && this.session) this.session.subscribe(this._subMask, 5, true).catch(() => {});
      }, 6500);
      const call = this.radioInfo.callsign ? ` · ${this.radioInfo.callsign}` : '';
      const tag = this.isSim() ? 'SIMULADOR BLE' : 'BLE REAL';
      const proto = this.hasFerriteF ? 'FerriteF' : 'Ferrite v1';
      this._emitBleDark();
      this._emitBleRate();
      this._emitConn(this.isSim() ? 'sim' : 'connected', `${tag} (${proto}): ${this.deviceName} (${this.radioInfo.version}${call}) · RX ONLY`);
    }

    _emitBleDark() {
      if (this.onBleDark) this.onBleDark({ supported: this.hasFerriteF, ...this.bleDarkState });
    }
    _emitBleRate() {
      if (this.onBleRate) this.onBleRate(this.bleRate);
    }

    /** LINK-15.1: alterna velocidad BT513 9600 ↔ 115200 baud con desbloqueo FF31 y rollback seguro a 9600. */
    async setBleFast(enable) {
      if (!this.connected || !this.session) throw new Error('Sin conexión BLE.');
      const target = enable ? FL.BT_BAUD_FAST : FL.BT_BAUD_STD;
      if (target === this.bleRate) return this.bleRate;
      this._emitSync('busy', enable ? 'Negociando BLE rápido 115200 baud (FF31)…' : 'Volviendo a BLE estándar 9600 baud…');
      try {
        await this.session.setBaud(target);
        await FL.sleep(150);
        if (enable) {
          const unlocked = this.port && this.port.unlockFast115200 ? await this.port.unlockFast115200() : false;
          if (!unlocked) throw new Error('El módulo o navegador no expuso FF31 (se mantiene 9600 baud).');
        }
        if (this.port && this.port.setPace) this.port.setPace(enable ? FL.BLE_PACE_FAST_MS : FL.BLE_PACE_MS);
        await this.session.sync();
        await this.session.hello('FicoTune');
        await this.session.subscribe(this._subMask, 5, false);
        this.bleRate = target;
        this._emitBleRate();
        this._emitSync('ok', enable ? 'BLE rápido activo · 115200 baud (×5)' : 'BLE estándar activo · 9600 baud');
        return this.bleRate;
      } catch (err) {
        // Rollback seguro a 9600 baud (la radio regresa sola a 9600 tras 3 s sin HELLO, LINK-15.1)
        if (this.port && this.port.setPace) this.port.setPace(FL.BLE_PACE_MS);
        this.bleRate = FL.BT_BAUD_STD;
        this._emitBleRate();
        try {
          await FL.sleep(400);
          await this.session.sync();
          await this.session.hello('FicoTune');
          await this.session.subscribe(this._subMask, 5, false);
        } catch { /* radio ya se recuperará al siguiente ciclo */ }
        this._emitSync('warn', `Se mantuvo 9600 baud: ${err.message}`);
        return this.bleRate;
      }
    }

    /** FerriteF `SAT_SET (0x3B)`: selección directa de pase / vista / trim Doppler en 1 trama RX-ONLY. */
    async satSet(opts = {}) {
      if (!this.connected || !this.session) return null;
      if (!this.hasFerriteF) return null;
      this._suppressFollowUntil = performance.now() + 900;
      const st = await this.session.satSet(opts);
      this.lastSatState = st;
      if (st.inSat) {
        const scrId = st.page === 1 ? 'SatPass' : st.page === 2 ? 'SatPoint' : 'SatList';
        this.lastUi = {
          ...(this.lastUi || {}),
          screen: { id: scrId, name: scrId === 'SatPass' ? 'Satellite pass' : 'Satellites' },
          sat: { state: st.state, passes: st.passes, done: st.passes, all: st.passes, alarm: 5 },
          pass: st.page === 1 ? {
            name: st.name,
            down: (st.downHz / 1e6).toFixed(5),
            up: (st.upHz / 1e6).toFixed(5),
            tone: st.toneHz.toFixed(1),
            trim: st.trimHz,
            up_now: 1,
          } : null,
        };
        if (this.onUiScreen) this.onUiScreen(this.lastUi, false);
      }
      return st;
    }

    async setBleDark(enable) {
      if (!this.connected || !this.session) throw new Error('Sin conexión BLE.');
      if (!this.hasFerriteF) throw new Error('BLE DARK requiere firmware FerriteF.');
      const st = await this.session.bleDark(!!enable);
      this.bleDarkState = st;
      this._emitBleDark();
      this._emitSync('ok', st.bleDark ? 'BLE DARK activo · pantalla de la radio apagada' : 'Pantalla de la radio reactivada');
      return st;
    }

    _ingestHfState(hf) {
      if (!hf) return;
      const d = Math.round(hf.rssiDbm);
      const sText = d <= -73
        ? `S${Math.max(0, Math.min(9, Math.floor(Math.max(0, d + 127) / 6)))}`
        : `S9+${Math.floor((d + 73) / 10) * 10}`;
      this.lastConfirmed = {
        freqHz: hf.freqHz, mode: hf.mode, stepHz: hf.stepHz,
        stepLabel: hf.stepHz >= 1000 ? `${hf.stepHz / 1000} kHz` : `${hf.stepHz} Hz`,
        bw: hf.bw, bwRaw: hf.bw, band: '', rx: hf.chip1 ? 'CHIP 1' : 'SI4732',
        signal: { valid: hf.inHf && !hf.loading, sText, eqDbm: hf.rssiDbm, rssiDbm: hf.rssiDbm, snrDb: hf.chip1 ? null : hf.snr },
        capabilities: this.capabilitiesFor(hf.freqHz, hf.mode),
      };
      if (this.onState) this.onState(this.lastConfirmed);
    }

    async setSubscriptionMask(mask) {
      // Mantener siempre UI | STATE para sincronización bidireccional con botones físicos
      const eff = mask | FL.SUB.UI | FL.SUB.STATE | (this.readAcars ? 64 : 0);
      if (eff === this._subMask) return;
      this._subMask = eff;
      if (this.connected && this.session) {
        await this.session.subscribe(eff, 5, false).catch(() => {});
      }
    }

    _ingestUi(ui, fromPush = false) {
      if (!ui) return;
      this.lastUi = ui;
      // Si una tecla física despertó la pantalla en la radio (state dark=0), reflejarlo de inmediato en BLE DARK
      if (this.hasFerriteF && ui.state && ui.state.dark !== undefined) {
        const isDark = !!ui.state.dark;
        if (this.bleDarkState.bleDark && !isDark) {
          this.bleDarkState = { bleDark: false, screenDark: false, backlightPct: 70 };
          this._emitBleDark();
        } else if (this.bleDarkState.screenDark !== isDark) {
          this.bleDarkState.screenDark = isDark;
          this._emitBleDark();
        }
      }
      if (this.onUiScreen) this.onUiScreen(ui, fromPush);
      if (!ui.hf || ui.hf.loading !== undefined) return;
      const freqHz = FL.mhzStringToHz(ui.hf.freq);
      if (!freqHz) return;
      const mode = ui.hf.mode || 'AM';
      const stepHz = FL.stepLabelToHz(ui.hf.step) || 100;
      const bw = FL.bwLabelToKey(ui.hf.bw) || String(ui.hf.bw || '');
      const sig = FL.parseHfSignal(ui.hf.signal);
      this.lastConfirmed = {
        freqHz, mode, stepHz, stepLabel: ui.hf.step || '', bw, bwRaw: ui.hf.bw || '',
        band: ui.hf.band || '', rx: ui.hf.rx || '', signal: sig,
        capabilities: this.capabilitiesFor(freqHz, mode),
      };
      if (this.onState) this.onState(this.lastConfirmed);
    }

    /** Navegación determinística y confirmada de la pantalla física del RT-950 Pro.
     * - Verifica primero `UI what=2` (rápido, ~80 B): si ya está en pantalla destino, no reenvía teclas.
     * - Si debe salir a Home, prueba 1 `BACK` corto y si sigue anidado usa `BACK:long` (`go_home`).
     * - Envía secuencia verificada de `nav.rs`, confirma el `screen.id` resultante y avisa si falla o vence el tiempo.
     */
    async navigateTo({ target = undefined, keys = [], fallbackKeys = null, expectedScreens = [], label = '', timeoutMs = 8500 } = {}) {
      if (!this.connected || !this.session) {
        return { ok: false, error: 'Sin conexión BLE con la radio.' };
      }
      const token = ++this._navToken;
      const deadline = performance.now() + timeoutMs;
      const stale = () => token !== this._navToken || !this.connected || !this.session;
      const remaining = () => Math.max(400, Math.round(deadline - performance.now()));
      const checkTimeout = () => {
        if (performance.now() > deadline) {
          const e = new Error(`Tiempo agotado sincronizando ${label || 'pantalla'} en la radio.`);
          e.isTimeout = true;
          throw e;
        }
      };

      this._navigating = true;
      this._suppressFollowUntil = performance.now() + 2600;
      this._emitSync('busy', `Sincronizando ${label || 'pantalla'} en la radio…`);

      try {
        // ---- RUTA RÁPIDA FERRITEF (`OPEN_SCREEN 0x38` en 1 trama, sin simular teclas ni dibujar menús) ----
        if (this.hasFerriteF && target !== undefined) {
          try {
            const opened = await this.session.openScreen(target, Math.min(3500, remaining()));
            if (stale()) return { ok: false, superseded: true };
            checkTimeout();
            const landed = opened.screenId || '';
            const ok = !expectedScreens.length || expectedScreens.includes(landed);
            if (ok) {
              if (target === FL.SCREEN_TARGET.HF) {
                // Lectura compacta HF_SET (13 B) en lugar de UI(0) de ~600 B
                let hf = await this.session.hfSet({}, Math.min(3000, remaining()));
                for (let tries = 0; tries < 8 && hf.loading; tries++) {
                  if (stale()) return { ok: false, superseded: true };
                  checkTimeout();
                  await FL.sleep(220);
                  hf = await this.session.hfSet({}, Math.min(3000, remaining()));
                }
                if (stale()) return { ok: false, superseded: true };
                this._ingestHfState(hf);
                this.lastUi = { ...(this.lastUi || {}), screen: { id: landed, name: 'HF mode' } };
              } else if (target === FL.SCREEN_TARGET.HOME) {
                this.lastUi = { ...(this.lastUi || {}), screen: { id: landed, name: 'Home' } };
              } else {
                // Hidratar filas en vivo (SatList, Tools, etc.) sin bloquear el salto
                const ui = await this.session.ui(Math.min(4500, remaining())).catch(() => null);
                if (stale()) return { ok: false, superseded: true };
                if (ui) this._ingestUi(ui, false);
                else this.lastUi = { ...(this.lastUi || {}), screen: { id: landed, name: label } };
              }
              this._emitSync('ok', `Sincronizado directo · ${label || landed}`);
              return { ok: true, screenId: landed, direct: true };
            }
            const errMsg = `No se confirmó ${label}: la radio respondió en "${landed || 'desconocida'}".`;
            this._emitSync('error', errMsg);
            return { ok: false, screenId: landed, error: errMsg };
          } catch (err) {
            if (stale()) return { ok: false, superseded: true };
            // Si el firmware respondió UnknownType (status 2), degradar limpiamente a modo Ferrite legacy
            if (err && err.name === 'RadioError' && err.status === 2) {
              this.hasFerriteF = false;
              this._emitBleDark();
            } else {
              const reason = err?.message || `Error abriendo ${label}`;
              const msg = /keys locked/i.test(reason)
                ? 'Teclado bloqueado en la radio (mantén # para desbloquear).'
                : err?.isTimeout
                  ? `Tiempo agotado al sincronizar ${label || 'la radio'}. Verifica el enlace BLE y reintenta.`
                  : `No se pudo abrir ${label}: ${reason}`;
              this._emitSync('error', msg);
              return { ok: false, error: msg, timedOut: !!err?.isTimeout };
            }
          }
        }

        // ---- RUTA LEGACY COMPATIBLE (Ferrite anterior / FICO 0.9.8 por MENU 0 ...) ----
        // 1. Lectura rápida del estado de pantalla actual (~80 B)
        let st = await this.session.uiStatus(Math.min(3500, remaining()));
        if (stale()) return { ok: false, superseded: true };
        checkTimeout();

        if (st && st.keyed && st.keyed !== '-') {
          const msg = `La radio está transmitiendo (${st.keyed}): cambio de pantalla cancelado.`;
          this._emitSync('warn', msg);
          return { ok: false, error: msg };
        }

        // Si ya está exactamente en una de las pantallas destino, solo leer UI(0) para sincronizar datos
        if (st && expectedScreens.length && expectedScreens.includes(st.screenId)) {
          const ui = await this.session.ui(Math.min(4500, remaining()));
          if (stale()) return { ok: false, superseded: true };
          this._ingestUi(ui, false);
          this._emitSync('ok', `Sincronizado · ${ui.screen?.name || label}`);
          return { ok: true, screenId: ui.screen?.id || st.screenId, ui, skippedKeys: true };
        }

        // 2. Volver a Home si no estamos ya en Home
        if (!st || st.screenId !== 'Home') {
          await this.session.press('BACK', 'short', Math.min(3000, remaining()));
          if (stale()) return { ok: false, superseded: true };
          st = await this.session.uiStatus(Math.min(3000, remaining()));
          if (stale()) return { ok: false, superseded: true };
          checkTimeout();

          if (!st || st.screenId !== 'Home') {
            await this.session.press('BACK', 'long', Math.min(3500, remaining()));
            if (stale()) return { ok: false, superseded: true };
            st = await this.session.uiStatus(Math.min(3000, remaining()));
            if (stale()) return { ok: false, superseded: true };
            checkTimeout();
          }

          if (!st || st.screenId !== 'Home') {
            const uiFail = await this.session.ui(Math.min(4000, remaining())).catch(() => null);
            if (stale()) return { ok: false, superseded: true };
            if (uiFail) this._ingestUi(uiFail, false);
            const reason = uiFail?.bar?.lock ? 'Teclado bloqueado en la radio (mantén # para desbloquear).'
              : uiFail?.screen?.id === 'LowPower' ? 'Modo Bajo Consumo activo en la radio.'
              : uiFail?.toast ? `${uiFail.toast.head}: ${uiFail.toast.body}`
              : `No se pudo volver a Inicio (radio en "${st?.screenId || '?'}").`;
            this._emitSync('error', reason);
            return { ok: false, screenId: st?.screenId || '', ui: uiFail, error: reason };
          }
        }

        // 3. Ejecutar la secuencia MENU verificada y confirmar primero con `UI(2)` compacto (~80 B)
        const runSequence = async (seq) => {
          for (const k of seq) {
            if (stale()) return null;
            checkTimeout();
            await this.session.press(k, 'short', Math.min(3000, remaining()));
          }
          if (stale()) return null;
          checkTimeout();
          // Confirmación rápida con UI(2) (~80 B) antes de traer UI(0)
          const stAfter = await this.session.uiStatus(Math.min(3000, remaining())).catch(() => null);
          if (stale()) return null;
          if (stAfter && expectedScreens.length && !expectedScreens.includes(stAfter.screenId) && fallbackKeys) {
            return { screen: { id: stAfter.screenId, name: stAfter.screenId }, _statusOnly: true };
          }
          let ui = await this.session.ui(Math.min(4500, remaining()));
          for (let tries = 0; tries < 6 && ui && ui.hf && ui.hf.loading !== undefined; tries++) {
            if (stale()) return null;
            checkTimeout();
            await FL.sleep(250);
            ui = await this.session.ui(Math.min(4500, remaining()));
          }
          return ui;
        };

        let ui = keys.length ? await runSequence(keys) : await this.session.ui(Math.min(4500, remaining()));
        if (stale()) return { ok: false, superseded: true };

        if (fallbackKeys && ui && expectedScreens.length && !expectedScreens.includes(ui.screen?.id)) {
          await this.session.press('BACK', 'long', Math.min(3500, remaining()));
          if (stale()) return { ok: false, superseded: true };
          ui = await runSequence(fallbackKeys);
          if (stale()) return { ok: false, superseded: true };
        }
        if (ui && ui._statusOnly) {
          ui = await this.session.ui(Math.min(4500, remaining()));
          if (stale()) return { ok: false, superseded: true };
        }

        if (ui) this._ingestUi(ui, false);
        const landed = ui?.screen?.id || '';
        const ok = !expectedScreens.length || expectedScreens.includes(landed);

        if (ok) {
          this._emitSync('ok', `Sincronizado · ${ui?.screen?.name || label}`);
          return { ok: true, screenId: landed, ui };
        }

        const toastTxt = ui?.toast ? ` (${ui.toast.head}: ${ui.toast.body})` : '';
        const lockTxt = ui?.bar?.lock ? ' — teclado bloqueado en la radio' : '';
        const errMsg = `No se confirmó ${label}: la radio respondió en "${landed || 'desconocida'}"${toastTxt}${lockTxt}.`;
        this._emitSync('error', errMsg);
        return { ok: false, screenId: landed, ui, error: errMsg, toast: ui?.toast || null };
      } catch (err) {
        if (stale()) return { ok: false, superseded: true };
        const msg = err.isTimeout
          ? `Tiempo agotado al sincronizar ${label || 'la radio'}. Verifica el enlace BLE y reintenta.`
          : (err.message || `Error al sincronizar ${label}`);
        this._emitSync('error', msg);
        return { ok: false, error: msg, timedOut: !!err.isTimeout };
      } finally {
        if (token === this._navToken) {
          this._navigating = false;
          this._suppressFollowUntil = performance.now() + 450;
        }
      }
    }

    async sendKey(keyName, how = 'short') {
      if (!this.connected || !this.session) return null;
      this._suppressFollowUntil = performance.now() + 1200;
      await this.session.press(keyName, how);
      const ui = await this.session.ui();
      this._ingestUi(ui, false);
      return ui;
    }

    async sendKnob(steps) {
      if (!this.connected || !this.session) return null;
      this._suppressFollowUntil = performance.now() + 1200;
      await this.session.knob(steps);
      const ui = await this.session.ui();
      this._ingestUi(ui, false);
      return ui;
    }

    async refreshState() {
      if (!this.connected || !this.session) return null;
      const st = await this.session.state();
      if (st) { this.lastRadioState = st; if (this.onRadioState) this.onRadioState(st); }
      return st;
    }

    async setSlot(slotIdx, opts) {
      if (!this.connected || !this.session) return null;
      // Seguridad RX-ONLY: si el slot está en canal y se cambia modo, pasar a VFO para no escribir flash del canal
      const safe = { ...opts };
      const cur = this.lastRadioState?.slots?.[slotIdx];
      if (cur && cur.onChannel && (safe.modeId !== undefined || safe.freqHz !== undefined)) safe.vfo = true;
      await this.session.slotSet(slotIdx, safe);
      return this.refreshState();
    }

    async tuneSlot(slotIdx, op, arg) {
      if (!this.connected || !this.session) return null;
      await this.session.tune(slotIdx, op, arg);
      return this.refreshState();
    }

    async loadZones() {
      const raw = await this.session.readMany(FL.WHAT.ZONE, 0, 512, 80);
      return raw.map(([i, b]) => FL.parseZoneRecord(i, b)).filter(Boolean);
    }
    async loadChannels(limit = 160) {
      const raw = await this.session.readMany(FL.WHAT.CHANNEL, 0, 4000, limit);
      return raw.map(([i, b]) => FL.parseChannelRecord(i, b)).filter(Boolean);
    }
    async loadPresets() {
      const raw = await this.session.readMany(FL.WHAT.PRESET, 0, 64, 40);
      return raw.map(([i, b]) => FL.parsePresetRecord(i, b)).filter(Boolean);
    }
    async loadSatellites() {
      const satsRaw = await this.session.readMany(FL.WHAT.SAT, 0, 32, 32);
      let info = null;
      try {
        const infoRaw = await this.session.readMany(FL.WHAT.SAT_INFO, 0, 1, 1);
        if (infoRaw.length) info = FL.parseSatInfoRecord(infoRaw[0][1]);
      } catch { /* sin sat_info */ }
      return { sats: satsRaw.map(([i, b]) => FL.parseSatRecord(i, b)).filter(Boolean), info };
    }
    async loadWaypoints() {
      const raw = await this.session.readMany(FL.WHAT.WAYPOINT, 0, 256, 60);
      return raw.map(([i, b]) => FL.parseWaypointRecord(i, b)).filter(Boolean);
    }
    async loadAprs() {
      const [heard, msgs] = await Promise.all([this.session.heard(40), this.session.messages(40)]);
      return { heard, msgs };
    }
    async loadLog(max = 35) { return this.session.readLog(max); }
    async readClock() { return this.session.clockRead(); }
    async syncClockNow() { return this.session.clockSet(Math.floor(Date.now() / 1000)); }
    async sendPhoneGps(lat, lon, altM, accM) {
      await this.session.sendPhonePos(lat, lon, altM, accM, 0);
      return this.refreshState();
    }
    async loadSystemDiagnostics() {
      const [info, state, uiRadio, clock] = await Promise.all([
        this.session.info(),
        this.session.state().catch(() => null),
        this.session.radioInfoText().catch(() => ''),
        this.session.clockRead().catch(() => null),
      ]);
      this.radioInfo = info;
      if (state) this.lastRadioState = state;
      return { info, state, uiRadio, clock };
    }

    // ---- Cola de baja latencia HF (0 bloqueo UI(0) al girar dial) ----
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
    queueMode(targetMode) { if (this.connected) { this._pendingOp = { kind: 'mode', mode: targetMode }; this._pump(); } }
    queueStep(targetStepHz) { if (this.connected) { this._pendingOp = { kind: 'step', stepHz: targetStepHz }; this._pump(); } }
    queueBw(targetBw) { if (this.connected) { this._pendingOp = { kind: 'bw', bw: targetBw }; this._pump(); } }

    _scheduleQuietFallbackRead(sentAt) {
      clearTimeout(this._settleTimer);
      this._settleTimer = setTimeout(async () => {
        if (!this.connected || !this.session || this._flushing || this._knobAccum !== 0 || this._navigating) return;
        if (this._lastLiveAt < sentAt) {
          try { this._ingestUi(await this.session.ui(), false); } catch { /* ignore */ }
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
            const op = this._pendingOp; this._pendingOp = null;
            const handledDirect = await this._execOp(op);
            if (!handledDirect && this.connected && this.session) this._ingestUi(await this.session.ui(), false);
          } else if (this._knobAccum !== 0) {
            const batch = Math.max(-20, Math.min(20, this._knobAccum));
            this._knobAccum -= batch;
            this._lastKnobSentAt = performance.now();
            if (this.hasFerriteF) {
              const hf = await this.session.hfSet({ stepDelta: batch });
              this._ingestHfState(hf);
            } else {
              await this.session.knob(batch);
            }
            this._lastKnobSentAt = performance.now();
          }
        }
        if (this.connected && !this.hasFerriteF && this._lastKnobSentAt > 0) this._scheduleQuietFallbackRead(this._lastKnobSentAt);
      } catch (err) {
        if (err && err.isTimeout) this._emitSync('warn', 'Respuesta BLE tardía en dial HF.');
      } finally {
        this._flushing = false;
      }
    }

    async _execOp(op) {
      const s = this.session;
      if (!s) return false;
      // ---- Vía directa FerriteF (`HF_SET 0x39` en 1 trama) ----
      if (this.hasFerriteF) {
        const curF = this.lastConfirmed?.freqHz || 7105000;
        const curM = this.lastConfirmed?.mode || 'LSB';
        const rxKind = (f, m) => f >= 18000000 ? 2 : (['USB', 'LSB', 'CW'].includes(m) ? 1 : 0);
        if (op.kind === 'freq') {
          const hf = await s.hfSet({ freqHz: op.freqHz, mode: op.mode || undefined, open: true });
          this._ingestHfState(hf);
          return true;
        }
        if (op.kind === 'mode') {
          const hf = await s.hfSet({ mode: op.mode });
          this._ingestHfState(hf);
          return true;
        }
        if (op.kind === 'step') {
          const idx = FL.HF_STEPS_TABLE[rxKind(curF, curM)].indexOf(op.stepHz);
          if (idx >= 0) {
            const hf = await s.hfSet({ stepIdx: idx });
            this._ingestHfState(hf);
            return true;
          }
        }
        if (op.kind === 'bw') {
          const table = FL.HF_BW_TABLE[rxKind(curF, curM)];
          const idx = table.findIndex((x) => x === String(op.bw) || parseFloat(x) === parseFloat(op.bw));
          if (idx >= 0) {
            const hf = await s.hfSet({ bwIdx: idx });
            this._ingestHfState(hf);
            return true;
          }
        }
      }

      // ---- Vía legacy compatible (Ferrite anterior) ----
      if (op.kind === 'freq') {
        if (!this.lastUi || this.lastUi.screen?.id !== 'Hf') {
          const nav = await this.navigateTo({ target: FL.SCREEN_TARGET.HF, keys: ['MENU', '0', '3', '3'], expectedScreens: ['Hf'], label: 'HF' });
          if (!nav.ok) return false;
        }
        const f10 = Math.round(op.freqHz / 10);
        const whole = Math.floor(f10 / 100000);
        const frac = String(f10 % 100000).padStart(5, '0').replace(/0+$/, '');
        for (const ch of String(whole)) await s.press(ch);
        await s.press('STAR');
        for (const ch of (frac || '0')) await s.press(ch);
        await s.press('MENU');
        if (op.mode) await this._cycleModeTo(op.mode);
      } else if (op.kind === 'mode') {
        await this._cycleModeTo(op.mode);
      } else if (op.kind === 'step') {
        for (let i = 0; i < 4; i++) {
          const ui = await s.ui(); this._ingestUi(ui, false);
          if (!ui.hf) return false;
          const cur = FL.stepLabelToHz(ui.hf.step);
          if (!cur || cur === op.stepHz) return false;
          await s.press(op.stepHz > cur ? 'LEFT' : 'RIGHT');
        }
      } else if (op.kind === 'bw') {
        const wantNum = parseFloat(op.bw);
        if (!Number.isFinite(wantNum)) return false;
        for (let i = 0; i < 4; i++) {
          const ui = await s.ui(); this._ingestUi(ui, false);
          if (!ui.hf) return false;
          const curNum = parseFloat(FL.bwLabelToKey(ui.hf.bw));
          if (!Number.isFinite(curNum) || Math.abs(curNum - wantNum) < 0.05) return false;
          await s.press(wantNum < curNum ? 'STAR' : 'HASH');
        }
      }
      return false;
    }

    async _cycleModeTo(wantMode) {
      const curMode = this.lastConfirmed ? this.lastConfirmed.mode : null;
      const freqNow = this.lastConfirmed ? this.lastConfirmed.freqHz : 7105000;
      const allowed = this.capabilitiesFor(freqNow, curMode || 'AM').modes;
      if (!allowed.includes(wantMode)) return;
      if (curMode) {
        const order = ['AM', 'USB', 'LSB', 'CW', 'FM'].filter((m) => allowed.includes(m));
        const i0 = order.indexOf(curMode), i1 = order.indexOf(wantMode);
        if (i0 >= 0 && i1 >= 0) {
          const clicks = (i1 - i0 + order.length) % order.length;
          for (let k = 0; k < clicks; k++) await this.session.press('SIDE2');
          return;
        }
      }
      for (let i = 0; i < 5; i++) {
        const ui = await this.session.ui(); this._ingestUi(ui, false);
        if (!ui.hf || ui.hf.mode === wantMode) return;
        await this.session.press('SIDE2');
      }
    }

    _handleUnexpectedClose() {
      const was = this.connected || this.awaitingPin;
      this._cleanupSync();
      if (was) {
        this._emitSync('error', 'Conexión BLE interrumpida. Estado local conservado.');
        this._emitConn('disconnected', 'Radio desconectada. El dial y las pantallas conservan el último estado conocido.');
      }
    }

    _cleanupSync() {
      this._navToken++;
      this._navigating = false;
      this.connected = false; this.awaitingPin = false;
      this.transportKind = 'none';
      this.hasFerriteF = false;
      this.bleDarkState = { bleDark: false, screenDark: false, backlightPct: 100 };
      this.bleRate = FL.BT_BAUD_STD;
      this.lastSatState = null;
      this._emitBleDark();
      this._emitBleRate();
      this._knobAccum = 0; this._pendingOp = null;
      clearInterval(this._renewTimer); clearTimeout(this._settleTimer);
      this._renewTimer = null; this._settleTimer = null;
      if (this.session) { this.session.close(); this.session = null; }
      window.dispatchEvent(new Event('flightSync'));
    }

    async disconnect(silent = false) {
      if (this.connected && this.session && this.hasFerriteF && this.bleDarkState.bleDark) {
        try { await this.session.bleDark(false, 1200); } catch { /* el watchdog 15 s del firmware recupera si ya cayó */ }
      }
      const p = this.port; this.port = null;
      if (p) p.onClose = null;
      this._cleanupSync();
      if (p) { try { await p.close(); } catch { /* ignore */ } }
      if (!silent) {
        this._emitSync('warn', 'Desconectado manualmente.');
        this._emitConn('disconnected', 'Desconectado manualmente.');
      }
    }

    _emitConn(state, message) { if (this.onConnection) this.onConnection(state, message); }
    _emitSync(kind, text) { if (this.onSyncStatus) this.onSyncStatus(kind, text); }
  }

  window.FicoTransport = Object.freeze({
    detectBleBackend, isIOSDevice, WebBlePort, CapacitorBlePort, SimFerritePort, FerriteHfAdapter,
  });
})();
