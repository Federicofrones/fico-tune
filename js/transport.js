/* FICO TUNE — Adaptadores BLE de Baja Latencia + Controlador Completo Ferrite / FICO 0.9.8
 * Soporta:
 * - Capacitor CoreBluetooth (iOS) / GATT (Android)
 * - Web Bluetooth (Bluefy en iPhone 15, Chrome/Edge en Android/PC)
 * - SimFerritePort completo (tramas COBS+CRC16 reales para HF, Slots A·B·C, Zonas, Canales, Satélites, APRS, GPS, Reloj, Herramientas, Eventos y Sistema)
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
      this.onData = null; this.onClose = null; this.device = null; this.ch = null;
      this._q = Promise.resolve(); this._lastChunkAt = 0;
    }
    async connect() {
      if (!navigator.bluetooth) {
        throw new Error(isIOSDevice()
          ? 'Safari iOS bloquea Web Bluetooth. Abre esta URL HTTPS en Bluefy (App Store) o usa Capacitor iOS.'
          : 'Web Bluetooth requiere HTTPS o localhost en Chrome/Edge.');
      }
      this.device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [0xFFE0] }],
        optionalServices: [FL.BLE_SERVICE_UUID],
      });
      this.device.addEventListener('gattserverdisconnected', () => { if (this.onClose) this.onClose(); });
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
          if (elapsed < FL.BLE_PACE_MS) await FL.sleep(FL.BLE_PACE_MS - elapsed);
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
          const part = bytes.slice(i, i + FL.BLE_CHUNK);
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

  /** Simulador integral Ferrite / FICO 0.9.8 sobre tramas COBS+CRC16 reales (todas las secciones). */
  class SimFerritePort {
    constructor(opts = {}) {
      this.onData = null; this.onClose = null;
      this.rx = new FL.Deframer();
      this.pin = opts.pin || null;
      this.authed = !this.pin;
      this.screen = opts.startInHf ? 'Hf' : 'Home';
      this.menuSeq = '';
      this.satSel = 0;
      this.satPassOpen = false;
      this.satTrim = 0;

      // HF VFO
      this.freq = opts.freqHz || 7074000;
      this.mode = opts.mode || 'LSB';
      this.stepIdx = 2; this.bwIdx = 0;
      this.entryDigits = ''; this.entryDot = false;
      this.rssi = -85; this.snr = 18;

      // Radio & Slots A·B·C
      this.activeSlot = 0;
      this.batteryPct = 86;
      this.batteryMv = 7940;
      this.gpsState = 2; // Fix
      this.gpsSats = 8;
      this.lat = -343375000; // San José de Mayo, UY (GF15pp)
      this.lon = -567136000;
      this.clockUtc = Math.floor(Date.now() / 1000);
      this.clockSrc = 1;
      this.slots = [
        { onChannel: true, ch: 0, zone: 0, freq10: 14694000, mode: 0, power: 0, open: true, scan: false, aprs: false, bcast: false, muted: false, off: false, rssi: -89, name: 'CX1AA RPT' },
        { onChannel: false, ch: 0xFFFF, zone: 0xFFFF, freq10: 11895000, mode: 2, power: 0, open: false, scan: false, aprs: false, bcast: false, muted: false, off: false, rssi: -32768, name: '' },
        { onChannel: false, ch: 0xFFFF, zone: 0xFFFF, freq10: 14493000, mode: 1, power: 0, open: false, scan: false, aprs: true, bcast: false, muted: false, off: false, rssi: -32768, name: 'APRS UY' },
      ];

      // Datos persistentes simulados (Uruguay / CX0048)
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
        { num: 7, zone: 3, freq10: 710500, name: '40m Fonía UY', mode: 4, narrow: 0, rxT: 0, txT: 0, off: 0, pwr: 0, flags: 4 },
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
      b.push(1, this.activeSlot, 0, this.batteryPct, ...FL.putU16(this.batteryMv), this.gpsState, this.gpsSats, ...FL.putU32(this.lat >>> 0), ...FL.putU32(this.lon >>> 0));
      for (const s of this.slots) {
        const fl = (s.onChannel ? 1 : 0) | (s.scan ? 2 : 0) | (s.open ? 4 : 0) | (s.aprs ? 16 : 0) | (s.bcast ? 32 : 0) | (s.muted ? 64 : 0) | (s.off ? 128 : 0);
        b.push(fl, ...FL.putU16(s.ch), ...FL.putU16(s.zone), ...FL.putU32(s.freq10), s.mode, s.power, ...FL.putU16((s.open ? s.rssi : -32768) & 0xFFFF), ...padBytes(s.name, 16));
      }
      return b;
    }

    async connect() {
      this._qsbTimer = setInterval(() => {
        const t = Date.now() / 1000;
        const base = (this.freq >= 7000000 && this.freq <= 7300000) ? -83 : (this.freq >= 11600000 && this.freq <= 12100000) ? -67 : -92;
        this.rssi = base + Math.sin(t * 1.1) * 7 + Math.cos(t * 2.7) * 3;
        this.snr = Math.max(0, Math.round((this.rssi + 112) * 0.72));
        this.slots[0].rssi = Math.round(-88 + Math.sin(t * 1.4) * 8);
        if (this.authed && (this.subMask & FL.SUB.UI)) this._pushLiveViewFull();
        if (this.authed && (this.subMask & FL.SUB.STATE)) {
          this.evSeq = (this.evSeq + 1) & 0xFF;
          this._sendWire(FL.buildFrame(FL.MSG.EVENT, this.evSeq, [FL.SUB.EV_STATE, 0x0F, ...this._stateBytes()], true));
        }
      }, 650);
      return 'RT-950 PRO (Sim)';
    }

    async write(bytes) {
      for (let i = 0; i < bytes.length; i += FL.BLE_CHUNK) {
        for (const f of this.rx.push(bytes.slice(i, i + FL.BLE_CHUNK))) this._handle(f);
        await FL.sleep(2);
      }
    }
    _sendWire(wire) {
      const run = async () => {
        await FL.sleep(4);
        for (let i = 0; i < wire.length; i += FL.BLE_CHUNK) {
          if (this.onData) this.onData(wire.slice(i, i + FL.BLE_CHUNK));
          await FL.sleep(2);
        }
      };
      this._txQ = this._txQ.then(run, run);
    }
    _reply(f, status, rest = []) { this._sendWire(FL.buildFrame(f.ty | FL.ANSWER, f.seq, [status, ...rest], true)); }

    _uiLines() {
      const bar = `bar lock=0 scan=0 watch=1 inbox=1 alert=0 gps=fix bt_on=1 bt=1 battery=${this.batteryPct} low=0 cutoff=0 dry=0 lpm=0 vox=0 clock=14:30 utc=1 call="CX0048"`;
      if (this.screen === 'Hf') {
        const f5 = (Math.floor(this.freq / 10) / 100000).toFixed(5);
        return [
          'screen Hf "HF mode" title="HF"',
          'state dark=0 locked=0 active=A keyed=- remote=0 mode=hf fm=0',
          bar,
          `hf freq=${f5} band="${this._bandName()}" rx="${this.freq >= 18000000 ? 'CHIP 1' : 'SI4732'}" mode="${this.mode}" step="${this._stepNames()[this.stepIdx % 4]}" bw="${this._bwNames()[this.bwIdx % this._bwNames().length]}" bfo="BFO 0" signal="${this._signalText()}" entry="${this.entryDigits}" tx=0 seek=0`,
          'hints "Knob" "Tune" "<>" "Step"',
        ];
      }
      if (this.screen === 'SatList') {
        const passes = [
          ['ISS (ZARYA)', '15:12 68° 10m'],
          ['SO-50', '16:04 42° 8m'],
          ['AO-91', '17:28 29° 7m'],
        ];
        return [
          'screen SatList "Satellites" title="SAT"',
          'state dark=0 locked=0 active=A keyed=- remote=0 mode=sat fm=0',
          bar,
          'sat state="ready" done=3 all=3 passes=3 alarm=5 picker=0',
          ...passes.map((p, i) => `row ${i + 1} "${p[0]}" "${p[1]}"${i === this.satSel ? ' sel' : ''}`),
          'hints "OK" "Abrir pase" "BACK" "Salir"',
        ];
      }
      if (this.screen === 'SatPass') {
        const s = this.sats[this.satSel % this.sats.length];
        const tp = s.tps[0];
        const dn = ((tp.down + this.satTrim) / 100000).toFixed(5);
        const up = (tp.up / 100000).toFixed(5);
        return [
          'screen SatPass "Satellite pass" title="SAT"',
          'state dark=0 locked=0 active=A keyed=- remote=0 mode=sat fm=0',
          bar,
          'sat state="ready" done=3 all=3 passes=3 alarm=5 picker=0',
          `pass "${s.name}" down=${dn} up=${up} tone=${(tp.tone / 10).toFixed(1)} hd=0 trim=${this.satTrim * 10} tp=1 power=0 uhf_only=1 up_now=1 max=68`,
          'hints "Knob" "Trim Doppler" "BACK" "Lista"',
        ];
      }
      if (this.screen === 'Scope') {
        return [
          'screen Scope "Band scope" title="SCOPE"',
          'state dark=0 locked=0 active=A keyed=- remote=0 mode=scope fm=0',
          bar,
          'scope centre=146.52000 step=25000 bars=32 swept=32 blank=0 sweeps=14 marker=146.94000 listen=1',
          'hints "<>" "Marcador" "OK" "Escuchar"',
        ];
      }
      if (this.screen === 'Counter') {
        return [
          'screen Counter "Frequency counter" title="COUNT"',
          'state dark=0 locked=0 active=A keyed=- remote=0 mode=counter fm=0',
          bar,
          'counter freq=146.94012 s="S7" meter=13 live=1 hold=0',
          'hints "OK" "Retener" "BACK" "Salir"',
        ];
      }
      if (this.screen === 'ToneSearch') {
        return [
          'screen ToneSearch "Tone search" title="TONE"',
          'state dark=0 locked=0 active=A keyed=- remote=0 mode=tone fm=0',
          bar,
          'tsearch slot=A found="88.5 Hz" open=1 s="S8" ask=0 hits="88.5,100.0"',
          'hints "OK" "Aplicar" "BACK" "Salir"',
        ];
      }
      if (this.screen === 'Sstv') {
        return [
          'screen Sstv "SSTV" title="SSTV"',
          'state dark=0 locked=0 active=A keyed=- remote=0 mode=off fm=0',
          bar,
          'sstv view=1 slot="rx" mode="Robot 36" lines=240 complete=1 page="main"',
          'hints "<>" "Imagen" "BACK" "Salir"',
        ];
      }
      return [
        'screen Home "Home" title=""',
        `state dark=0 locked=0 active=${'ABC'[this.activeSlot]} keyed=- remote=0 mode=off fm=0`,
        bar,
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
      if (!this.authed || !(this.subMask & FL.SUB.UI)) return;
      clearTimeout(this._urgentTimer);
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
      const C = FL.KEY_CODES;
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
      if (['Scope', 'Counter', 'ToneSearch', 'Sstv'].includes(this.screen)) {
        if (k === C.BACK) this.screen = 'Home';
        return;
      }
      if (this.screen !== 'Hf') {
        if (k === C.BACK) { this.menuSeq = ''; this.screen = 'Home'; return; }
        if (k === C.MENU) { this.menuSeq = 'M'; return; }
        const d = Object.entries(C).find(([name, code]) => code === k && /^[0-9]$/.test(name));
        if (d && this.menuSeq.startsWith('M')) {
          this.menuSeq += d[0];
          if (this.menuSeq === 'M033') { this.menuSeq = ''; this.screen = 'Hf'; }
          else if (this.menuSeq === 'M036') { this.menuSeq = ''; this.screen = 'SatList'; }
          else if (this.menuSeq === 'M0316') { this.menuSeq = ''; this.screen = 'Scope'; }
          else if (this.menuSeq === 'M032') { this.menuSeq = ''; this.screen = 'Counter'; }
          else if (this.menuSeq === 'M035') { this.menuSeq = ''; this.screen = 'ToneSearch'; }
          else if (this.menuSeq === 'M037') { this.menuSeq = ''; this.screen = 'Sstv'; }
        }
        return;
      }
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
      if (k === C.BACK) { this.screen = 'Home'; return; }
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
      const p = f.payload;
      if (f.ty === FL.MSG.HELLO) {
        this.subMask = 0;
        const ver = FL.ascii('FICO 0.9.8');
        return this._reply(f, 0, [FL.PROTOCOL, 240, this.authed ? 1 : 0, ver.length, ...ver, 1, 0, 3, 3, 1, 0, 0, 0]);
      }
      if (f.ty === FL.MSG.AUTH) {
        if (this.authed || String.fromCharCode(...p) === this.pin) { this.authed = true; return this._reply(f, 0); }
        return this._reply(f, 4);
      }
      if (!this.authed) return this._reply(f, 5);

      switch (f.ty) {
        case FL.MSG.INFO: {
          const ver = FL.ascii('FICO 0.9.8'), call = FL.ascii('CX0048');
          return this._reply(f, 0, [ver.length, ...ver, ...FL.putU16(this.channels.length), ...FL.putU16(this.zones.length), this.presets.length, 165, 1, 2, call.length, ...call, 1, ...new Array(12).fill(0), 3, 3]);
        }
        case FL.MSG.STATE: return this._reply(f, 0, this._stateBytes());
        case FL.MSG.SLOT: {
          const s = this.slots[p[0] % 3];
          const mask = p[1] || 0;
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
            const chNum = FL.u16le(p, 2);
            const ch = this.channels.find((c) => c.num === chNum);
            if (!ch) return this._reply(f, 9, FL.ascii('canal vacío'));
            if (ch.freq10 < 1800000) return this._reply(f, 9, FL.ascii('canal HF: abrir en modo HF'));
            s.onChannel = true; s.ch = ch.num; s.zone = ch.zone; s.freq10 = ch.freq10; s.mode = ch.mode; s.name = ch.name;
          } else if (op === FL.TUNE_OP.STEP) {
            const d = (p[2] << 24) >> 24;
            s.freq10 = Math.max(6400000, s.freq10 + d * 1250);
          } else if (op === FL.TUNE_OP.GROUP) {
            const d = (p[2] << 24) >> 24;
            s.freq10 = Math.max(6400000, s.freq10 + d * 100000);
          } else if (op === FL.TUNE_OP.ZONE) {
            const z = FL.u16le(p, 2);
            const ch = this.channels.find((c) => c.zone === z && c.freq10 >= 1800000);
            if (ch) { s.onChannel = true; s.ch = ch.num; s.zone = z; s.freq10 = ch.freq10; s.mode = ch.mode; s.name = ch.name; }
          } else if (op === FL.TUNE_OP.SCAN) {
            s.scan = p[2] === 1;
          } else if (op === FL.TUNE_OP.QUIET) {
            s.muted = p[2] === 1; s.off = p[2] === 2;
          }
          return this._reply(f, 0, [idx, this.activeSlot === idx ? 1 : 0, ...FL.putU16(s.ch), ...FL.putU32(s.freq10), s.mode, s.power, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        }
        case FL.MSG.READ_MANY: return this._reply(f, 0, this._readManyReply(p[0], FL.u16le(p, 1), FL.u16le(p, 3)));
        case FL.MSG.HEARD: {
          const from = p[0] || 0;
          const out = [this.heardList.length];
          for (let i = from; i < this.heardList.length; i++) {
            const st = this.heardList[i];
            const call = FL.ascii(st.call), via = FL.ascii(st.via), cmt = FL.ascii(st.comment);
            const item = [1, call.length, ...call, st.sym.charCodeAt(0), ...FL.putU32(st.agoS), ...FL.putU16(st.times), ...FL.putU32(st.lat >>> 0), ...FL.putU32(st.lon >>> 0), via.length, ...via, cmt.length, ...cmt];
            if (out.length + item.length > 235) break;
            out.push(...item);
          }
          return this._reply(f, 0, out);
        }
        case FL.MSG.MSGS: {
          const from = p.length >= 2 ? FL.u16le(p, 0) : 0;
          const out = [...FL.putU16(this.msgList.length)];
          for (let i = from; i < this.msgList.length; i++) {
            const m = this.msgList[i], pr = FL.ascii(m.peer), tx = FL.ascii(m.text);
            const item = [m.inbound ? 1 : 0, m.state, m.tries, ...FL.putU32(m.agoS), pr.length, ...pr, tx.length, ...tx];
            if (out.length + item.length > 235) break;
            out.push(...item);
          }
          return this._reply(f, 0, out);
        }
        case FL.MSG.MSG_SEND: {
          const n = p[0], to = String.fromCharCode(...p.slice(1, 1 + n));
          const m = p[1 + n], txt = String.fromCharCode(...p.slice(2 + n, 2 + n + m));
          this.msgList.unshift({ inbound: false, state: 2, tries: 1, agoS: 0, peer: to, text: txt });
          return this._reply(f, 0, [1]);
        }
        case FL.MSG.MSG_STOP: {
          const n = p[0], to = String.fromCharCode(...p.slice(1, 1 + n));
          const found = this.msgList.find((x) => !x.inbound && x.peer === to && (x.state === 2 || x.state === 4));
          if (!found) return this._reply(f, 9, FL.ascii('not being sent'));
          found.state = 7;
          return this._reply(f, 0);
        }
        case FL.MSG.BEACON:
          this.logEntries.unshift({ seq: (this.logEntries[0]?.seq || 100) + 1, agoS: 0, src: 0, slot: 2, flags: 2, freq10: 14493000, id: 0, lat: this.lat, lon: this.lon, name: 'CX0048', text: 'Baliza APRS enviada' });
          return this._reply(f, 0);
        case FL.MSG.LOG_READ: {
          const before = FL.u32le(p, 0);
          const list = this.logEntries.filter((e) => e.seq < before);
          const top = (this.logEntries[0]?.seq || 0) + 1;
          const out = [...FL.putU32(top), ...FL.putU16(this.logEntries.length), 0];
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
        case FL.MSG.UI: {
          const what = p[0] || 0;
          const str = what === 4 ? this._radioInfoLines() : (this._uiLines().join('\n') + '\n');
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
          this._handleKey(p[0], p[1]);
          this._scheduleUrgentLiveView();
          return this._reply(f, 0);
        case FL.MSG.SUBSCRIBE:
          this.subMask = p[0];
          this._reply(f, 0, [p[0], 1]);
          if ((p[0] & FL.SUB.UI) && !(p[2] & FL.SUB.RENEW)) setTimeout(() => this._pushLiveViewFull(), 30);
          if ((p[0] & FL.SUB.STATE) && !(p[2] & FL.SUB.RENEW)) {
            setTimeout(() => {
              this.evSeq = (this.evSeq + 1) & 0xFF;
              this._sendWire(FL.buildFrame(FL.MSG.EVENT, this.evSeq, [FL.SUB.EV_STATE, 0x0F, ...this._stateBytes()], true));
            }, 40);
          }
          return;
        default: return this._reply(f, 2);
      }
    }

    async close() {
      clearInterval(this._qsbTimer); clearTimeout(this._urgentTimer);
      this._qsbTimer = null;
      if (this.onClose) this.onClose();
    }
  }

  /** Controlador integral de la radio RT-950 Pro / Ferrite 0.9.8 (HF + Slots + Zonas + Satélites + APRS + GPS + Herramientas + Log + Sistema). */
  class FerriteHfAdapter {
    constructor() {
      this.port = null; this.session = null;
      this.connected = false; this.awaitingPin = false;
      this.deviceName = ''; this.radioInfo = null;
      this.txUnlocked = false; // Candado RX-ONLY activo por defecto

      this.onState = null;       // HF state
      this.onRadioState = null;  // STATE (radio + slots A/B/C)
      this.onUiScreen = null;    // LiveView UI parsed (satélites, herramientas, etc.)
      this.onAprsPush = null;
      this.onLogPush = null;
      this.onConnection = null;

      this._subMask = FL.SUB.UI | FL.SUB.STATE;
      this._renewTimer = null; this._settleTimer = null;
      this._knobAccum = 0; this._flushing = false; this._pendingOp = null;
      this._lastKnobSentAt = 0; this._lastLiveAt = 0;
      this.lastConfirmed = null;
      this.lastRadioState = null;
      this.lastUi = null;
    }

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
              ? 'En iPhone 15 Safari no expone Web Bluetooth. Abre esta URL HTTPS en Bluefy (App Store).'
              : 'Navegador sin Web Bluetooth. Usa Chrome/Edge en HTTPS o localhost.');
          }
        }
        this.deviceName = await this.port.connect();
        this.port.onClose = () => this._handleUnexpectedClose();
        this.session = new FL.LinkSession(this.port);
        this.session.onLiveUi = (ui) => { this._lastLiveAt = performance.now(); this._ingestUi(ui); };
        this.session.onLiveState = (st) => { this.lastRadioState = st; if (this.onRadioState) this.onRadioState(st); };
        this.session.onHeardEvent = (st) => { if (this.onAprsPush) this.onAprsPush('heard', st); };
        this.session.onMsgEvent = (m) => { if (this.onAprsPush) this.onAprsPush('msg', m); };
        this.session.onLogEvent = (e) => { if (this.onLogPush) this.onLogPush(e); };
        this.session.onNeedResubscribe = () => {
          if (this.connected && this.session) this.session.subscribe(this._subMask, 5, false).catch(() => {});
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
      try {
        const st = await this.session.state();
        if (st) { this.lastRadioState = st; if (this.onRadioState) this.onRadioState(st); }
      } catch { /* fallback si firmware antiguo */ }
      let ui = await this.session.ui();
      // Si estamos en la vista inicial HF, abrimos modo HF limpiamente si aún no estaba abierto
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
      await this.session.subscribe(this._subMask, 5, false);
      this._renewTimer = setInterval(() => {
        if (this.connected && this.session) this.session.subscribe(this._subMask, 5, true).catch(() => {});
      }, 6500);
      const call = this.radioInfo.callsign ? ` · ${this.radioInfo.callsign}` : '';
      this._emitConn('connected', `Conectado a ${this.deviceName} (${this.radioInfo.version}${call})`);
    }

    async setSubscriptionMask(mask) {
      this._subMask = mask;
      if (this.connected && this.session) {
        await this.session.subscribe(mask, 5, false).catch(() => {});
      }
    }

    _ingestUi(ui) {
      if (!ui) return;
      this.lastUi = ui;
      if (this.onUiScreen) this.onUiScreen(ui);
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

    // ---- Navegación de pantallas Ferrite (Home, HF, Satélites, Scope, Counter, ToneSearch, SSTV, RxLog, Favs) ----
    async goHome() {
      if (!this.connected || !this.session) return null;
      let ui = await this.session.ui();
      for (let k = 0; k < 5 && (!ui.screen || ui.screen.id !== 'Home'); k++) {
        await this.session.press('BACK');
        ui = await this.session.ui();
      }
      this._ingestUi(ui);
      return ui;
    }

    async openMenuPath(keys) {
      if (!this.connected || !this.session) return null;
      await this.goHome();
      for (const k of keys) await this.session.press(k);
      const ui = await this.session.ui();
      this._ingestUi(ui);
      return ui;
    }

    async sendKey(keyName, how = 'short') {
      if (!this.connected || !this.session) return null;
      await this.session.press(keyName, how);
      const ui = await this.session.ui();
      this._ingestUi(ui);
      return ui;
    }

    async sendKnob(steps) {
      if (!this.connected || !this.session) return null;
      await this.session.knob(steps);
      const ui = await this.session.ui();
      this._ingestUi(ui);
      return ui;
    }

    // ---- Slots A·B·C (STATE, SLOT, TUNE) ----
    async refreshState() {
      if (!this.connected || !this.session) return null;
      const st = await this.session.state();
      if (st) { this.lastRadioState = st; if (this.onRadioState) this.onRadioState(st); }
      return st;
    }

    async setSlot(slotIdx, opts) {
      if (!this.connected || !this.session) return null;
      await this.session.slotSet(slotIdx, opts);
      return this.refreshState();
    }

    async tuneSlot(slotIdx, op, arg) {
      if (!this.connected || !this.session) return null;
      await this.session.tune(slotIdx, op, arg);
      return this.refreshState();
    }

    // ---- Zonas, Canales, Presets, Satélites, Waypoints ----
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
    async sendAprsMsg(toCall, text) {
      return this.session.sendAprsMessage(toCall, text, this.txUnlocked);
    }
    async stopAprsMsg(toCall, text) {
      return this.session.stopAprsMessage(toCall, text);
    }
    async sendAprsBeacon() {
      return this.session.sendBeacon(this.txUnlocked);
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

    // ---- Cola de baja latencia HF (idéntica a v1.2, 0 bloqueo UI(0) al girar dial) ----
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
        if (!this.connected || !this.session || this._flushing || this._knobAccum !== 0) return;
        if (this._lastLiveAt < sentAt) {
          try { this._ingestUi(await this.session.ui()); } catch { /* ignore */ }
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
            await this._execOp(op);
            if (this.connected && this.session) this._ingestUi(await this.session.ui());
          } else if (this._knobAccum !== 0) {
            const batch = Math.max(-20, Math.min(20, this._knobAccum));
            this._knobAccum -= batch;
            this._lastKnobSentAt = performance.now();
            await this.session.knob(batch);
            this._lastKnobSentAt = performance.now();
          }
        }
        if (this.connected && this._lastKnobSentAt > 0) this._scheduleQuietFallbackRead(this._lastKnobSentAt);
      } catch { /* gestionado en sesión */ } finally {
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
        if (!this.lastUi || !this.lastUi.screen || this.lastUi.screen.id !== 'Hf') {
          await this.openMenuPath(['MENU', '0', '3', '3']);
        }
        for (const ch of String(whole)) await s.press(ch);
        await s.press('STAR');
        for (const ch of (frac || '0')) await s.press(ch);
        await s.press('MENU');
        if (op.mode) await this._cycleModeTo(op.mode);
      } else if (op.kind === 'mode') {
        await this._cycleModeTo(op.mode);
      } else if (op.kind === 'step') {
        for (let i = 0; i < 4; i++) {
          const ui = await s.ui(); this._ingestUi(ui);
          if (!ui.hf) return;
          const cur = FL.stepLabelToHz(ui.hf.step);
          if (!cur || cur === op.stepHz) return;
          await s.press(op.stepHz > cur ? 'LEFT' : 'RIGHT');
        }
      } else if (op.kind === 'bw') {
        const wantNum = parseFloat(op.bw);
        if (!Number.isFinite(wantNum)) return;
        for (let i = 0; i < 4; i++) {
          const ui = await s.ui(); this._ingestUi(ui);
          if (!ui.hf) return;
          const curNum = parseFloat(FL.bwLabelToKey(ui.hf.bw));
          if (!Number.isFinite(curNum) || Math.abs(curNum - wantNum) < 0.05) return;
          await s.press(wantNum < curNum ? 'STAR' : 'HASH');
        }
      }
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
        const ui = await this.session.ui(); this._ingestUi(ui);
        if (!ui.hf || ui.hf.mode === wantMode) return;
        await this.session.press('SIDE2');
      }
    }

    _handleUnexpectedClose() {
      const was = this.connected || this.awaitingPin;
      this._cleanupSync();
      if (was) this._emitConn('disconnected', 'Radio desconectada. El estado del dial se conserva sin cambios.');
    }
    _cleanupSync() {
      this.connected = false; this.awaitingPin = false;
      this._knobAccum = 0; this._pendingOp = null;
      clearInterval(this._renewTimer); clearTimeout(this._settleTimer);
      this._renewTimer = null; this._settleTimer = null;
      if (this.session) { this.session.close(); this.session = null; }
    }
    async disconnect(silent = false) {
      const p = this.port; this.port = null;
      if (p) p.onClose = null;
      this._cleanupSync();
      if (p) { try { await p.close(); } catch { /* ignore */ } }
      if (!silent) this._emitConn('disconnected', 'Desconectado manualmente.');
    }
    _emitConn(state, message) { if (this.onConnection) this.onConnection(state, message); }
  }

  window.FicoTransport = Object.freeze({
    detectBleBackend, isIOSDevice, WebBlePort, CapacitorBlePort, SimFerritePort, FerriteHfAdapter,
  });
})();
