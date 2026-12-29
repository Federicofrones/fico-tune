/* FICO TUNE — Ferrite Link Protocol v1 (STRICT RX-ONLY HARDENED)
 * Verificado byte a byte contra ferrite-core/src/link.rs, liveview.rs, sat/wire.rs y ferrite-app/src/link/*.rs (FICO 0.9.8).
 *
 * SEGURIDAD ESTRICTA SOLO RECEPCIÓN (RX ONLY):
 * Bloqueados de forma permanente e inhabilitable en el codificador de tramas:
 * - Remote PTT (KEY 0x80 y códigos >= 24)
 * - BEACON (0x36), MSG_SEND (0x54), MSG_STOP (0x55), MSG_DELETE (0x59)
 * - WRITE (0x11), DELETE (0x12), BEGIN (0x13), END (0x14), WRITE_MANY (0x18)
 * - REBOOT (0x21), CMD (0x31), STOCK_RESTORE (0x60), DATA_WRITE (0x62)
 * - Pulsación larga en tecla 9 (guardar canal en flash) y modificaciones TX en SLOT (power/offset/tx_tone)
 */
(() => {
  'use strict';

  const PROTOCOL = 1;
  const MAX_PAYLOAD = 240;
  const ANSWER = 0x80;

  // Únicos mensajes permitidos (100 % RX / lectura / navegación / reloj / GPS local)
  const MSG = Object.freeze({
    HELLO: 0x01,
    INFO: 0x02,
    AUTH: 0x04,
    READ: 0x10,
    USED: 0x15,
    SLOT: 0x16,
    READ_MANY: 0x17,
    STREAM: 0x19,
    STREAM_MORE: 0x1A,
    BAUD: 0x20,
    KEY: 0x30,
    MORE: 0x32,
    UI: 0x33,
    STATE: 0x34,
    TUNE: 0x35,
    PHONE_POS: 0x37,
    OPEN_SCREEN: 0x38,
    HF_SET: 0x39, ACARS: 0x39, // official LINK-77 only
    BLE_DARK: 0x3A,
    SAT_SET: 0x3B,
    LOG_READ: 0x40,
    SUBSCRIBE: 0x50,
    EVENT: 0x51,
    HEARD: 0x52,
    MSGS: 0x53,
    CLOCK: 0x63,
  });

  const WHAT = Object.freeze({
    SETTINGS: 1,
    CHANNEL: 2,
    ZONE: 3,
    PRESET: 4,
    APRS: 5,
    CONTACT: 6,
    POSITION: 7,
    QUICK: 8,
    WAYPOINT: 9,
    DTMF: 10,
    PRESET_SKIPS: 11,
    SAT: 12,
    SAT_INFO: 13,
    RADIO: 14,
  });

  const TUNE_OP = Object.freeze({
    CHANNEL: 1,
    STEP: 2,
    GROUP: 3,
    ZONE: 4,
    SCAN: 5,
    QUIET: 6,
  });

  const SLOT_MASK = Object.freeze({
    FREQ: 1, MODE: 2, POWER: 4, RX_TONE: 8, TX_TONE: 16, VFO: 32, ACTIVE: 64, OFFSET: 128,
  });

  // Campos permitidos en SLOT (prohibidos POWER, TX_TONE, OFFSET)
  const SLOT_RX_SAFE_MASK = SLOT_MASK.FREQ | SLOT_MASK.MODE | SLOT_MASK.VFO | SLOT_MASK.ACTIVE;

  const STATE_FLAG = Object.freeze({
    RADIO_TX: 1, RADIO_DRY: 2, RADIO_LOCKED: 4, RADIO_BAT_LOW: 8,
    ON_CHANNEL: 1, SCANNING: 2, OPEN: 4, TRANSMITTING: 8, APRS: 16, BROADCAST: 32, MUTED: 64, OFF: 128,
    NO_SIGNAL: -32768, NO_POS: 2147483647, NONE: 0xFFFF, LOCAL: 0xFFFE,
  });

  const SAFE_OUT_TYPES = new Set([
    MSG.HELLO, MSG.INFO, MSG.AUTH, MSG.READ, MSG.USED, MSG.SLOT, MSG.READ_MANY,
    MSG.STREAM, MSG.BAUD,
    MSG.KEY, MSG.MORE, MSG.UI, MSG.STATE, MSG.TUNE, MSG.PHONE_POS,
    MSG.OPEN_SCREEN, MSG.HF_SET, MSG.BLE_DARK, MSG.SAT_SET,
    MSG.LOG_READ, MSG.SUBSCRIBE, MSG.HEARD, MSG.MSGS, MSG.CLOCK,
  ]);

  const SAT_MASK = Object.freeze({
    OPEN: 1, ROW: 2, VIEW: 4, TRIM_DELTA: 8, TRIM_RESET: 16, TP: 32,
  });
  const SAT_STATE_NAMES = ['none', 'no-clock', 'no-position', 'busy', 'ready'];

  const CAPS = Object.freeze({ LZ: 1, AUDIO: 2, LINE_CMDS: 4, FERRITEF: 8 });

  const SCREEN_TARGET = Object.freeze({
    HOME: 0, HF: 1, ZONES: 2, SATS: 3, APRS_HEARD: 4, APRS_MSGS: 5, GPS: 6,
    FAVORITES: 7, SCOPE: 8, COUNTER: 9, TONE_SEARCH: 10, SSTV: 11, RX_ACTIVITY: 12,
    LOG: 13, SYS_INFO: 14, ABOUT: 15, STATUS: 16,
  });

  const HF_MASK = Object.freeze({
    FREQ: 1, MODE: 2, STEP: 4, BW: 8, OPEN: 16, STEP_DELTA: 32,
    FLAG_SSB_PATCH: 1, FLAG_CHIP1: 2, FLAG_LOADING: 4,
  });

  const HF_MODE_TO_ID = Object.freeze({ FM: 0, AM: 2, USB: 3, LSB: 4, CW: 5 });
  const HF_ID_TO_MODE = Object.freeze({ 0: 'FM', 2: 'AM', 3: 'USB', 4: 'LSB', 5: 'CW' });
  const HF_STEPS_TABLE = [
    [1000, 5000, 9000, 10000],
    [10, 50, 100, 1000],
    [5000, 10000, 12500, 25000],
  ];
  const HF_BW_TABLE = [
    ['6.0', '4.0', '3.0', '2.0'],
    ['3.0', '2.2', '1.2', '0.5'],
    ['Wide', 'Narrow'],
  ];

  const STATUS_NAMES = [
    'ok', 'bad frame', 'unknown type', 'bad argument', 'refused',
    'not authorised', 'pending', 'busy', 'not found', 'invalid', 'cancelled',
  ];

  const KEY_CODES = Object.freeze({
    SIDE1: 0, PF1: 0, SIDE2: 1, PF2: 1, VM: 2, 'V/M': 2, SLOT: 3, ABC: 3,
    LEFT: 4, RIGHT: 5, MENU: 6, OK: 6, UP: 7, DOWN: 8, BACK: 9, EXIT: 9,
    '1': 10, '2': 11, '3': 12, STAR: 13, '*': 13, '4': 14, '5': 15, '6': 16,
    '0': 17, '7': 18, '8': 19, '9': 20, HASH: 21, '#': 21,
  });

  const KEY_ACT = Object.freeze({ UP: 0, DOWN: 1, SHORT: 2, LONG: 3 });
  const KNOB = 0x81;
  const PTT_FORBIDDEN = 0x80;

  const SUB = Object.freeze({
    HEARD: 1, MSGS: 2, UI: 4, LOG: 8, STATE: 16, LISTS: 32,
    RENEW: 1, TEXTS: 2,
    EV_HEARD: 1, EV_MSG: 2, EV_MSG_STATE: 3, EV_UI: 4, EV_LOG: 5, EV_STATE: 6, EV_LISTS: 7,
  });

  const MODES_ALL = ['FM', 'NFM', 'AM', 'USB', 'LSB', 'CW', 'WFM'];
  const POWER_NAMES = ['LOW', 'MID', 'HIGH'];
  const LOG_SOURCES = ['APRS', 'Pager', 'SAME', 'DSC', 'AIS', 'DTMF', 'Selcall', 'GPS'];
  const MSG_STATES = ['No leído', 'Leído', 'Pendiente', 'Confirmado', 'Reintentando', 'Fallido', 'Rechazado', 'Cancelado'];
  const WP_SOURCES = ['Marcado', 'APRS', 'Enlace', 'Grid'];
  const SAT_STATUS = ['Activo', 'Inactivo', 'Desconocido'];
  const SAT_TP_KIND = ['Voz', 'APRS', 'Baliza'];
  const BUILDS = { 0: 'receive', 1: 'tx', 2: 'tx-dry', 3: 'tx+dry' };

  const BLE_SERVICE_UUID = '0000ffe0-0000-1000-8000-00805f9b34fb';
  const BLE_CHAR_UUID = '0000ffe1-0000-1000-8000-00805f9b34fb';
  const BLE_CTRL_SERVICE_UUID = '0000ff30-0000-1000-8000-00805f9b34fb';
  const BLE_CTRL_CHAR_UUID = '0000ff31-0000-1000-8000-00805f9b34fb';
  const BT_BAUD_STD = 9600;
  const BT_BAUD_FAST = 115200;
  const BLE_CHUNK = 20;
  const BLE_PACE_MS = 25;
  const BLE_PACE_FAST_MS = 8;
  const QUIET_MS = 5000;

  const enc = new TextEncoder();
  const dec = new TextDecoder('utf-8');
  const ascii = (s) => Array.from(enc.encode(String(s)));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function u16le(b, i) { return (b[i] | (b[i + 1] << 8)) >>> 0; }
  function i16le(b, i) { const v = u16le(b, i); return v >= 0x8000 ? v - 0x10000 : v; }
  function u32le(b, i) { return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0; }
  function i32le(b, i) { return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) | 0; }
  function putU16(v) { return [v & 0xFF, (v >> 8) & 0xFF]; }
  function putU32(v) { return [v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF, (v >>> 24) & 0xFF]; }
  function cstr(b, off, len) {
    let end = off;
    const lim = Math.min(b.length, off + len);
    while (end < lim && b[end] !== 0) end++;
    return dec.decode(Uint8Array.from(b.slice(off, end)));
  }
  function lenStr(b, off) {
    const n = b[off] || 0;
    const s = dec.decode(Uint8Array.from(b.slice(off + 1, off + 1 + n)));
    return [s, off + 1 + n];
  }

  class RxOnlyFirewallError extends Error {
    constructor(detail) {
      super(`Bloqueado por seguridad RX-ONLY: ${detail}`);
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

  /** Firewall estricto RX-ONLY: ninguna trama saliente puede emitir RF ni escribir flash/calibración. */
  function assertRxOnlySafe(ty, payload) {
    if (!SAFE_OUT_TYPES.has(ty)) {
      throw new RxOnlyFirewallError(`mensaje 0x${(ty & 0xFF).toString(16).padStart(2, '0')} prohibido (solo recepción)`);
    }
    if (ty === MSG.SLOT && payload && payload.length >= 2) {
      const mask = payload[1];
      if ((mask & ~SLOT_RX_SAFE_MASK) !== 0) {
        throw new RxOnlyFirewallError(`máscara SLOT 0x${mask.toString(16)} contiene campos de TX no permitidos`);
      }
    }
    if (ty === MSG.KEY) {
      if (!payload || payload.length !== 2) {
        throw new RxOnlyFirewallError('trama KEY inválida (PTT bloqueado)');
      }
      const [k, act] = payload;
      if (k === PTT_FORBIDDEN || (k > 21 && k !== KNOB)) {
        throw new RxOnlyFirewallError(`código KEY 0x${k.toString(16)} prohibido (PTT/TX bloqueado)`);
      }
      if (k === KNOB) {
        const signed = (act << 24) >> 24;
        if (signed === 0 || Math.abs(signed) > 20) throw new RxOnlyFirewallError(`KNOB fuera de rango (${signed})`);
      } else {
        if (act !== KEY_ACT.SHORT && act !== KEY_ACT.LONG) throw new RxOnlyFirewallError('retención KEY no permitida');
        // En pulsación larga solo permitimos BACK (go_home seguro). Bloqueamos 9 (guardar canal), 2 (potencia), # (lock/crossband), etc.
        if (act === KEY_ACT.LONG && k !== KEY_CODES.BACK) {
          throw new RxOnlyFirewallError(`pulsación larga en tecla ${k} bloqueada por seguridad RX-ONLY`);
        }
      }
    }
  }

  function crc16(bytes) {
    let crc = 0xFFFF;
    for (let j = 0; j < bytes.length; j++) {
      crc ^= (bytes[j] & 0xFF) << 8;
      for (let i = 0; i < 8; i++) crc = (crc & 0x8000) ? (((crc << 1) ^ 0x1021) & 0xFFFF) : ((crc << 1) & 0xFFFF);
    }
    return crc;
  }

  function cobsEncode(src) {
    const out = [0];
    let codeAt = 0, code = 1;
    for (let i = 0; i < src.length; i++) {
      const b = src[i] & 0xFF;
      if (b === 0) {
        out[codeAt] = code; codeAt = out.length; code = 1; out.push(0);
      } else {
        out.push(b); code++;
        if (code === 0xFF) { out[codeAt] = code; codeAt = out.length; code = 1; out.push(0); }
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
          this.buf = []; this.junk++;
        }
      }
      return out;
    }
  }

  // ---- Live View (crates/ferrite-core/src/liveview.rs) ----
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
    for (let i = 0; i < bytes.length; i++) x = Math.imul((x ^ (bytes[i] & 0xFF)) >>> 0, 0x01000193) >>> 0;
    return x >>> 0;
  }
  function lvDecodeBytes(coded) {
    const out = [];
    for (let i = 0; i < coded.length; i++) {
      const c = coded[i];
      if (c >= 1 && c <= 31) out.push(...LV_DICT[c - 1]); else out.push(c);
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
      else if (c === 0x20 && !quoted) { toks.push(lineBytes.slice(start, i)); start = i + 1; }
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
    apply(ev) {
      if (ev.length < 5) return false;
      const [seq, flags, c0, c1, n] = ev;
      if (flags & 1) this.lines = [];
      else if (this.lastSeq === null || ((this.lastSeq + 1) & 0xFF) !== seq) return false;
      while (this.lines.length < n) this.lines.push([]);
      if (this.lines.length > n) this.lines.length = n;
      let i = 5;
      while (i < ev.length) {
        const op = ev[i] >> 6, ln = ev[i] & 0x3F;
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
            count = oldToks.length; entries = ev[i + 1]; i += 2;
          } else {
            if (i + 2 >= ev.length) return false;
            count = ev[i + 1]; entries = ev[i + 2]; i += 3;
          }
          const toks = [];
          for (let k = 0; k < count; k++) toks.push(k < oldToks.length ? oldToks[k].slice() : []);
          for (let e = 0; e < entries; e++) {
            if (i + 1 >= ev.length) return false;
            const idx = ev[i], len = ev[i + 1];
            if (i + 2 + len > ev.length) return false;
            const k = idx & 0x7F;
            if (k >= count) return false;
            const val = lvDecodeBytes(ev.slice(i + 2, i + 2 + len));
            i += 2 + len;
            if (idx & 0x80) {
              const kl = lvKeyLen(toks[k]);
              toks[k] = [...toks[k].slice(0, kl), ...val];
            } else toks[k] = val;
          }
          const joined = [];
          for (let k = 0; k < toks.length; k++) { if (k > 0) joined.push(0x20); joined.push(...toks[k]); }
          this.lines[ln] = joined;
        } else return false;
      }
      this.lastSeq = seq;
      if (flags & 2) return null;
      if (this.check() !== (c0 | (c1 << 8))) return false;
      return this.lines.map((b) => dec.decode(Uint8Array.from(b))).join('\n');
    }
  }

  // ---- Parsers de registros binarios Ferrite v1 ----
  function parseRadioPart(b, o = 0) {
    const lat = i32le(b, o + 8), lon = i32le(b, o + 12);
    const hasPos = lat !== STATE_FLAG.NO_POS && lon !== STATE_FLAG.NO_POS;
    return {
      version: b[o],
      activeSlot: b[o + 1],
      flags: b[o + 2],
      tx: !!(b[o + 2] & STATE_FLAG.RADIO_TX),
      dry: !!(b[o + 2] & STATE_FLAG.RADIO_DRY),
      locked: !!(b[o + 2] & STATE_FLAG.RADIO_LOCKED),
      batteryLow: !!(b[o + 2] & STATE_FLAG.RADIO_BAT_LOW),
      batteryPct: b[o + 3],
      batteryMv: u16le(b, o + 4),
      gpsState: b[o + 6],
      sats: b[o + 7],
      lat: hasPos ? lat / 1e7 : null,
      lon: hasPos ? lon / 1e7 : null,
    };
  }

  function parseSlotPart(b, o = 0, index = 0) {
    const flags = b[o];
    const ch = u16le(b, o + 1);
    const zone = u16le(b, o + 3);
    const freqHz = u32le(b, o + 5) * 10;
    const modeId = b[o + 9];
    const powerId = b[o + 10];
    const sigRaw = i16le(b, o + 11);
    return {
      index,
      letter: 'ABC'[index] || 'A',
      flags,
      onChannel: !!(flags & STATE_FLAG.ON_CHANNEL),
      scanning: !!(flags & STATE_FLAG.SCANNING),
      open: !!(flags & STATE_FLAG.OPEN),
      transmitting: !!(flags & STATE_FLAG.TRANSMITTING),
      aprs: !!(flags & STATE_FLAG.APRS),
      broadcast: !!(flags & STATE_FLAG.BROADCAST),
      muted: !!(flags & STATE_FLAG.MUTED),
      off: !!(flags & STATE_FLAG.OFF),
      channel: ch === STATE_FLAG.NONE ? null : ch,
      zone: zone === STATE_FLAG.NONE ? null : zone,
      isLocalZone: zone === STATE_FLAG.LOCAL,
      freqHz,
      modeId,
      mode: MODES_ALL[modeId] || 'FM',
      power: POWER_NAMES[powerId] || 'LOW',
      signalDbm: sigRaw === STATE_FLAG.NO_SIGNAL ? null : sigRaw,
      name: cstr(b, o + 13, 16),
    };
  }

  function parseStateRecord(b) {
    if (b.length < 103) return null;
    return {
      radio: parseRadioPart(b, 0),
      slots: [parseSlotPart(b, 16, 0), parseSlotPart(b, 45, 1), parseSlotPart(b, 74, 2)],
    };
  }

  function formatToneWord(w) {
    if (!w) return '';
    if (w & 0x8000) return `D${(w & 0x3FFF).toString(8).padStart(3, '0')}${w & 0x4000 ? 'I' : 'N'}`;
    return `${(w / 10).toFixed(1)} Hz`;
  }

  function parseChannelRecord(idx, b) {
    if (b.length < 36) return null;
    const num = u16le(b, 0), zone = u16le(b, 2), freqHz = u32le(b, 4) * 10, name = cstr(b, 8, 16);
    const modeId = b[24], narrow = !!b[25], rxTone = u16le(b, 26), txTone = u16le(b, 28);
    const offsetHz = i32le(b, 30) * 10, power = b[34], flags = b.length > 39 ? b[39] : 0;
    const effMode = (modeId === 0 && narrow) ? 'NFM' : (MODES_ALL[modeId] || 'FM');
    return {
      idx, num, zone, freqHz, name, mode: effMode, modeId,
      rxTone: formatToneWord(rxTone), txTone: formatToneWord(txTone), offsetHz,
      power: POWER_NAMES[power] || 'LOW',
      skip: !!(flags & 1), aprs: !!(flags & 2), rxOnly: !!(flags & 4), priority: !!(flags & 0x80),
      isHf: freqHz < 18000000,
    };
  }

  function parseZoneRecord(idx, b) {
    if (b.length < 16) return null;
    return { idx, name: cstr(b, 0, 16) || `Zona ${idx + 1}`, scanAll: !!b[16], shown: b.length > 17 ? !!b[17] : true, byDistance: b.length > 18 ? !!b[18] : false };
  }

  function parsePresetRecord(idx, b) {
    if (b.length < 23) return null;
    return { idx, name: cstr(b, 0, 12) || `Rango ${idx + 1}`, startHz: u32le(b, 12) * 10, endHz: u32le(b, 16) * 10, stepIdx: b[20], mode: MODES_ALL[b[21]] || 'FM' };
  }

  function parseSatRecord(idx, b) {
    if (b.length < 152) return null;
    const status = SAT_STATUS[b[0]] || 'Desconocido', flags = b[1], ntp = Math.min(5, b[2]);
    const norad = u32le(b, 4), name = cstr(b, 8, 16), epoch = u32le(b, 24);
    const tps = [];
    for (let k = 0; k < ntp; k++) {
      const o = 72 + 16 * k;
      tps.push({ upHz: u32le(b, o) * 10, downHz: u32le(b, o + 4) * 10, toneHz: u16le(b, o + 8) / 10, armHz: u16le(b, o + 10) / 10, kind: SAT_TP_KIND[b[o + 12]] || 'Voz' });
    }
    return { idx, status, halfDuplex: !!(flags & 1), uhfOnly: !!(flags & 2), norad, name, epoch, tps };
  }

  function parseSatInfoRecord(b) {
    if (b.length < 12) return null;
    const d = i16le(b, 0);
    return { declDeg: d === 0x7FFF ? null : d / 10, stampUtc: u32le(b, 4), writtenUtc: u32le(b, 8) };
  }

  function parseWaypointRecord(idx, b) {
    if (b.length < 25) return null;
    return { idx, name: cstr(b, 0, 16), lat: i32le(b, 16) / 1e7, lon: i32le(b, 20) / 1e7, source: WP_SOURCES[b[24]] || 'Otro' };
  }

  function parseStation(b, o) {
    const flags = b[o++];
    let call; [call, o] = lenStr(b, o);
    const sym = String.fromCharCode(b[o++] || 0x3E);
    const agoS = u32le(b, o); o += 4;
    const times = u16le(b, o); o += 2;
    let lat = null, lon = null, course = null, speedKmh = null, altM = null;
    if (flags & 1) { lat = i32le(b, o) / 1e7; lon = i32le(b, o + 4) / 1e7; o += 8; }
    if (flags & 2) { course = u16le(b, o); speedKmh = u16le(b, o + 2); o += 4; }
    if (flags & 4) { altM = i32le(b, o); o += 4; }
    let via, comment;
    [via, o] = lenStr(b, o);
    [comment, o] = lenStr(b, o);
    return [{ call, sym, agoS, times, lat, lon, course, speedKmh, altM, via, comment }, o];
  }

  function parseMessage(b, o) {
    const inbound = !!b[o++], stateCode = b[o++], tries = b[o++];
    const agoS = u32le(b, o); o += 4;
    let peer, text;
    [peer, o] = lenStr(b, o);
    [text, o] = lenStr(b, o);
    return [{ inbound, stateCode, state: MSG_STATES[stateCode] || String(stateCode), tries, agoS, peer, text }, o];
  }

  function parseLogEntry(b, o) {
    const seq = u32le(b, o), agoS = u32le(b, o + 4), srcId = b[o + 8], slot = b[o + 9], flags = b[o + 10];
    const freqHz = u32le(b, o + 11) * 10, id = u32le(b, o + 15);
    o += 23;
    let lat = null, lon = null;
    if (flags & 2) { lat = i32le(b, o) / 1e7; lon = i32le(b, o + 4) / 1e7; o += 8; }
    let name, text;
    [name, o] = lenStr(b, o);
    [text, o] = lenStr(b, o);
    return [{
      seq, agoS, source: LOG_SOURCES[srcId] || `#${srcId}`,
      slot: slot < 3 ? 'ABC'[slot] : 'HF', unread: !!(flags & 1),
      freqHz, id, lat, lon, name, text,
    }, o];
  }

  function toMaidenhead(lat, lon) {
    if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) return '—';
    const x = lon + 180, y = lat + 90;
    return String.fromCharCode(65 + Math.floor(x / 20), 65 + Math.floor(y / 10)) +
      Math.floor((x % 20) / 2) + Math.floor(y % 10) +
      String.fromCharCode(97 + Math.floor(((x % 2) / 2) * 24), 97 + Math.floor((y % 1) * 24));
  }

  function parseUiLine(line) {
    const pos = [], kv = {};
    let i = 0;
    const n = line.length;
    const quoted = (at) => {
      let out = '', k = at + 1;
      while (k < n && line[k] !== '"') { if (line[k] === '\\' && k + 1 < n) k++; out += line[k++]; }
      return [out, k + 1];
    };
    while (i < n) {
      if (line[i] === ' ') { i++; continue; }
      if (line[i] === '"') { const [v, j] = quoted(i); pos.push(v); i = j; continue; }
      let j = i;
      while (j < n && !' ="'.includes(line[j])) j++;
      const word = line.slice(i, j);
      if (j < n && line[j] === '=') {
        let v, rawStr = false;
        if (j + 1 < n && line[j + 1] === '"') { [v, i] = quoted(j + 1); rawStr = true; }
        else { let k = j + 1; while (k < n && line[k] !== ' ') k++; v = line.slice(j + 1, k); i = k; }
        kv[word] = (!rawStr && /^-?\d+$/.test(v)) ? parseInt(v, 10) : v;
      } else { pos.push(word); i = j; }
    }
    return [pos[0] || '', pos.slice(1), kv];
  }

  /** Parsea línea compacta `UI what=2` (`st scr=Home act=A keyed=- remote=0 mode=off ...`). */
  function parseStatusLine(textIn) {
    const line = String(textIn || '').trim().split('\n')[0] || '';
    const [kind, , kv] = parseUiLine(line);
    if (kind !== 'st') return null;
    return {
      screenId: kv.scr || '',
      activeSlot: kv.act || 'A',
      keyed: kv.keyed || '-',
      mode: kv.mode || 'off',
      raw: line,
    };
  }

  function parseUi(textIn) {
    const ui = {
      lines: textIn.split('\n').filter(Boolean),
      cards: [], rows: [], hints: [], screen: null, hf: null, state: null, bar: null,
      sat: null, pass: null, scope: null, counter: null, tsearch: null, sstv: null,
      gps: null, pos: null, near: null, toast: null, popup: null, other: [],
    };
    for (const line of ui.lines) {
      const [kind, pos, kv] = parseUiLine(line);
      if (kind === 'screen') ui.screen = { id: pos[0] || '', name: pos[1] || '', ...kv };
      else if (kind === 'card') ui.cards.push({ slot: pos[0] || '', ...kv });
      else if (kind === 'row') {
        const hasNum = pos.length && /^\d+$/.test(pos[0]);
        const rest = hasNum ? pos.slice(1) : pos;
        ui.rows.push({ num: hasNum ? parseInt(pos[0], 10) : null, name: rest[0] || '', value: rest[1] || '', sel: rest.slice(2).includes('sel'), grey: rest.slice(2).includes('grey') });
      } else if (kind === 'hf') ui.hf = kv;
      else if (kind === 'sat') ui.sat = kv;
      else if (kind === 'pass') ui.pass = { name: pos[0] || '', ...kv };
      else if (kind === 'scope') ui.scope = kv;
      else if (kind === 'counter') ui.counter = kv;
      else if (kind === 'tsearch') ui.tsearch = kv;
      else if (kind === 'sstv') ui.sstv = kv;
      else if (kind === 'gps') ui.gps = { status: pos[0] || '', ...kv };
      else if (kind === 'pos') ui.pos = { a: pos[0] || '', b: pos[1] || '' };
      else if (kind === 'near') ui.near = { name: pos[0] || '', dist: pos[1] || '', ...kv };
      else if (kind === 'state') ui.state = kv;
      else if (kind === 'bar') ui.bar = kv;
      else if (kind === 'toast' || kind === 'popup') ui[kind] = { head: pos[0] || '', body: pos[1] || '' };
      else if (kind === 'hints') { for (let k = 0; k + 1 < pos.length; k += 2) ui.hints.push([pos[k], pos[k + 1]]); }
      else if (kind) ui.other.push(line);
    }
    return ui;
  }

  function mhzStringToHz(str) {
    const m = /^(\d+)(?:\.(\d+))?$/.exec(String(str || '').trim());
    if (!m) return null;
    return parseInt(m[1], 10) * 1000000 + parseInt((m[2] || '').padEnd(6, '0').slice(0, 6), 10);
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
    if (m) { const n = parseFloat(m[1]); return Number.isInteger(n) ? n.toFixed(1) : String(n); }
    return s || null;
  }
  function parseHfSignal(str) {
    const s = String(str || '').trim();
    if (!s) return { valid: false, sText: '—', eqDbm: -127, rssiDbm: null, snrDb: null };
    const sm = /\bS([0-9])(?:\s*\+\s*(\d+))?/i.exec(s);
    const snrm = /\bSNR\s+(-?\d+)/i.exec(s);
    const dbmm = /(-?\d+)\s*dBm/i.exec(s);
    if (!sm && !dbmm) return { valid: false, sText: '—', eqDbm: -127, rssiDbm: null, snrDb: null };
    let eqDbm = -127, sText = 'S0';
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
    return { valid: true, sText, eqDbm, rssiDbm, snrDb: snrm ? parseInt(snrm[1], 10) : null };
  }

  /** Sesión Link serializada RX-ONLY con descarte seguro de respuestas tardías y cancelación limpia al desconectar. */
  class LinkSession {
    constructor(port) {
      this.port = port;
      this.seq = 0;
      this.closed = false;
      this.waiting = new Map();
      this.deframer = new Deframer();
      this.chain = Promise.resolve();
      this.sentAt = -Infinity;
      this.lv = new LiveViewDecoder();
      this.stateCache = null;
      this.lateRepliesIgnored = 0;
      this.streamWait = null;
      this.useStream = true;
      this.streamUsedCount = 0;

      this.onLiveUi = null;
      this.onLiveState = null;
      this.onHeardEvent = null;
      this.onMsgEvent = null;
      this.onLogEvent = null;
      this.onNeedResubscribe = null;
      port.onData = (u8) => this._onData(u8);
    }

    _onData(u8) {
      if (this.closed) return;
      for (const f of this.deframer.push(u8)) {
        if (f.ty === MSG.EVENT) { this._handleEvent(f.payload); continue; }
        if (!(f.ty & ANSWER)) continue;
        const baseTy = f.ty & 0x7F;
        // LINK-50: STREAM_MORE (0x1A | 0x80) y STREAM (0x19 | 0x80) en ráfaga consecutiva
        if (this.streamWait && (baseTy === MSG.STREAM_MORE || baseTy === MSG.STREAM)) {
          const sw = this.streamWait;
          if (f.seq !== sw.wantSeq) {
            this.streamWait = null;
            clearTimeout(sw.timer);
            sw.reject(new Error(`Brecha de secuencia en STREAM (esperado ${sw.wantSeq}, recibido ${f.seq})`));
            continue;
          }
          const st = f.payload[0];
          const rest = f.payload.slice(1);
          if (st !== 0) {
            this.streamWait = null;
            clearTimeout(sw.timer);
            sw.reject(new RadioError(st, rest));
            continue;
          }
          sw.chunks.push(rest);
          sw.wantSeq = (sw.wantSeq + 1) & 0xFF;
          clearTimeout(sw.timer);
          if (baseTy === MSG.STREAM) {
            this.streamWait = null;
            this.seq = sw.wantSeq;
            sw.resolve(sw.chunks);
          } else {
            sw.timer = setTimeout(() => {
              if (this.streamWait === sw) {
                this.streamWait = null;
                const e = new Error('Tiempo agotado en STREAM');
                e.isTimeout = true;
                sw.reject(e);
              }
            }, sw.timeout);
          }
          continue;
        }
        const w = this.waiting.get(f.seq);
        if (w && w.ty === baseTy) {
          this.waiting.delete(f.seq);
          clearTimeout(w.timer);
          w.resolve({ status: f.payload[0], rest: f.payload.slice(1) });
        } else {
          // Respuesta tardía (llegó tras vencer timeout o no coincide con ninguna espera activa): ignorar limpiamente
          this.lateRepliesIgnored++;
        }
      }
    }

    _handleEvent(p) {
      if (!p || !p.length || this.closed) return;
      const kind = p[0];
      if (kind === 8 && p.length === 11) window.dispatchEvent(new Event("flightSync"));
      if (kind === SUB.EV_UI && this.onLiveUi) {
        const txt = this.lv.apply(p.slice(1));
        if (txt === false) {
          this.lv.reset();
          if (this.onNeedResubscribe) this.onNeedResubscribe();
        } else if (typeof txt === 'string') {
          this.onLiveUi(parseUi(txt), txt);
        }
      } else if (kind === SUB.EV_STATE && this.onLiveState) {
        const partsMask = p[1];
        let o = 2;
        if (!this.stateCache) this.stateCache = { radio: null, slots: [null, null, null] };
        if (partsMask & 1) { this.stateCache.radio = parseRadioPart(p, o); o += 16; }
        for (let s = 0; s < 3; s++) {
          if (partsMask & (2 << s)) { this.stateCache.slots[s] = parseSlotPart(p, o, s); o += 29; }
        }
        if (this.stateCache.radio && this.stateCache.slots.every(Boolean)) {
          this.onLiveState(this.stateCache);
        }
      } else if (kind === SUB.EV_HEARD && this.onHeardEvent && p.length > 2) {
        const [st] = parseStation(p, 2);
        this.onHeardEvent(st, p[1]);
      } else if ((kind === SUB.EV_MSG || kind === SUB.EV_MSG_STATE) && this.onMsgEvent && p.length > 3) {
        const [m] = parseMessage(p, 3);
        this.onMsgEvent(m, kind === SUB.EV_MSG_STATE);
      } else if (kind === SUB.EV_LOG && this.onLogEvent && p.length > 24) {
        const [entry] = parseLogEntry(p, 1);
        this.onLogEvent(entry);
      }
    }

    async sync() {
      await this.port.write(Uint8Array.of(0x03));
      await sleep(280);
      this.deframer = new Deframer();
      await this.port.write(Uint8Array.of(0x00));
      this.sentAt = Date.now();
    }

    _send(ty, payload = [], timeout = 4500) {
      if (this.closed) return Promise.reject(new Error('Sesión BLE cerrada'));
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
          const err = new Error(`Tiempo agotado esperando respuesta BLE (0x${ty.toString(16)})`);
          err.isTimeout = true;
          reject(err);
        }, timeout);
        this.waiting.set(seq, { ty, resolve, reject, timer });
        this.port.write(wire).catch((err) => {
          this.waiting.delete(seq);
          clearTimeout(timer);
          reject(err);
        });
      });
    }

    ask(ty, payload = [], timeout = 4500) {
      const run = () => this._send(ty, payload, timeout);
      const p = this.chain.then(run, run);
      this.chain = p.catch(() => {});
      return p;
    }

    async ok(ty, payload = [], busyMs = 3000, timeout = 4500) {
      const deadline = Date.now() + busyMs;
      for (;;) {
        if (this.closed) throw new Error('Sesión BLE cerrada');
        const { status, rest } = await this.ask(ty, payload, timeout);
        if (status === 0) return rest;
        if (status !== 7 || Date.now() > deadline) throw new RadioError(status, rest);
        await sleep(75);
      }
    }

    async hello(clientName = 'FicoTune') {
      this.lv.reset();
      const r = await this.ok(MSG.HELLO, [PROTOCOL, 0, 0, 0, 0, 0, 0, 0, 0, ...ascii(clientName)]);
      if (r[0] !== PROTOCOL) throw new Error(`Protocolo Ferrite incompatible (radio=${r[0]}, app=${PROTOCOL})`);
      const [version, bIdx] = lenStr(r, 3);
      const bByte = r.length > bIdx ? r[bIdx] : 0;
      const caps = r.length > bIdx + 1 ? r[bIdx + 1] : 0;
      return {
        protocol: r[0], maxPayload: r[1], mayGo: !!r[2], version,
        build: BUILDS[bByte & 0x7F] || 'unknown', caps,
        hasFerriteF: !!(caps & CAPS.FERRITEF),
      };
    }

    async auth(pin) {
      const clean = String(pin || '').trim();
      if (!/^\d{4,6}$/.test(clean)) throw new Error('El PIN debe tener entre 4 y 6 dígitos');
      await this.ok(MSG.AUTH, ascii(clean), 0);
    }

    async info() {
      const r = await this.ok(MSG.INFO);
      const [version, i] = lenStr(r, 0);
      const channels = u16le(r, i), zones = u16le(r, i + 2), presets = r[i + 4], region = r[i + 7];
      const [callsign, j] = lenStr(r, i + 8);
      const bByte = r.length > j ? r[j] : 0;
      return { version, channels, zones, presets, region, callsign, build: BUILDS[bByte & 0x7F] || 'unknown' };
    }

    async state() {
      const r = await this.ok(MSG.STATE);
      const parsed = parseStateRecord(r);
      if (parsed) this.stateCache = parsed;
      return parsed;
    }

    async slotSet(slotIdx, opts = {}) {
      let mask = 0;
      const p = [slotIdx & 3, 0];
      if (opts.vfo) mask |= SLOT_MASK.VFO;
      if (opts.active) mask |= SLOT_MASK.ACTIVE;
      if (opts.freqHz !== undefined) { mask |= SLOT_MASK.FREQ; p.push(...putU32(Math.round(opts.freqHz / 10))); }
      if (opts.modeId !== undefined) { mask |= SLOT_MASK.MODE; p.push(opts.modeId & 0xFF); }
      p[1] = mask;
      return this.ok(MSG.SLOT, p);
    }

    async tune(slotIdx, op, arg) {
      const p = [slotIdx & 3, op & 0xFF];
      if (op === TUNE_OP.CHANNEL || op === TUNE_OP.ZONE) p.push(...putU16(arg));
      else p.push(arg & 0xFF);
      return this.ok(MSG.TUNE, p);
    }

    /** LINK-50: solicita STREAM (0x19) para recibir todas las páginas seguidas sin ida y vuelta MORE por bloque. */
    stream(innerTy, payload = [], timeout = 6000) {
      const run = async () => {
        if (this.closed) throw new Error('Sesión BLE cerrada');
        if (performance.now() - this.sentAt >= QUIET_MS) await this.sync();
        this.seq = (this.seq + 1) & 0xFF;
        const startSeq = this.seq;
        const wire = buildFrame(MSG.STREAM, startSeq, [innerTy, ...payload]);
        this.sentAt = performance.now();
        return new Promise((resolve, reject) => {
          const sw = {
            wantSeq: startSeq, chunks: [], timeout, resolve, reject, timer: null,
          };
          sw.timer = setTimeout(() => {
            if (this.streamWait === sw) {
              this.streamWait = null;
              const e = new Error(`Tiempo agotado en STREAM(0x${innerTy.toString(16)})`);
              e.isTimeout = true;
              reject(e);
            }
          }, timeout);
          this.streamWait = sw;
          this.port.write(wire).catch((err) => {
            if (this.streamWait === sw) this.streamWait = null;
            clearTimeout(sw.timer);
            reject(err);
          });
        });
      };
      const p = this.chain.then(run, run);
      this.chain = p.catch(() => {});
      return p;
    }

    async readMany(what, first = 0, count = 256, maxItems = 120) {
      if (this.useStream) {
        try {
          const pages = await this.stream(MSG.READ_MANY, [what, ...putU16(first), ...putU16(Math.min(count, 0xFFFF))], 6500);
          this.streamUsedCount++;
          const out = [];
          for (const a of pages) {
            let o = 2;
            while (o + 3 <= a.length && out.length < maxItems) {
              const i = u16le(a, o), len = a[o + 2];
              out.push([i, a.slice(o + 3, o + 3 + len)]);
              o += 3 + len;
            }
            if (out.length >= maxItems) break;
          }
          return out;
        } catch (err) {
          if (err && err.name === 'RadioError' && err.status === 2) this.useStream = false;
          // Fallback automático a paginado clásico
        }
      }
      const out = [];
      let cur = first;
      const end = first + count;
      while (cur < end && out.length < maxItems) {
        const a = await this.ok(MSG.READ_MANY, [what, ...putU16(cur), ...putU16(Math.min(end - cur, 0xFFFF))]);
        const nxt = u16le(a, 0);
        let o = 2;
        while (o + 3 <= a.length) {
          const i = u16le(a, o), len = a[o + 2];
          out.push([i, a.slice(o + 3, o + 3 + len)]);
          o += 3 + len;
        }
        if (nxt <= cur) break;
        cur = nxt;
      }
      return out;
    }

    async heard(maxCount = 40) {
      const list = [];
      let from = 0;
      while (list.length < maxCount) {
        const a = await this.ok(MSG.HEARD, [from]);
        const total = a[0] || 0;
        let o = 1, added = 0;
        while (o < a.length) { const [st, nextO] = parseStation(a, o); list.push(st); o = nextO; added++; }
        from += added;
        if (!added || from >= total) break;
      }
      return list;
    }

    async messages(maxCount = 40) {
      const list = [];
      let from = 0;
      while (list.length < maxCount) {
        const a = await this.ok(MSG.MSGS, putU16(from));
        const total = u16le(a, 0);
        let o = 2, added = 0;
        while (o < a.length) { const [m, nextO] = parseMessage(a, o); list.push(m); o = nextO; added++; }
        from += added;
        if (!added || from >= total) break;
      }
      return list;
    }

    async readLog(maxEntries = 30) {
      const out = [];
      let before = 0xFFFFFFFF;
      while (out.length < maxEntries) {
        const a = await this.ok(MSG.LOG_READ, [...putU32(before), Math.min(20, maxEntries - out.length)]);
        const n = a[6] || 0;
        let o = 7;
        for (let k = 0; k < n && o < a.length; k++) { const [e, nextO] = parseLogEntry(a, o); out.push(e); before = e.seq; o = nextO; }
        if (n === 0) break;
      }
      return out;
    }

    async clockRead() {
      const a = await this.ok(MSG.CLOCK);
      return { utc: u32le(a, 0), source: a[4] || 0 };
    }

    async clockSet(utcSec) {
      const a = await this.ok(MSG.CLOCK, putU32(Math.floor(utcSec)));
      return { utc: u32le(a, 0), source: a[4] || 0 };
    }

    async sendPhonePos(lat, lon, altM = null, accM = 15, ageS = 0) {
      const latI = Math.round(lat * 1e7), lonI = Math.round(lon * 1e7);
      const altI = altM === null || !Number.isFinite(altM) ? 0x7FFF : Math.max(-32000, Math.min(32000, Math.round(altM)));
      return this.ok(MSG.PHONE_POS, [
        ...putU32(latI >>> 0), ...putU32(lonI >>> 0),
        ...putU16(altI & 0xFFFF),
        ...putU16(Math.min(65535, Math.max(0, Math.round(accM)))),
        ...putU16(Math.min(65535, Math.max(0, Math.round(ageS)))),
      ]);
    }

    async press(keyName, how = 'short', timeout = 4000) {
      const code = KEY_CODES[String(keyName).toUpperCase()];
      if (code === undefined) throw new Error(`Tecla desconocida: ${keyName}`);
      const act = how === 'long' ? KEY_ACT.LONG : KEY_ACT.SHORT;
      await this.ok(MSG.KEY, [code, act], 3000, timeout);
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

    async uiText(what = 0, timeout = 5500) {
      if (this.useStream && what !== 2) {
        try {
          const pages = await this.stream(MSG.UI, [what], timeout);
          this.streamUsedCount++;
          return pages.map((r) => dec.decode(Uint8Array.from(r.slice(1)))).join('');
        } catch (err) {
          if (err && err.name === 'RadioError' && err.status === 2) this.useStream = false;
        }
      }
      const out = [];
      let rest = await this.ok(MSG.UI, [what], 3000, timeout);
      for (;;) {
        out.push(dec.decode(Uint8Array.from(rest.slice(1))));
        if (rest[0] === 0) return out.join('');
        if (rest.length === 1) await sleep(60);
        rest = await this.ok(MSG.MORE, [], 3000, timeout);
      }
    }

    /** Lectura rápida de 1 línea (~80 bytes) del estado de pantalla actual (`UI what=2`). */
    async uiStatus(timeout = 3500) {
      const txt = await this.uiText(2, timeout);
      return parseStatusLine(txt);
    }

    async ui(timeout = 5500) { return parseUi(await this.uiText(0, timeout)); }
    async radioInfoText() { return this.uiText(4); }

    /** FerriteF `OPEN_SCREEN (0x38)`: salto directo de pantalla en 1 trama sin simular teclas. */
    async openScreen(target, timeout = 3500) {
      const r = await this.ok(MSG.OPEN_SCREEN, [target & 0xFF], 1500, timeout);
      const [screenId] = lenStr(r, 1);
      return { target: r[0], screenId };
    }

    /** FerriteF `HF_SET (0x39)`: ajuste HF directo RX-ONLY en 1 trama con lectura confirmada (13 B). */
    async hfSet(opts = {}, timeout = 3500) {
      let mask = 0;
      const p = [0];
      if (opts.freqHz !== undefined) {
        mask |= HF_MASK.FREQ;
        p.push(...putU32(Math.round(opts.freqHz / 10)));
      }
      if (opts.mode !== undefined) {
        const mid = typeof opts.mode === 'number' ? opts.mode : HF_MODE_TO_ID[String(opts.mode).toUpperCase()];
        if (mid === undefined) throw new Error(`Modo HF desconocido: ${opts.mode}`);
        mask |= HF_MASK.MODE;
        p.push(mid & 0xFF);
      }
      if (opts.stepIdx !== undefined) {
        mask |= HF_MASK.STEP;
        p.push(opts.stepIdx & 3);
      }
      if (opts.bwIdx !== undefined) {
        mask |= HF_MASK.BW;
        p.push(opts.bwIdx & 3);
      }
      if (opts.open) mask |= HF_MASK.OPEN;
      if (opts.stepDelta !== undefined && opts.stepDelta !== 0) {
        const d = Math.max(-20, Math.min(20, Math.trunc(opts.stepDelta)));
        mask |= HF_MASK.STEP_DELTA;
        p.push(d & 0xFF);
      }
      p[0] = mask;
      const r = await this.ok(MSG.HF_SET, mask === 0 ? [] : p, 1500, timeout);
      const inHf = !!r[0];
      const freqHz = u32le(r, 1) * 10;
      const modeId = r[5] || 2;
      const mode = HF_ID_TO_MODE[modeId] || 'AM';
      const stepIdx = r[6] || 0;
      const bwIdx = r[7] || 0;
      const flags = r[8] || 0;
      const rssiDbm = i16le(r, 9);
      const snr = r[11] || 0;
      const loadingPct = r[12] ?? 255;
      const rxKind = freqHz >= 18000000 ? 2 : (['USB', 'LSB', 'CW'].includes(mode) ? 1 : 0);
      const stepHz = HF_STEPS_TABLE[rxKind][stepIdx % 4];
      const bw = HF_BW_TABLE[rxKind][bwIdx % HF_BW_TABLE[rxKind].length];
      return {
        inHf, freqHz, mode, modeId, stepIdx, stepHz, bwIdx, bw,
        ssbPatch: !!(flags & HF_MASK.FLAG_SSB_PATCH),
        chip1: !!(flags & HF_MASK.FLAG_CHIP1),
        loading: !!(flags & HF_MASK.FLAG_LOADING),
        rssiDbm, snr, loadingPct,
      };
    }

    /** FerriteF `BLE_DARK (0x3A)`: mantiene pantalla y teclado apagados durante control remoto BLE. */
    async bleDark(enable = undefined, timeout = 3500) {
      const payload = enable === undefined ? [] : [enable ? 1 : 0];
      const r = await this.ok(MSG.BLE_DARK, payload, 1500, timeout);
      return { bleDark: !!r[0], screenDark: !!r[1], backlightPct: r[2] || 0 };
    }

    /** FerriteF `SAT_SET (0x3B)`: selección directa de pase satelital, vista y trim Doppler en 1 trama RX-ONLY. */
    async satSet(opts = {}, timeout = 3500) {
      let mask = 0;
      const p = [0];
      if (opts.open) mask |= SAT_MASK.OPEN;
      if (opts.row !== undefined) { mask |= SAT_MASK.ROW; p.push(opts.row & 0xFF); }
      if (opts.view !== undefined) { mask |= SAT_MASK.VIEW; p.push(opts.view & 3); }
      if (opts.trimDelta !== undefined && opts.trimDelta !== 0) {
        const d = Math.max(-50, Math.min(50, Math.trunc(opts.trimDelta)));
        mask |= SAT_MASK.TRIM_DELTA;
        p.push(d & 0xFF);
      }
      if (opts.trimReset) mask |= SAT_MASK.TRIM_RESET;
      if (opts.tp !== undefined) { mask |= SAT_MASK.TP; p.push(opts.tp & 0xFF); }
      p[0] = mask;
      const r = await this.ok(MSG.SAT_SET, mask === 0 ? [] : p, 1500, timeout);
      const [name] = lenStr(r, 19);
      return {
        inSat: !!r[0],
        page: r[1] || 0, // 0=SatList, 1=SatPass, 2=SatPoint
        state: SAT_STATE_NAMES[r[2] || 0] || 'none',
        passes: r[3] || 0,
        sel: r[4] || 0,
        satIdx: r[5] || 0,
        tpIdx: r[6] || 0,
        trimHz: i16le(r, 7) * 10,
        downHz: u32le(r, 9) * 10,
        upHz: u32le(r, 13) * 10,
        toneHz: u16le(r, 17) / 10,
        name,
      };
    }

    /** LINK-15.1: negocia velocidad UART Bluetooth (`9600` o `115200`). */
    async setBaud(rate, timeout = 3000) {
      return this.ok(MSG.BAUD, putU32(rate), 500, timeout);
    }

    async subscribe(mask, gap100ms = 5, renew = false) {
      if (!renew && (mask & SUB.UI)) this.lv.reset();
      return this.ok(MSG.SUBSCRIBE, [mask & 0xFF, gap100ms & 0xFF, renew ? SUB.RENEW : 0]);
    }

    close() {
      this.closed = true;
      if (this.streamWait) {
        clearTimeout(this.streamWait.timer);
        this.streamWait.reject(new Error('Conexión BLE cerrada'));
        this.streamWait = null;
      }
      for (const w of this.waiting.values()) {
        clearTimeout(w.timer);
        if (w.reject) w.reject(new Error('Conexión BLE cerrada'));
      }
      this.waiting.clear();
    }
  }

  window.FerriteLink = Object.freeze({
    PROTOCOL, MAX_PAYLOAD, ANSWER, MSG, CAPS, SCREEN_TARGET, HF_MASK, SAT_MASK,
    HF_MODE_TO_ID, HF_ID_TO_MODE, HF_STEPS_TABLE, HF_BW_TABLE,
    WHAT, TUNE_OP, SLOT_MASK, SLOT_RX_SAFE_MASK, STATE_FLAG,
    KEY_CODES, KEY_ACT, KNOB, SUB, MODES_ALL, POWER_NAMES, LOG_SOURCES,
    BLE_SERVICE_UUID, BLE_CHAR_UUID, BLE_CTRL_SERVICE_UUID, BLE_CTRL_CHAR_UUID,
    BT_BAUD_STD, BT_BAUD_FAST, BLE_CHUNK, BLE_PACE_MS, BLE_PACE_FAST_MS, QUIET_MS,
    RxOnlyFirewallError, RadioError, assertRxOnlySafe,
    crc16, cobsEncode, cobsDecode, buildFrame, parseFrame, Deframer, LiveViewDecoder,
    parseStateRecord, parseChannelRecord, parseZoneRecord, parsePresetRecord,
    parseSatRecord, parseSatInfoRecord, parseWaypointRecord, parseStation, parseMessage, parseLogEntry,
    toMaidenhead, parseUiLine, parseStatusLine, parseUi, mhzStringToHz, stepLabelToHz, bwLabelToKey, parseHfSignal,
    u16le, i16le, u32le, i32le, putU16, putU32, LinkSession, ascii, sleep,
  });
})();
