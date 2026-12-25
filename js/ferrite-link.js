/* FICO TUNE — Ferrite Link Protocol v1 (Suite Completa + Protección RX-ONLY por defecto)
 * Verificado byte a byte contra ferrite-core/src/link.rs, liveview.rs, sat/wire.rs y ferrite-app/src/link/*.rs (FICO 0.9.8).
 * Bloqueados de forma permanente por seguridad: Remote PTT (KEY 0x80 / >=24), REBOOT, STOCK_RESTORE,
 * DATA_WRITE, WRITE/WRITE_MANY de canales/ajustes/calibración, DELETE y CMD.
 * Acciones APRS TX explícitas (BEACON 0x36, MSG_SEND 0x54) requieren desbloqueo explícito del usuario (txUnlocked=true).
 */
(() => {
  'use strict';

  const PROTOCOL = 1;
  const MAX_PAYLOAD = 240;
  const ANSWER = 0x80;

  const MSG = Object.freeze({
    HELLO: 0x01,
    INFO: 0x02,
    AUTH: 0x04,
    READ: 0x10,
    USED: 0x15,
    SLOT: 0x16,
    READ_MANY: 0x17,
    KEY: 0x30,
    MORE: 0x32,
    UI: 0x33,
    STATE: 0x34,
    TUNE: 0x35,
    BEACON: 0x36,
    PHONE_POS: 0x37,
    LOG_READ: 0x40,
    SUBSCRIBE: 0x50,
    EVENT: 0x51,
    HEARD: 0x52,
    MSGS: 0x53,
    MSG_SEND: 0x54,
    MSG_STOP: 0x55,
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

  const STATE_FLAG = Object.freeze({
    RADIO_TX: 1, RADIO_DRY: 2, RADIO_LOCKED: 4, RADIO_BAT_LOW: 8,
    ON_CHANNEL: 1, SCANNING: 2, OPEN: 4, TRANSMITTING: 8, APRS: 16, BROADCAST: 32, MUTED: 64, OFF: 128,
    NO_SIGNAL: -32768, NO_POS: 2147483647, NONE: 0xFFFF, LOCAL: 0xFFFE,
  });

  const SAFE_OUT_TYPES = new Set([
    MSG.HELLO, MSG.INFO, MSG.AUTH, MSG.READ, MSG.USED, MSG.SLOT, MSG.READ_MANY,
    MSG.KEY, MSG.MORE, MSG.UI, MSG.STATE, MSG.TUNE, MSG.PHONE_POS, MSG.LOG_READ,
    MSG.SUBSCRIBE, MSG.HEARD, MSG.MSGS, MSG.MSG_STOP, MSG.CLOCK,
  ]);

  const EXPLICIT_TX_TYPES = new Set([MSG.BEACON, MSG.MSG_SEND]);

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
  const BLE_CHUNK = 20;
  const BLE_PACE_MS = 25;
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
      super(`Bloqueado por seguridad: ${detail}`);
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

  function assertAllowedOut(ty, payload, allowExplicitTx = false) {
    if (EXPLICIT_TX_TYPES.has(ty)) {
      if (!allowExplicitTx) {
        throw new RxOnlyFirewallError(`TX APRS (0x${ty.toString(16)}) bloqueado mientras RX-ONLY esté activo`);
      }
      return;
    }
    if (!SAFE_OUT_TYPES.has(ty)) {
      throw new RxOnlyFirewallError(`mensaje 0x${(ty & 0xFF).toString(16).padStart(2, '0')} prohibido`);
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
        if (act === KEY_ACT.LONG && k === KEY_CODES['9']) throw new RxOnlyFirewallError('guardado implícito bloqueado');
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

  function buildFrame(ty, seq, payload = [], skipFirewall = false, allowExplicitTx = false) {
    if (!skipFirewall) assertAllowedOut(ty, payload, allowExplicitTx);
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
      gpsState: b[o + 6], // 0 off, 1 searching, 2 fix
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
    if (w & 0x8000) {
      const code = (w & 0x3FFF).toString(8).padStart(3, '0');
      return `D${code}${w & 0x4000 ? 'I' : 'N'}`;
    }
    return `${(w / 10).toFixed(1)} Hz`;
  }

  function parseChannelRecord(idx, b) {
    if (b.length < 36) return null;
    const num = u16le(b, 0);
    const zone = u16le(b, 2);
    const freqHz = u32le(b, 4) * 10;
    const name = cstr(b, 8, 16);
    const modeId = b[24];
    const narrow = !!b[25];
    const rxTone = u16le(b, 26);
    const txTone = u16le(b, 28);
    const offsetHz = i32le(b, 30) * 10;
    const power = b[34];
    const flags = b.length > 39 ? b[39] : 0;
    const effMode = (modeId === 0 && narrow) ? 'NFM' : (MODES_ALL[modeId] || 'FM');
    return {
      idx, num, zone, freqHz, name,
      mode: effMode, modeId,
      rxTone: formatToneWord(rxTone),
      txTone: formatToneWord(txTone),
      offsetHz,
      power: POWER_NAMES[power] || 'LOW',
      skip: !!(flags & 1),
      aprs: !!(flags & 2),
      rxOnly: !!(flags & 4),
      priority: !!(flags & 0x80),
      isHf: freqHz < 18000000,
    };
  }

  function parseZoneRecord(idx, b) {
    if (b.length < 16) return null;
    return {
      idx,
      name: cstr(b, 0, 16) || `Zona ${idx + 1}`,
      scanAll: !!b[16],
      shown: b.length > 17 ? !!b[17] : true,
      byDistance: b.length > 18 ? !!b[18] : false,
    };
  }

  function parsePresetRecord(idx, b) {
    if (b.length < 23) return null;
    return {
      idx,
      name: cstr(b, 0, 12) || `Rango ${idx + 1}`,
      startHz: u32le(b, 12) * 10,
      endHz: u32le(b, 16) * 10,
      stepIdx: b[20],
      mode: MODES_ALL[b[21]] || 'FM',
    };
  }

  function parseSatRecord(idx, b) {
    if (b.length < 152) return null;
    const status = SAT_STATUS[b[0]] || 'Desconocido';
    const flags = b[1];
    const ntp = Math.min(5, b[2]);
    const norad = u32le(b, 4);
    const name = cstr(b, 8, 16);
    const epoch = u32le(b, 24);
    const tps = [];
    for (let k = 0; k < ntp; k++) {
      const o = 72 + 16 * k;
      tps.push({
        upHz: u32le(b, o) * 10,
        downHz: u32le(b, o + 4) * 10,
        toneHz: u16le(b, o + 8) / 10,
        armHz: u16le(b, o + 10) / 10,
        kind: SAT_TP_KIND[b[o + 12]] || 'Voz',
      });
    }
    return { idx, status, halfDuplex: !!(flags & 1), uhfOnly: !!(flags & 2), norad, name, epoch, tps };
  }

  function parseSatInfoRecord(b) {
    if (b.length < 12) return null;
    const d = i16le(b, 0);
    return {
      declDeg: d === 0x7FFF ? null : d / 10,
      stampUtc: u32le(b, 4),
      writtenUtc: u32le(b, 8),
    };
  }

  function parseWaypointRecord(idx, b) {
    if (b.length < 25) return null;
    return {
      idx,
      name: cstr(b, 0, 16),
      lat: i32le(b, 16) / 1e7,
      lon: i32le(b, 20) / 1e7,
      source: WP_SOURCES[b[24]] || 'Otro',
    };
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
    const inbound = !!b[o++];
    const stateCode = b[o++];
    const tries = b[o++];
    const agoS = u32le(b, o); o += 4;
    let peer, text;
    [peer, o] = lenStr(b, o);
    [text, o] = lenStr(b, o);
    return [{ inbound, stateCode, state: MSG_STATES[stateCode] || String(stateCode), tries, agoS, peer, text }, o];
  }

  function parseLogEntry(b, o) {
    const seq = u32le(b, o);
    const agoS = u32le(b, o + 4);
    const srcId = b[o + 8];
    const slot = b[o + 9];
    const flags = b[o + 10];
    const freqHz = u32le(b, o + 11) * 10;
    const id = u32le(b, o + 15);
    o += 23;
    let lat = null, lon = null;
    if (flags & 2) { lat = i32le(b, o) / 1e7; lon = i32le(b, o + 4) / 1e7; o += 8; }
    let name, text;
    [name, o] = lenStr(b, o);
    [text, o] = lenStr(b, o);
    return [{
      seq, agoS,
      source: LOG_SOURCES[srcId] || `#${srcId}`,
      slot: slot < 3 ? 'ABC'[slot] : 'HF',
      unread: !!(flags & 1),
      freqHz, id, lat, lon, name, text,
    }, o];
  }

  /** Calcula Maidenhead Grid Locator (6 caracteres, p.ej. GF15pp). */
  function toMaidenhead(lat, lon) {
    if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) return '—';
    const x = lon + 180, y = lat + 90;
    const A = 65, a = 97;
    const f1 = Math.floor(x / 20), f2 = Math.floor(y / 10);
    const s1 = Math.floor((x % 20) / 2), s2 = Math.floor(y % 10);
    const u1 = Math.floor(((x % 2) / 2) * 24), u2 = Math.floor((y % 1) * 24);
    return String.fromCharCode(A + f1, A + f2) + s1 + s2 + String.fromCharCode(a + u1, a + u2);
  }

  // ---- UI Readback & HF/Sat/Tools Parser ----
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

  function parseUi(textIn) {
    const ui = {
      lines: textIn.split('\n').filter(Boolean),
      cards: [], rows: [], hints: [], screen: null, hf: null, state: null, bar: null,
      sat: null, pass: null, scope: null, counter: null, tsearch: null, sstv: null, gps: null, pos: null, near: null,
      toast: null, popup: null, other: [],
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

  /** Sesión Link serializada con soporte completo de Ferrite v1 (UI, STATE, SLOT, TUNE, READ_MANY, APRS, CLOCK, PHONE_POS, LOG). */
  class LinkSession {
    constructor(port) {
      this.port = port;
      this.seq = 0;
      this.waiting = new Map();
      this.deframer = new Deframer();
      this.chain = Promise.resolve();
      this.sentAt = -Infinity;
      this.lv = new LiveViewDecoder();
      this.stateCache = null;

      this.onLiveUi = null;
      this.onLiveState = null;
      this.onHeardEvent = null;
      this.onMsgEvent = null;
      this.onLogEvent = null;
      this.onNeedResubscribe = null;
      port.onData = (u8) => this._onData(u8);
    }

    _onData(u8) {
      for (const f of this.deframer.push(u8)) {
        if (f.ty === MSG.EVENT) { this._handleEvent(f.payload); continue; }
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
      const kind = p[0];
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

    _send(ty, payload = [], timeout = 6000, allowExplicitTx = false) {
      assertAllowedOut(ty, payload, allowExplicitTx);
      this.seq = (this.seq + 1) & 0xFF;
      const seq = this.seq;
      const f = buildFrame(ty, seq, payload, false, allowExplicitTx);
      const now = Date.now();
      const wire = (now - this.sentAt >= QUIET_MS) ? Uint8Array.from([0x00, ...f]) : f;
      this.sentAt = now;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this.waiting.delete(seq);
          reject(new Error(`Tiempo agotado BLE (0x${ty.toString(16)})`));
        }, timeout);
        this.waiting.set(seq, { ty, resolve, timer });
        this.port.write(wire).catch((err) => {
          this.waiting.delete(seq);
          clearTimeout(timer);
          reject(err);
        });
      });
    }

    ask(ty, payload = [], timeout = 6000, allowExplicitTx = false) {
      const run = () => this._send(ty, payload, timeout, allowExplicitTx);
      const p = this.chain.then(run, run);
      this.chain = p.catch(() => {});
      return p;
    }

    async ok(ty, payload = [], busyMs = 3500, allowExplicitTx = false) {
      const deadline = Date.now() + busyMs;
      for (;;) {
        const { status, rest } = await this.ask(ty, payload, 6000, allowExplicitTx);
        if (status === 0) return rest;
        if (status !== 7 || Date.now() > deadline) throw new RadioError(status, rest);
        await sleep(70);
      }
    }

    async hello(clientName = 'FicoTune') {
      this.lv.reset();
      const r = await this.ok(MSG.HELLO, [PROTOCOL, 0, 0, 0, 0, 0, 0, 0, 0, ...ascii(clientName)]);
      if (r[0] !== PROTOCOL) throw new Error(`Protocolo Ferrite incompatible (radio=${r[0]}, app=${PROTOCOL})`);
      const [version, bIdx] = lenStr(r, 3);
      const bByte = r.length > bIdx ? r[bIdx] : 0;
      const caps = r.length > bIdx + 1 ? r[bIdx + 1] : 0;
      return { protocol: r[0], maxPayload: r[1], mayGo: !!r[2], version, build: BUILDS[bByte & 0x7F] || 'unknown', caps };
    }

    async auth(pin) {
      const clean = String(pin || '').trim();
      if (!/^\d{4,6}$/.test(clean)) throw new Error('El PIN debe tener entre 4 y 6 dígitos');
      await this.ok(MSG.AUTH, ascii(clean), 0);
    }

    async info() {
      const r = await this.ok(MSG.INFO);
      const [version, i] = lenStr(r, 0);
      const channels = u16le(r, i);
      const zones = u16le(r, i + 2);
      const presets = r[i + 4];
      const region = r[i + 7];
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

    async readRecord(what, idx = 0) {
      const out = [];
      for (;;) {
        const a = await this.ok(MSG.READ, [what, ...putU16(idx), ...putU16(out.length), 180]);
        const total = u16le(a, 0);
        out.push(...a.slice(2));
        if (out.length >= total || a.length <= 2) return out;
      }
    }

    async readMany(what, first = 0, count = 256, maxItems = 120) {
      const out = [];
      let cur = first;
      const end = first + count;
      while (cur < end && out.length < maxItems) {
        const a = await this.ok(MSG.READ_MANY, [what, ...putU16(cur), ...putU16(Math.min(end - cur, 0xFFFF))]);
        const nxt = u16le(a, 0);
        let o = 2;
        while (o + 3 <= a.length) {
          const i = u16le(a, o);
          const len = a[o + 2];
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
        while (o < a.length) {
          const [st, nextO] = parseStation(a, o);
          list.push(st);
          o = nextO; added++;
        }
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
        while (o < a.length) {
          const [m, nextO] = parseMessage(a, o);
          list.push(m);
          o = nextO; added++;
        }
        from += added;
        if (!added || from >= total) break;
      }
      return list;
    }

    async sendAprsMessage(toCall, text, allowExplicitTx = false) {
      const toB = ascii(String(toCall || '').trim().toUpperCase());
      const txB = ascii(String(text || '').trim());
      return this.ok(MSG.MSG_SEND, [toB.length, ...toB, txB.length, ...txB], 3500, allowExplicitTx);
    }

    async stopAprsMessage(toCall, text) {
      const toB = ascii(String(toCall || '').trim().toUpperCase());
      const txB = ascii(String(text || '').trim());
      return this.ok(MSG.MSG_STOP, [toB.length, ...toB, txB.length, ...txB]);
    }

    async sendBeacon(allowExplicitTx = false) {
      return this.ok(MSG.BEACON, [], 3500, allowExplicitTx);
    }

    async readLog(maxEntries = 30) {
      const out = [];
      let before = 0xFFFFFFFF;
      while (out.length < maxEntries) {
        const a = await this.ok(MSG.LOG_READ, [...putU32(before), Math.min(20, maxEntries - out.length)]);
        const n = a[6] || 0;
        let o = 7;
        for (let k = 0; k < n && o < a.length; k++) {
          const [e, nextO] = parseLogEntry(a, o);
          out.push(e);
          before = e.seq;
          o = nextO;
        }
        if (n === 0) break;
      }
      return out;
    }

    async clockRead() {
      const a = await this.ok(MSG.CLOCK);
      return { utc: u32le(a, 0), source: a[4] || 0 }; // 0 none, 1 GPS, 2 manual/link
    }

    async clockSet(utcSec) {
      const a = await this.ok(MSG.CLOCK, putU32(Math.floor(utcSec)));
      return { utc: u32le(a, 0), source: a[4] || 0 };
    }

    async sendPhonePos(lat, lon, altM = null, accM = 15, ageS = 0) {
      const latI = Math.round(lat * 1e7);
      const lonI = Math.round(lon * 1e7);
      const altI = altM === null || !Number.isFinite(altM) ? 0x7FFF : Math.max(-32000, Math.min(32000, Math.round(altM)));
      const p = [
        ...putU32(latI >>> 0),
        ...putU32(lonI >>> 0),
        ...putU16(altI & 0xFFFF),
        ...putU16(Math.min(65535, Math.max(0, Math.round(accM)))),
        ...putU16(Math.min(65535, Math.max(0, Math.round(ageS)))),
      ];
      return this.ok(MSG.PHONE_POS, p);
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

    async ui() { return parseUi(await this.uiText(0)); }
    async radioInfoText() { return this.uiText(4); }

    async subscribe(mask, gap100ms = 5, renew = false) {
      if (!renew && (mask & SUB.UI)) this.lv.reset();
      return this.ok(MSG.SUBSCRIBE, [mask & 0xFF, gap100ms & 0xFF, renew ? SUB.RENEW : 0]);
    }

    close() {
      for (const w of this.waiting.values()) clearTimeout(w.timer);
      this.waiting.clear();
    }
  }

  window.FerriteLink = Object.freeze({
    PROTOCOL, MAX_PAYLOAD, ANSWER, MSG, WHAT, TUNE_OP, SLOT_MASK, STATE_FLAG,
    KEY_CODES, KEY_ACT, KNOB, SUB, MODES_ALL, POWER_NAMES, LOG_SOURCES,
    BLE_SERVICE_UUID, BLE_CHAR_UUID, BLE_CHUNK, BLE_PACE_MS, QUIET_MS,
    RxOnlyFirewallError, RadioError, assertAllowedOut,
    crc16, cobsEncode, cobsDecode, buildFrame, parseFrame, Deframer, LiveViewDecoder,
    parseStateRecord, parseChannelRecord, parseZoneRecord, parsePresetRecord,
    parseSatRecord, parseSatInfoRecord, parseWaypointRecord, parseStation, parseMessage, parseLogEntry,
    toMaidenhead, parseUiLine, parseUi, mhzStringToHz, stepLabelToHz, bwLabelToKey, parseHfSignal,
    u16le, i16le, u32le, i32le, putU16, putU32, LinkSession, ascii, sleep,
  });
})();
