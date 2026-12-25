# FICO TUNE · Deep Glass / Studio v1.1

**Concepto y diseño:** Federico «Fico» Frones — CX0048 (SWL), San José de Mayo, Uruguay  
**Equipo objetivo:** Radtel RT-950 Pro con firmware **Ferrite / FICO 0.9.8** (enlace Bluetooth BLE GATT `0xFFE0` / `0xFFE1`, protocolo v1 COBS + CRC-16/CCITT-FALSE, **RX ONLY**).

---

## Estructura del paquete

- `referencia/FicoTune_Codex/` — Paquete original intacto (baseline visual 1.0, `AGENTS.md`, SVGs canónicos y capturas de referencia).
- `app/` — Aplicación **FICO TUNE v1.1** lista para navegador, PWA, **Bluefy (iPhone 15)** y empaquetado nativo **Capacitor (iOS CoreBluetooth + Android APK)**:
  - `app/index.html` — Carcasa, CSS canónico 1.0 intacto + capa móvil/iPhone reversible (`#mobile-layer`) y dial con luz cenital fija.
  - `app/js/ferrite-link.js` — Protocolo Ferrite Link v1 (`PROTOCOL = 1`), COBS, CRC-16 LE, decodificador **Live View** (`DICT_VERSION = 1`, FNV-1a-16) y **Firewall estricto RX-ONLY** (bloquea por construcción `PTT 0x80`, `BEACON`, `MSG_SEND`, `WRITE*`, `DATA_WRITE`, `REBOOT`, `CMD` y guardado en flash).
  - `app/js/transport.js` — Adaptadores `CapacitorBlePort` (CoreBluetooth iOS / GATT Android), `WebBlePort` (Chrome / Bluefy iPhone 15) y `SimFerritePort` (simulador Ferrite 0.9.8 de extremo a extremo sobre tramas COBS+CRC16 en fragmentos de 20 bytes).
  - `app/js/app.js` — Lógica del dial, contrarrotación óptica de la cavidad, entrada directa en MHz/kHz (soporta punto y coma decimal de iOS), balística del S-meter por `dt` y lectura real sin inventar dBm.
  - `app/manifest.webmanifest`, `app/sw.js`, `app/icons/` — Manifiesto PWA, caché offline e iconos derivados del dial canónico.
- `capturas/` — Capturas verificadas a 3× sobre viewport de **iPhone 15 (390 × 844 px)** y comparativa óptica Antes/Después.
- `capacitor.config.json` y `package.json` — Configuración lista para generar proyecto nativo **Xcode (iOS `.ipa`)** y **Android Studio (`.apk`)**.

---

## Cómo usarla hoy en tu iPhone 15 y en Android

### 1. En iPhone 15 hoy mismo (sin Mac ni Xcode) — vía **Bluefy**
Apple bloquea Web Bluetooth dentro de Safari y en PWAs de iOS, pero permite navegadores con puente `CoreBluetooth`:
1. Instala **Bluefy – Web BLE Browser** (gratis en App Store).
2. Sirve la carpeta `app/` por HTTPS (por ejemplo GitHub Pages, Cloudflare Pages o túnel local HTTPS).
3. En la radio activa Bluetooth (`MENU 0 9 2 1`).
4. En FICO TUNE toca **`● DEMO` → `CONECTAR BLE`** y elige tu RT-950 Pro (`walkie-talkie`).

*(Para usar el modo **DEMO offline** a pantalla completa en iPhone 15 sin Bluetooth, ábrela en Safari → Compartir → **Añadir a pantalla de inicio**).*

### 2. En Samsung A05 / A21s (Android)
- Ábrela en **Chrome para Android** (sobre HTTPS o `adb reverse tcp:8080 tcp:8080` → `http://localhost:8080`) e instálala como PWA, o genera el `.apk` con Capacitor (`npm install && npx cap add android && npx cap sync`).

### 3. Versión nativa definitiva para iPhone 15 (`.ipa` CoreBluetooth) + Android (`.apk`)
La carpeta ya incluye `capacitor.config.json` y detección automática de `@capacitor-community/bluetooth-le`:
```bash
npm install
npx cap add ios
npx cap add android
npx cap sync
```
> Nota: Para compilar y firmar el `.ipa` de iOS para tu iPhone 15, Apple exige **Xcode en macOS** (o GitHub Actions `macos-latest` + AltStore/SideStore/TestFlight). Los archivos `.apk` son exclusivos de Android y no pueden instalarse en iOS.
