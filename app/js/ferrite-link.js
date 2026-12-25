/* FICO TUNE — Ferrite Link Protocol v1 (RX-ONLY Hardened)
 * Referencia verificada contra ferrite-core/src/link.rs, liveview.rs y ferrite-app/src/screens/hf.rs (FICO 0.9.8).
 * Regla de seguridad vinculante: Allowlist estricta de solo recepción (RX ONLY).
 * Bloqueados por construcción: PTT (0x80), BEACON (0x36), MSG_SEND (0x54), WRITE/WRITE_MANY/DELETE,
 * DATA_WRITE, REBOOT, STOCK_RESTORE, CMD y guardado de canales por pulsación larga.
 */
(() => {
  'use strict';

  const PROTOCOL = 1;
  const MAX_PAYLOAD = 240;
  const ANSWER = 0x80;

  // Únicos tipos de trama permitidos hacia la radio (RX-only allowlist)
  const MSG = Object.freeze({
    HELLO: 0x01,
    INFO: 0x02,
    AUTH: 0x04,
    KEY: 0x30,
    MORE: 0x32,
    UI: 0x33,
    STATE: 0x34,
    SUBSCRIBE: 0x50,
    EVENT: 0x51, // solo entrante (radio -> app)
  });

  const ALLOWED_OUT_TYPES = new Set([
    MSG.HELLO, MSG.INFO, MSG.AUTH, MSG.KEY, MSG.MORE, MSG.UI, MSG.STATE, MSG.SUBSCRIBE,
  ]);

  const STATUS_NAMES = [
    'ok', 'bad frame', 'unknown type', 'bad argument', 'refused',
    'not authorised', 'pending', 'busy', 'not found', 'invalid', 'cancelled',
  ];

  // Códigos de teclado stock permitidos en Ferrite (0..21). PTT (0x80 y >=24) prohibidos.
  const KEY_CODES = Object.freeze({
    SIDE1: 0, PF1: 0,
    SIDE2: 1, PF2: 1,
    VM: 2, 'V/M': 2,
    SLOT: 3, ABC: 3,
    LEFT: 4,
    RIGHT: 5,
    MENU: 6, OK: 6,
    UP: 7,
    DOWN: 8,
    BACK: 9, EXIT: 9,
    '1': 10, '2': 11, '3': 12,
    STAR: 13, '*': 13,
    '4': 14, '5': 15, '6': 16,
    '0': 17,
    '7': 18, '8': 19, '9': 20,
    HASH: 21, '#': 21,
  });

  const KEY_ACT = Object.freeze({ UP: 0, DOWN: 1, SHORT: 2, LONG: 3 });
  const KNOB = 0x81;
  const PTT_FORBIDDEN = 0x80;

  const SUB = Object.freeze({
    HEARD: 1, MSGS: 2, UI: 4, LOG: 8, STATE: 16, LISTS: 32,
    RENEW: 1, TEXTS: 2,
    EV_UI: 4, EV_STATE: 6,
  });

  const BUILDS = { 0: 'receive', 1: 'tx', 2: 'tx-dry', 3: 'tx+dry' };

  const BLE_SERVICE_UUID = '0000ffe0-0000-1000-8000-00805f9b34fb';
  const BLE_CHAR_UUID = '0000ffe1-0000-1000-8000-00805f9b34fb';
  const BLE_CHUNK = 20;     // ATT payload por defecto (MTU 23)
  const BLE_PACE_MS = 25;   // ~800 B/s (< 960 B/s del UART BT513 a 9600 baudios, LINK-25)
  const QUIET_MS = 5000;    // prefijo 0x00 antes de 10 s de silencio (TERM-2)

  const enc = new TextEncoder();
  const dec = new TextDecoder('utf-8');
  const ascii = (s) => Array.from(enc.encode(String(s)));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  class RxOnlyFirewallError extends Error {
    constructor(detail) {
      super(`Bloqueado por firewall RX-ONLY: ${detail}`);
      this.name = 'RxOnlyFirewallError';
    }
  }

  class RadioError extends Error {
    constructor(status, rest = []) {
      const label = STATUS_NAMES[status] || `status ${status}`;
      const reason = status === 9 && rest.length ? `: ${dec.decode(Uint8Array.from(rest))}` : '';
      super(`${label}${reason}`);
      this.name = 'RadioError';
      this.status = status;
      this.rest = rest;
    }
  }

  /** Valida que ninguna trama saliente pueda transmitir ni modificar flash/calibración. */
  function assertRxOnlySafe(ty, payload) {
    if (!ALLOWED_OUT_TYPES.has(ty)) {
      throw new RxOnlyFirewallError(`mensaje 0x${(ty & 0xFF).toString(16).padStart(2, '0')} no permitido`);
    }
    if (ty === MSG.KEY) {
      if (!payload || payload.length !== 2) {
        throw new RxOnlyFirewallError('trama KEY de longitud inválida (posible PTT remoto)');
      }
      const [k, act] = payload;
      if (k === PTT_FORBIDDEN || (k > 21 && k !== KNOB)) {
        throw new RxOnlyFirewallError(`código KEY 0x${k.toString(16)} prohibido (PTT/TX bloqueado)`);
      }
      if (k === KNOB) {
        const signed = (act << 24) >> 24;
        if (signed === 0 || Math.abs(signed) > 20) {
          throw new RxOnlyFirewallError(`paso KNOB fuera de rango (${signed})`);
        }
      } else {
        if (act !== KEY_ACT.SHORT && act !== KEY_ACT.LONG) {
          throw new RxOnlyFirewallError('retención continua de tecla no permitida');
        }
        // Evitar pulsación larga en 9 (guardar canal en flash) o 1/3 (seek automático no solicitado)
        if (act === KEY_ACT.LONG && (k === KEY_CODES['9'] || k === KEY_CODES['1'] || k === KEY_CODES['3'])) {
          throw new RxOnlyFirewallError('pulsación larga de escritura/barrido bloqueada');
        }
      }
    }
  }

  /** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF). */
  function crc16(bytes) {
    let crc = 0xFFFF;
    for (let j = 0; j < bytes.length; j++) {
      crc ^= (bytes[j] & 0xFF) << 8;
      for (let i = 0; i < 8; i++) {
        crc = (crc & 0x8000) ? (((crc << 1) ^ 0x1021) & 0xFFFF) : ((crc << 1) & 0xFFFF);
      }
    }
    return crc;
  }

  function cobsEncode(src) {
    const out = [0];
    let codeAt = 0;
    let code = 1;
    for (let i = 0; i < src.length; i++) {
      const b = src[i] & 0xFF;
      if (b === 0) {
        out[codeAt] = code;
        codeAt = out.length;
        code = 1;
        out.push(0);
      } else {
        out.push(b);
        code++;
        if (code === 0xFF) {
          out[codeAt] = code;
          codeAt = out.length;
          code = 1;
          out.push(0);
        }
      }
    }
    out[codeAt] = code;
    return out;
  }

  function cobsDecode(src) {
    const out = [];
    let i = 0;
    while (i < src.length) {
      const code = src[i];
      if (code === 0 || i + code > src.length) throw new Error('bad COBS');
      for (let k = i + 1; k < i + code; k++) out.push(src[k]);
      i += code;
      if (code < 0xFF && i < src.length) out.push(0);
    }
    return out;
  }

  /** Construye trama COBS + CRC16 LE + delimitador 0x00. `skipFirewall` solo para simulador interno (ANSWER/EVENT). */
  function buildFrame(ty, seq, payload = [], skipFirewall = false) {
    if (!skipFirewall) assertRxOnlySafe(ty, payload);
    if (payload.length > MAX_PAYLOAD) throw new Error('payload > 240');
    const body = [ty & 0xFF, seq & 0xFF, ...payload];
    const c = crc16(body);
    return Uint8Array.from([...cobsEncode([...body, c & 0xFF, (c >> 8) & 0xFF]), 0]);
  }

  function parseFrame(raw) {
    let f;
    try { f = cobsDecode(raw); } catch { return null; }
    if (f.length < 4 || f.length > MAX_PAYLOAD + 4) return null;
    const crc = f[f.length - 2] | (f[f.length - 1] << 8);
    if (crc16(f.slice(0, -2)) !== crc) return null;
    return { ty: f[0], seq: f[1], payload: f.slice(2, -2) };
  }

  class Deframer {
    constructor() { this.buf = []; this.junk = 0; }
    push(bytes) {
      const out = [];
      for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i];
        if (b === 0) {
          if (this.buf.length) {
            const f = parseFrame(this.buf);
            if (f) out.push(f); else this.junk++;
          }
          this.buf = [];
        } else if (this.buf.length < 512) {
          this.buf.push(b);
        } else {
          this.buf = [];
          this.junk++;
        }
      }
      return out;
    }
  }

  // ---- Live View (crates/ferrite-core/src/liveview.rs, DICT_VERSION = 1) ----
  const LV_DICT = [
    'row ', '" "', ' sel', ' dot', ' grey', 'card ', ' active=', ' head="',
    '" state="', ' freq=', ' name="', '" mode="', '" tone="', '" shift="',
    '" power="', '" s="S', '" meter=', ' rx=', ' scan=', ' kind=slot',
    'hints "', 'screen ', '" title="', 'bar lock=', ' watch=', ' inbox=',
    ' battery=', ' clock=', 'state dark=', ' keyed=', 'qmenu "',
  ].map((s) => ascii(s));

  const FNV0 = 0x811C9DC5;
  function fnv1a(h, bytes) {
    let x = h >>> 0;
    for (let i = 0; i < bytes.length; i++) {
      x = Math.imul((x ^ (bytes[i] & 0xFF)) >>> 0, 0x01000193) >>> 0;
    }
    return x >>> 0;
  }

  function lvDecodeBytes(coded) {
    const out = [];
    for (let i = 0; i < coded.length; i++) {
      const c = coded[i];
      if (c >= 1 && c <= 31) out.push(...LV_DICT[c - 1]);
      else out.push(c);
    }
    return out;
  }

  function lvTokens(lineBytes) {
    const toks = [];
    let i = 0, start = 0, quoted = false, esc = false;
    while (i < lineBytes.length) {
      const c = lineBytes[i];
      if (esc) esc = false;
      else if (quoted && c === 0x5C) esc = true;
      else if (c === 0x22) quoted = !quoted;
      else if (c === 0x20 && !quoted) {
        toks.push(lineBytes.slice(start, i));
        start = i + 1;
      }
      i++;
    }
    toks.push(lineBytes.slice(start));
    return toks;
  }

  function lvKeyLen(tok) {
    for (let i = 0; i < tok.length; i++) {
      if (tok[i] === 0x22) return 0;
      if (tok[i] === 0x3D) return i > 0 ? i + 1 : 0;
    }
    return 0;
  }

  class LiveViewDecoder {
    constructor() { this.reset(); }
    reset() { this.lines = []; this.lastSeq = null; }
    check() {
      let h = FNV0;
      for (const ln of this.lines) h = fnv1a(fnv1a(h, ln), [0x0A]);
      return h & 0xFFFF;
    }
    /** Aplica payload de EVENT UI (después del byte kind=4). Devuelve texto completo si está completo, false si requiere resync, null si MORE. */
    apply(ev) {
      if (ev.length < 5) return false;
      const [seq, flags, c0, c1, n] = ev;
      if (flags & 1) {
        this.lines = [];
      } else if (this.lastSeq === null || ((this.lastSeq + 1) & 0xFF) !== seq) {
        return false;
      }
      while (this.lines.length < n) this.lines.push([]);
      if (this.lines.length > n) this.lines.length = n;
      let i = 5;
      while (i < ev.length) {
        const op = ev[i] >> 6;
        const ln = ev[i] & 0x3F;
        if (ln >= n) return false;
        if (op === 0) {
          if (i + 1 >= ev.length) return false;
          const len = ev[i + 1];
          if (i + 2 + len > ev.length) return false;
          this.lines[ln] = lvDecodeBytes(ev.slice(i + 2, i + 2 + len));
          i += 2 + len;
        } else if (op === 1 || op === 2) {
          const oldToks = this.lines[ln].length ? lvTokens(this.lines[ln]) : [];
          let count, entries;
          if (op === 2) {
            if (i + 1 >= ev.length) return false;
            count = oldToks.length;
            entries = ev[i + 1];
            i += 2;
          } else {
            if (i + 2 >= ev.length) return false;
            count = ev[i + 1];
            entries = ev[i + 2];
            i += 3;
          }
          const toks = [];
          for (let k = 0; k < count; k++) toks.push(k < oldToks.length ? oldToks[k].slice() : []);
          for (let e = 0; e < entries; e++) {
            if (i + 1 >= ev.length) return false;
            const idx = ev[i];
            const len = ev[i + 1];
            if (i + 2 + len > ev.length) return false;
            const k = idx & 0x7F;
            if (k >= count) return false;
            const val = lvDecodeBytes(ev.slice(i + 2, i + 2 + len));
            i += 2 + len;
            if (idx & 0x80) {
              const kl = lvKeyLen(toks[k]);
              toks[k] = [...toks[k].slice(0, kl), ...val];
            } else {
              toks[k] = val;
            }
          }
          const joined = [];
          for (let k = 0; k < toks.length; k++) {
            if (k > 0) joined.push(0x20);
            joined.push(...toks[k]);
          }
          this.lines[ln] = joined;
        } else {
          return false;
        }
      }
      this.lastSeq = seq;
      if (flags & 2) return null; // MORE: faltan fragmentos antes de validar checksum
      const want = c0 | (c1 << 8);
      if (this.check() !== want) return false;
      return this.lines.map((b) => dec.decode(Uint8Array.from(b))).join('\n');
    }
  }

  // ---- UI Readback & HF Parser (crates/ferrite-app/src/uistate.rs) ----
  function parseUiLine(line) {
    const pos = [];
    const kv = {};
    let i = 0;
    const n = line.length;
    const quoted = (at) => {
      let out = '';
      let k = at + 1;
      while (k < n && line[k] !== '"') {
        if (line[k] === '\\' && k + 1 < n) k++;
        out += line[k++];
      }
      return [out, k + 1];
    };
    while (i < n) {
      if (line[i] === ' ') { i++; continue; }
      if (line[i] === '"') { const [v, j] = quoted(i); pos.push(v); i = j; continue; }
      let j = i;
      while (j < n && !' ="'.includes(line[j])) j++;
      const word = line.slice(i, j);
      if (j < n && line[j] === '=') {
        let v;
        let rawStr = false;
        if (j + 1 < n && line[j + 1] === '"') {
          [v, i] = quoted(j + 1);
          rawStr = true;
        } else {
          let k = j + 1;
          while (k < n && line[k] !== ' ') k++;
          v = line.slice(j + 1, k);
          i = k;
        }
        kv[word] = (!rawStr && /^-?\d+$/.test(v)) ? parseInt(v, 10) : v;
      } else {
        pos.push(word);
        i = j;
      }
    }
    return [pos[0] || '', pos.slice(1), kv];
  }

  function parseUi(textIn) {
    const ui = { lines: textIn.split('\n').filter(Boolean), cards: [], rows: [], hints: [], screen: null, hf: null, state: null, bar: null };
    for (const line of ui.lines) {
      const [kind, pos, kv] = parseUiLine(line);
      if (kind === 'screen') ui.screen = { id: pos[0] || '', name: pos[1] || '', ...kv };
      else if (kind === 'card') ui.cards.push({ slot: pos[0] || '', ...kv });
      else if (kind === 'row') {
        const hasNum = pos.length && /^\d+$/.test(pos[0]);
        const rest = hasNum ? pos.slice(1) : pos;
        ui.rows.push({
          num: hasNum ? parseInt(pos[0], 10) : null,
          name: rest[0] || '',
          value: rest[1] || '',
          sel: rest.slice(2).includes('sel'),
        });
      } else if (kind === 'hf') ui.hf = kv;
      else if (kind === 'state') ui.state = kv;
      else if (kind === 'bar') ui.bar = kv;
      else if (kind === 'toast' || kind === 'popup') ui[kind] = { head: pos[0] || '', body: pos[1] || '' };
    }
    return ui;
  }

  /** Convierte string MHz de Ferrite ("7.10500") a Hz enteros exactos sin error float. */
  function mhzStringToHz(str) {
    const m = /^(\d+)(?:\.(\d+))?$/.exec(String(str || '').trim());
    if (!m) return null;
    const whole = parseInt(m[1], 10);
    const frac = (m[2] || '').padEnd(6, '0').slice(0, 6);
    return whole * 1000000 + parseInt(frac, 10);
  }

  function stepLabelToHz(str) {
    const m = /^([\d.]+)\s*(kHz|Hz)$/i.exec(String(str || '').trim());
    if (!m) return null;
    const val = parseFloat(m[1]);
    return m[2].toLowerCase() === 'khz' ? Math.round(val * 1000) : Math.round(val);
  }

  function bwLabelToKey(str) {
    const s = String(str || '').trim();
    const m = /^([\d.]+)\s*kHz$/i.exec(s);
    if (m) {
      const n = parseFloat(m[1]);
      return Number.isInteger(n) ? n.toFixed(1) : String(n);
    }
    return s || null;
  }

  /** Parsea `signal="S7  SNR 18"` o `signal="S9+20  SNR 32"` de hf.rs sin inventar dBm. */
  function parseHfSignal(str) {
    const s = String(str || '').trim();
    if (!s) return { valid: false, sText: '—', eqDbm: -127, rssiDbm: null, snrDb: null };
    const sm = /\bS([0-9])(?:\s*\+\s*(\d+))?/i.exec(s);
    const snrm = /\bSNR\s+(-?\d+)/i.exec(s);
    const dbmm = /(-?\d+)\s*dBm/i.exec(s);
    if (!sm && !dbmm) return { valid: false, sText: '—', eqDbm: -127, rssiDbm: null, snrDb: null };
    let eqDbm = -127;
    let sText = 'S0';
    if (sm) {
      const su = Math.max(0, Math.min(9, parseInt(sm[1], 10)));
      const over = sm[2] ? Math.max(0, Math.min(60, parseInt(sm[2], 10))) : 0;
      eqDbm = su < 9 ? (-127 + su * 6) : Math.min(-13, -73 + over);
      sText = over > 0 ? `S9 +${over}` : `S${su}`;
    }
    const rssiDbm = dbmm ? parseInt(dbmm[1], 10) : null;
    if (rssiDbm !== null && !sm) {
      eqDbm = Math.max(-127, Math.min(-13, rssiDbm));
      sText = eqDbm <= -73 ? `S${Math.max(0, Math.min(9, Math.round((eqDbm + 127) / 6)))}` : `S9 +${Math.round(eqDbm + 73)}`;
    }
    const snrDb = snrm ? parseInt(snrm[1], 10) : null;
    return { valid: true, sText, eqDbm, rssiDbm, snrDb };
  }

  /** Sesión Link serializada sobre un puerto { write(Uint8Array): Promise, onData: fn }. */
  class LinkSession {
    constructor(port) {
      this.port = port;
      this.seq = 0;
      this.waiting = new Map();
      this.deframer = new Deframer();
      this.chain = Promise.resolve();
      this.sentAt = -Infinity;
      this.onEvent = null;
      this.lv = new LiveViewDecoder();
      this.onLiveUi = null;
      this.onNeedResubscribe = null;
      port.onData = (u8) => this._onData(u8);
    }

    _onData(u8) {
      for (const f of this.deframer.push(u8)) {
        if (f.ty === MSG.EVENT) {
          this._handleEvent(f.payload);
          continue;
        }
        if (!(f.ty & ANSWER)) continue;
        const w = this.waiting.get(f.seq);
        if (w && w.ty === (f.ty & 0x7F)) {
          this.waiting.delete(f.seq);
          clearTimeout(w.timer);
          w.resolve({ status: f.payload[0], rest: f.payload.slice(1) });
        }
      }
    }

    _handleEvent(p) {
      if (!p || !p.length) return;
      if (this.onEvent) this.onEvent(p[0], p.slice(1));
      if (p[0] === SUB.EV_UI && this.onLiveUi) {
        const txt = this.lv.apply(p.slice(1));
        if (txt === false) {
          this.lv.reset();
          if (this.onNeedResubscribe) this.onNeedResubscribe();
        } else if (typeof txt === 'string') {
          this.onLiveUi(parseUi(txt), txt);
        }
      }
    }

    async sync() {
      await this.port.write(Uint8Array.of(0x03));
      await sleep(300);
      this.deframer = new Deframer();
      await this.port.write(Uint8Array.of(0x00));
      this.sentAt = Date.now();
    }

    _send(ty, payload = [], timeout = 5500) {
      assertRxOnlySafe(ty, payload);
      this.seq = (this.seq + 1) & 0xFF;
      const seq = this.seq;
      const f = buildFrame(ty, seq, payload);
      const now = Date.now();
      const wire = (now - this.sentAt >= QUIET_MS) ? Uint8Array.from([0x00, ...f]) : f;
      this.sentAt = now;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.waiting.delete(seq);
          reject(new Error(`Tiempo agotado esperando respuesta BLE (0x${ty.toString(16)})`));
        }, timeout);
        this.waiting.set(seq, { ty, resolve, timer });
        this.port.write(wire).catch((err) => {
          this.waiting.delete(seq);
          clearTimeout(timer);
          reject(err);
        });
      });
    }

    ask(ty, payload = [], timeout = 5500) {
      const run = () => this._send(ty, payload, timeout);
      const p = this.chain.then(run, run);
      this.chain = p.catch(() => {});
      return p;
    }

    async ok(ty, payload = [], busyMs = 3500) {
      const deadline = Date.now() + busyMs;
      for (;;) {
        const { status, rest } = await this.ask(ty, payload);
        if (status === 0) return rest;
        if (status !== 7 || Date.now() > deadline) throw new RadioError(status, rest);
        await sleep(70);
      }
    }

    async hello(clientName = 'FicoTune') {
      this.lv.reset();
      const r = await this.ok(MSG.HELLO, [PROTOCOL, 0, 0, 0, 0, 0, 0, 0, 0, ...ascii(clientName)]);
      const proto = r[0];
      if (proto !== PROTOCOL) {
        throw new Error(`Versión de protocolo Ferrite incompatible (radio=${proto}, app=${PROTOCOL})`);
      }
      const vLen = r[3] || 0;
      const version = dec.decode(Uint8Array.from(r.slice(4, 4 + vLen)));
      const bIdx = 4 + vLen;
      const bByte = r.length > bIdx ? r[bIdx] : 0;
      const caps = r.length > bIdx + 1 ? r[bIdx + 1] : 0;
      return {
        protocol: proto,
        maxPayload: r[1],
        mayGo: !!r[2],
        version,
        build: BUILDS[bByte & 0x7F] || 'unknown',
        caps,
      };
    }

    async auth(pin) {
      const clean = String(pin || '').trim();
      if (!/^\d{4,6}$/.test(clean)) throw new Error('El PIN debe tener entre 4 y 6 dígitos');
      await this.ok(MSG.AUTH, ascii(clean), 0);
    }

    async info() {
      const r = await this.ok(MSG.INFO);
      const vLen = r[0] || 0;
      const version = dec.decode(Uint8Array.from(r.slice(1, 1 + vLen)));
      const i = 1 + vLen;
      const channels = r[i] | (r[i + 1] << 8);
      const region = r[i + 6];
      const cLen = r[i + 7] || 0;
      const callsign = dec.decode(Uint8Array.from(r.slice(i + 8, i + 8 + cLen)));
      return { version, channels, region, callsign };
    }

    async press(keyName, how = 'short') {
      const code = KEY_CODES[String(keyName).toUpperCase()];
      if (code === undefined) throw new Error(`Tecla desconocida: ${keyName}`);
      const act = how === 'long' ? KEY_ACT.LONG : KEY_ACT.SHORT;
      await this.ok(MSG.KEY, [code, act]);
      if (act === KEY_ACT.LONG) await sleep(780);
    }

    async knob(steps) {
      let rem = Math.trunc(steps);
      while (rem !== 0) {
        const n = Math.max(-20, Math.min(20, rem));
        await this.ok(MSG.KEY, [KNOB, n & 0xFF]);
        rem -= n;
      }
    }

    async uiText(what = 0) {
      const out = [];
      let rest = await this.ok(MSG.UI, [what]);
      for (;;) {
        out.push(dec.decode(Uint8Array.from(rest.slice(1))));
        if (rest[0] === 0) return out.join('');
        if (rest.length === 1) await sleep(60);
        rest = await this.ok(MSG.MORE);
      }
    }

    async ui() {
      return parseUi(await this.uiText(0));
    }

    async subscribeUi(gap100ms = 5, renew = false) {
      if (!renew) this.lv.reset();
      const flags = renew ? SUB.RENEW : 0;
      return this.ok(MSG.SUBSCRIBE, [SUB.UI, gap100ms & 0xFF, flags]);
    }

    close() {
      for (const w of this.waiting.values()) clearTimeout(w.timer);
      this.waiting.clear();
    }
  }

  window.FerriteLink = Object.freeze({
    PROTOCOL, MAX_PAYLOAD, ANSWER, MSG, KEY_CODES, KEY_ACT, KNOB, SUB,
    BLE_SERVICE_UUID, BLE_CHAR_UUID, BLE_CHUNK, BLE_PACE_MS, QUIET_MS,
    RxOnlyFirewallError, RadioError, assertRxOnlySafe,
    crc16, cobsEncode, cobsDecode, buildFrame, parseFrame, Deframer,
    LiveViewDecoder, parseUiLine, parseUi, mhzStringToHz, stepLabelToHz, bwLabelToKey, parseHfSignal,
    LinkSession, ascii, sleep,
  });
})();
