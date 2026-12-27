'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  AlertCircle,
  Battery,
  Check,
  Clipboard,
  Download,
  HardDrive,
  Network,
  Settings,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';

type Device = 'windows' | 'linux' | 'laptop' | 'android' | 'tablet';
type Issue = 'slow' | 'storage' | 'network' | 'drivers' | 'battery';
type CopyStatus = 'idle' | 'ok' | 'error';

const DEVICES: Array<{ value: Device; label: string; hint: string }> = [
  { value: 'windows', label: 'PC Windows', hint: 'PowerShell + BAT de diagnóstico' },
  { value: 'laptop', label: 'Laptop Windows', hint: 'Guía enfocada en batería y energía' },
  { value: 'linux', label: 'Equipo Linux', hint: 'Bash con confirmaciones' },
  { value: 'android', label: 'Android', hint: 'Guía y consultas ADB' },
  { value: 'tablet', label: 'Tablet Android', hint: 'Ajustes y consultas ADB' },
];
const ISSUES: Array<{ value: Issue; label: string }> = [
  { value: 'slow', label: 'Lentitud' },
  { value: 'storage', label: 'Almacenamiento' },
  { value: 'network', label: 'Red / Wi-Fi' },
  { value: 'drivers', label: 'Drivers / dispositivos' },
  { value: 'battery', label: 'Batería' },
];

interface GeneratedGuide {
  filename: string;
  language: string;
  contents: string;
  steps: string[];
  launcherFilename?: string;
  launcherContents?: string;
}

interface BatteryManagerLike extends EventTarget {
  charging: boolean;
  level: number;
  chargingTime: number;
  dischargingTime: number;
}

interface NetworkInformationLike extends EventTarget {
  type?: string;
  effectiveType?: string;
  downlink?: number;
}

interface NavigatorWithDeviceInfo extends Navigator {
  getBattery?: () => Promise<BatteryManagerLike>;
  connection?: NetworkInformationLike;
}

interface BatteryStatus {
  level: number;
  charging: boolean;
  remainingTime: string;
}

function formatBatteryTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return 'No disponible';
  const totalMinutes = Math.round(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours ? `${hours} h ${minutes} min` : `${minutes} min`;
}

function createWindowsGuide(issue: Issue): GeneratedGuide {
  const steps: Record<Issue, string[]> = {
    slow: ['Revisa el uso de CPU y memoria.', 'Elimina archivos temporales solo después de confirmar.', 'Usa DISM y SFC para comprobar archivos del sistema.'],
    storage: ['Muestra el espacio disponible.', 'Lista temporales de tu perfil.', 'Pide confirmación antes de eliminarlos.'],
    network: ['Vacía la caché DNS.', 'Restablece Winsock y TCP/IP solo tras confirmación.', 'Requiere reiniciar el equipo para completar los cambios.'],
    drivers: ['Abre el Administrador de dispositivos.', 'Revisa manualmente los dispositivos con alertas.', 'Descarga drivers solo desde Windows Update o el sitio del fabricante.'],
    battery: ['Genera un informe de batería de Windows.', 'Muestra la ruta del informe para su revisión.', 'No cambia la configuración de energía automáticamente.'],
  };
  const commands: Record<Issue, string> = {
    slow: `$confirm = Read-Host "Eliminar temporales de usuario y ejecutar DISM/SFC? (S/N)"\nif ($confirm -notmatch '^(S|s)$') { Write-Host "Sin cambios."; exit }\nGet-ChildItem -LiteralPath $env:TEMP -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue\nDISM.exe /Online /Cleanup-Image /RestoreHealth\nsfc.exe /scannow`,
    storage: `$free = Get-PSDrive -Name C\nWrite-Host ("Espacio libre en C: {0:N2} GB" -f ($free.Free / 1GB))\n$confirm = Read-Host "Eliminar archivos temporales de tu perfil? (S/N)"\nif ($confirm -match '^(S|s)$') {\n  Get-ChildItem -LiteralPath $env:TEMP -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue\n}`,
    network: `$confirm = Read-Host "Restablecer Winsock y TCP/IP? Se requiere reiniciar. (S/N)"\nif ($confirm -notmatch '^(S|s)$') { Write-Host "Sin cambios."; exit }\nClear-DnsClientCache\nnetsh winsock reset\nnetsh int ip reset`,
    drivers: `Write-Host "Se abrirá el Administrador de dispositivos para revisión manual."\nStart-Process devmgmt.msc\nWrite-Host "No instales drivers desde sitios de terceros. Usa Windows Update o el fabricante."`,
    battery: `$report = Join-Path $env:USERPROFILE "battery-report.html"\npowercfg /batteryreport /output $report\nWrite-Host "Informe creado en: $report"\nStart-Process $report`,
  };
  const launcherChecks: Record<Issue, string[]> = {
    slow: [
      'echo === Comprobacion DISM (no realiza reparaciones) ===',
      'DISM.exe /Online /Cleanup-Image /CheckHealth',
      'echo === Verificacion de archivos de sistema (solo lectura) ===',
      'sfc.exe /verifyonly',
    ],
    storage: [
      'echo === Espacio libre de la unidad del sistema ===',
      'fsutil volume diskfree %SystemDrive%',
      'echo === Se abrira el Liberador de espacio para que elijas que revisar ===',
      'cleanmgr.exe',
    ],
    network: [
      'echo === Configuracion de red ===',
      'ipconfig.exe /all',
      'echo === Prueba de conectividad con 1.1.1.1 ===',
      'ping.exe -n 4 1.1.1.1',
    ],
    drivers: [
      'echo === Informacion de controladores instalados ===',
      'driverquery.exe /fo table',
      'echo === Se abrira el Administrador de dispositivos ===',
      'start "" devmgmt.msc',
    ],
    battery: [
      'echo === Generando informe de bateria ===',
      'powercfg.exe /batteryreport /output "%USERPROFILE%\\battery-report.html"',
      'if exist "%USERPROFILE%\\battery-report.html" start "" "%USERPROFILE%\\battery-report.html"',
    ],
  };
  const launcherContents = [
    '@echo off',
    'setlocal',
    'title Yosseling - Diagnostico de Windows',
    'echo Este archivo ejecutara comprobaciones de diagnostico seleccionadas.',
    'echo No elimina archivos ni instala software.',
    'echo Revisa los comandos en pantalla antes de continuar.',
    'echo.',
    'choice /C SN /N /M "Deseas iniciar el diagnostico? (S/N): "',
    'if errorlevel 2 goto cancelled',
    'echo.',
    ...launcherChecks[issue],
    'echo.',
    'echo Diagnostico finalizado. Revisa cualquier mensaje anterior.',
    'goto finish',
    ':cancelled',
    'echo Diagnostico cancelado; no se ejecutaron cambios.',
    ':finish',
    'echo.',
    'pause',
    'endlocal',
    '',
  ].join('\r\n');
  const safeIssue = issue;
  return {
    filename: 'yosseling-diagnostico.ps1',
    language: 'powershell',
    contents: `# Yosseling Device Doctor — revisión: ${safeIssue}\n# Lee los comandos antes de continuar. No se ejecuta desde la aplicación.\n${commands[issue]}\n`,
    steps: steps[issue],
    launcherFilename: 'yosseling-diagnostico.bat',
    launcherContents,
  };
}

function createLinuxGuide(issue: Issue): GeneratedGuide {
  const steps: Record<Issue, string[]> = {
    slow: ['Muestra carga y memoria sin detener procesos.', 'Limpia caché de paquetes solo tras confirmación.', 'No termina procesos automáticamente.'],
    storage: ['Muestra espacio disponible.', 'Identifica temporales del usuario.', 'Solicita confirmación antes de borrar.'],
    network: ['Reinicia la caché DNS usando systemd-resolved si está activo.', 'No modifica reglas de firewall.'],
    drivers: ['Muestra la distribución y dispositivos PCI/USB.', 'Revisa drivers con el gestor de tu distribución.'],
    battery: ['Muestra el estado de batería si upower está instalado.', 'No altera perfiles de energía.'],
  };
  const commands: Record<Issue, string> = {
    slow: `#!/usr/bin/env bash\nset -euo pipefail\nuptime\nfree -h\nps -eo pid,comm,%cpu,%mem --sort=-%cpu | head -n 11\nread -r -p "Limpiar caché de paquetes apt? (s/N) " answer\nif [[ "$answer" =~ ^[sS]$ ]] && command -v apt-get >/dev/null 2>&1; then\n  sudo apt-get clean\nfi`,
    storage: `#!/usr/bin/env bash\nset -euo pipefail\ndf -h "$HOME"\nprintf "Tamaño de temporales del usuario: "\ndu -sh "${'${TMPDIR:-/tmp}'}" 2>/dev/null || true\nread -r -p "Limpiar archivos propios de ~/.cache? (s/N) " answer\nif [[ "$answer" =~ ^[sS]$ ]]; then\n  find "$HOME/.cache" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +\nfi`,
    network: `#!/usr/bin/env bash\nset -euo pipefail\nif command -v resolvectl >/dev/null 2>&1; then\n  read -r -p "Vaciar caché DNS de systemd-resolved? (s/N) " answer\n  if [[ "$answer" =~ ^[sS]$ ]]; then sudo resolvectl flush-caches; fi\nelse\n  echo "systemd-resolved no está disponible; no se realizaron cambios."\nfi`,
    drivers: `#!/usr/bin/env bash\nset -euo pipefail\nuname -a\nif command -v lspci >/dev/null 2>&1; then lspci; else echo "Instala pciutils con el gestor oficial de tu distribución para consultar PCI."; fi\nif command -v lsusb >/dev/null 2>&1; then lsusb; fi\necho "Revisa controladores sugeridos en la documentación de tu distribución."`,
    battery: `#!/usr/bin/env bash\nset -euo pipefail\nif command -v upower >/dev/null 2>&1; then\n  upower -e | grep -i battery | while read -r device; do upower -i "$device"; done\nelse\n  echo "Instala upower desde el repositorio oficial de tu distribución para consultar batería."\nfi`,
  };
  return { filename: 'yosseling-diagnostico.sh', language: 'bash', contents: commands[issue], steps: steps[issue] };
}

function createAndroidGuide(issue: Issue): GeneratedGuide {
  const steps: Record<Issue, string[]> = {
    slow: ['Revisa el uso de batería y memoria en Ajustes.', 'Cierra aplicaciones desde el selector del sistema.', 'Reinicia si el problema persiste.'],
    storage: ['Abre Ajustes → Almacenamiento.', 'Revisa archivos grandes y aplicaciones.', 'Elimina solo datos que reconozcas; evita limpiar datos de apps del sistema.'],
    network: ['Activa y desactiva modo avión.', 'Olvida y vuelve a agregar la red Wi-Fi.', 'Restablece ajustes de red solo si conoces las contraseñas guardadas.'],
    drivers: ['Instala actualizaciones del sistema desde Ajustes.', 'Android no ofrece gestión universal de drivers vía ADB.', 'Contacta al fabricante para fallos de hardware.'],
    battery: ['Revisa consumo por aplicación en Ajustes → Batería.', 'Desactiva funciones que no uses.', 'Comprueba el estado físico de la batería con soporte técnico.'],
  };
  const adb = issue === 'storage'
    ? 'adb shell df -h /data\n# Revisa almacenamiento desde Ajustes > Almacenamiento.'
    : issue === 'network'
      ? 'adb shell dumpsys wifi\n# Para cambiar la red, usa Ajustes > Red e Internet.'
      : issue === 'battery'
        ? 'adb shell dumpsys battery\n# Consulta consumo por aplicación en Ajustes > Batería.'
        : 'adb shell dumpsys meminfo\n# Revisa aplicaciones desde Ajustes > Aplicaciones.';
  return {
    filename: 'yosseling-diagnostico-android.txt',
    language: 'text',
    contents: `Guía Android — ${issue}\n${adb}\n\nLos comandos son de consulta. No ejecutes comandos ADB de origen desconocido.`,
    steps: steps[issue],
  };
}

function subscribeOnline(notify: () => void) {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
}

function subscribeNetwork(notify: () => void) {
  const connection = (navigator as NavigatorWithDeviceInfo).connection;
  connection?.addEventListener?.('change', notify);
  return () => connection?.removeEventListener?.('change', notify);
}

function networkDescription() {
  const connection = (navigator as NavigatorWithDeviceInfo).connection;
  const details = [connection?.type, connection?.effectiveType].filter(Boolean);
  return details.length ? details.join(' · ') : 'Tipo de red no disponible';
}

export function DeviceDoctor() {
  const [device, setDevice] = useState<Device>(() => Capacitor.getPlatform() === 'android' ? 'android' : 'windows');
  const [issue, setIssue] = useState<Issue>('slow');
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle');
  const [battery, setBattery] = useState<BatteryStatus | null>(null);
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => false);
  const networkType = useSyncExternalStore(subscribeNetwork, networkDescription, () => 'Información de red no disponible');
  const [settingsMessage, setSettingsMessage] = useState('');
  const [isNative] = useState(() => Capacitor.isNativePlatform());
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const guide = useMemo(
    () => device === 'linux' ? createLinuxGuide(issue) : device === 'android' || device === 'tablet' ? createAndroidGuide(issue) : createWindowsGuide(issue),
    [device, issue],
  );
  const selectedDeviceHint = DEVICES.find((item) => item.value === device)?.hint ?? '';

  useEffect(() => {
    const navigatorWithInfo = navigator as NavigatorWithDeviceInfo;
    let batteryManager: BatteryManagerLike | null = null;
    let disposed = false;
    const updateBattery = () => {
      if (!batteryManager) return;
      setBattery({
        level: Math.round(batteryManager.level * 100),
        charging: batteryManager.charging,
        remainingTime: formatBatteryTime(
          batteryManager.charging ? batteryManager.chargingTime : batteryManager.dischargingTime,
        ),
      });
    };
    if (navigatorWithInfo.getBattery) {
      void navigatorWithInfo.getBattery().then((manager) => {
        if (disposed) return;
        batteryManager = manager;
        updateBattery();
        manager.addEventListener('chargingchange', updateBattery);
        manager.addEventListener('levelchange', updateBattery);
        manager.addEventListener('chargingtimechange', updateBattery);
        manager.addEventListener('dischargingtimechange', updateBattery);
      }).catch((batteryError: unknown) => {
        console.info('[DeviceDoctor] Battery status is unavailable:', batteryError);
      });
    }

    return () => {
      disposed = true;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (batteryManager) {
        batteryManager.removeEventListener('chargingchange', updateBattery);
        batteryManager.removeEventListener('levelchange', updateBattery);
        batteryManager.removeEventListener('chargingtimechange', updateBattery);
        batteryManager.removeEventListener('dischargingtimechange', updateBattery);
      }
    };
  }, []);

  const resetCopyStatus = () => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCopyStatus('idle');
  };

  const openOptimizer = () => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('yosseling:navigate-tool', { detail: 'optimizer' }));
  };

  const openSystemSettings = (settingsPage: 'general' | 'app') => {
    if (typeof window === 'undefined') return;
    const platform = Capacitor.getPlatform();
    if (platform === 'android') {
      const intent = settingsPage === 'app'
        ? 'intent://settings#Intent;action=android.settings.APPLICATION_DETAILS_SETTINGS;data=package:com.yosseling.app;end'
        : 'intent://settings#Intent;action=android.settings.SETTINGS;end';
      window.location.assign(intent);
      return;
    }
    if (platform === 'ios') {
      window.location.assign('app-settings:');
      return;
    }
    setSettingsMessage('Por seguridad, el navegador no puede abrir los ajustes del dispositivo. Usa la aplicación de Configuración del sistema.');
  };

  const copy = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      setCopyStatus('error');
      return;
    }
    try {
      await navigator.clipboard.writeText(guide.contents);
      setCopyStatus('ok');
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => {
        setCopyStatus('idle');
        copyTimerRef.current = null;
      }, 1800);
    } catch (copyError) {
      console.warn('[DeviceDoctor] Could not copy guide:', copyError);
      setCopyStatus('error');
    }
  };

  const downloadFile = (contents: string, filename: string) => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const blob = new Blob([contents], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const downloadLauncher = () => {
    if (!guide.launcherContents || !guide.launcherFilename) return;
    downloadFile(guide.launcherContents, guide.launcherFilename);
  };

  return (
    <section className="space-y-5">
      <div className="tools-hero">
        <div className="flex flex-wrap items-start gap-4">
          <span className="tools-hero-icon" aria-hidden="true">
            <Wrench size={22} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="tools-eyebrow">Herramientas · Diagnóstico</p>
            <h2 className="mt-1 text-lg font-semibold tracking-tight text-white">Doctor de dispositivos</h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-white/55">
              Descarga una guía o un diagnóstico interactivo para ejecutar y revisar en tu equipo. Yosseling nunca ejecuta archivos en tu dispositivo.
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <span className="tools-chip" data-tone="green"><Battery size={12} /> Batería y red en vivo</span>
              <span className="tools-chip" data-tone="amber"><ShieldCheck size={12} /> Comandos con confirmación</span>
              <span className="tools-chip" data-tone="purple"><HardDrive size={12} /> Windows · Linux · Android</span>
            </div>
          </div>
          <button
            type="button"
            onClick={openOptimizer}
            className="pressable inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-purple-300/25 bg-purple-400/10 px-3 py-2 text-xs font-medium text-purple-100 transition-colors hover:bg-purple-400/20"
          >
            <Sparkles size={14} /> Abrir Optimizador
          </button>
        </div>
      </div>

      <div className="tools-card grid gap-3 p-4 sm:grid-cols-2" data-accent="amber">
        <label className="space-y-1.5 text-xs font-medium text-white/65">
          <span>Dispositivo</span>
          <select
            value={device}
            onChange={(event) => {
              setDevice(event.target.value as Device);
              resetCopyStatus();
            }}
            className="tools-input px-3 py-2 text-sm"
          >
            {DEVICES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
          <span className="block text-[11px] font-normal text-white/35">{selectedDeviceHint}</span>
        </label>
        <label className="space-y-1.5 text-xs font-medium text-white/65">
          <span>Tipo de falla</span>
          <select
            value={issue}
            onChange={(event) => {
              setIssue(event.target.value as Issue);
              resetCopyStatus();
            }}
            className="tools-input px-3 py-2 text-sm"
          >
            {ISSUES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
          <span className="block text-[11px] font-normal text-white/35">Se ajustan los pasos, comandos y avisos de seguridad.</span>
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="tools-card p-4" data-accent="green">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <Battery size={16} className="text-green-200" /> Batería
            </div>
            <span className="tools-chip" data-tone="green">
              {battery ? `${battery.level}%` : 'Sin lectura'}
            </span>
          </div>
          {battery ? (
            <div className="mt-2 text-xs text-white/65">
              <p>{battery.charging ? 'Cargando' : 'Con batería'}</p>
              <p className="mt-1 text-white/45">Tiempo {battery.charging ? 'hasta carga' : 'restante'}: {battery.remainingTime}</p>
              <div
                className="tools-progress mt-3"
                role="progressbar"
                aria-label="Nivel de batería"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={battery.level}
              >
                <span style={{ width: `${Math.max(0, Math.min(100, battery.level))}%` }} />
              </div>
            </div>
          ) : (
            <p className="mt-2 text-xs leading-relaxed text-white/50">La lectura exacta de batería no está disponible en este navegador o dispositivo.</p>
          )}
        </div>
        <div className="tools-card p-4" data-accent="cyan">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium text-white">
              <Network size={16} className="text-cyan-200" /> Conexión
            </div>
            <span className="tools-chip" data-tone={online ? 'green' : 'red'}>
              {online ? 'En línea' : 'Sin conexión'}
            </span>
          </div>
          <p className={`mt-2 text-xs ${online ? 'text-green-200' : 'text-red-200'}`}>{online ? 'Internet disponible' : 'Sin conexión'}</p>
          <p className="mt-1 text-xs text-white/45">{networkType}</p>
        </div>
      </div>

      <div className="tools-card p-4" data-accent="purple">
        <h3 className="flex items-center gap-2 text-sm font-medium text-white"><Settings size={15} className="text-purple-200" /> Ajustes del dispositivo</h3>
        <p className="mt-1 text-xs leading-relaxed text-white/50">Los permisos de cámara y micrófono se solicitan al activar esas funciones.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => openSystemSettings('general')} className="pressable rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white/75 transition-colors hover:bg-white/10">
            Ajustes del sistema
          </button>
          {isNative && (
            <button type="button" onClick={() => openSystemSettings('app')} className="pressable rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white/75 transition-colors hover:bg-white/10">
              Permisos de Yosseling
            </button>
          )}
        </div>
        {settingsMessage && (
          <p role="status" className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-amber-100/80">
            <AlertCircle size={13} className="mt-px shrink-0" /> {settingsMessage}
          </p>
        )}
      </div>

      <div className="tools-card p-4" data-accent="amber">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-medium text-white"><HardDrive size={15} className="text-amber-200" /> Pasos de diagnóstico</h3>
          <span className="tools-chip" data-tone="amber">{guide.steps.length} pasos</span>
        </div>
        <ol className="mt-3 space-y-1.5 text-xs text-white/70">
          {guide.steps.map((step, index) => (
            <li key={step} className="flex items-start gap-2 leading-relaxed">
              <span className="mt-px inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-amber-300/20 bg-amber-400/10 text-[10px] font-semibold text-amber-100">
                {index + 1}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        <p className="mt-3 flex items-start gap-1.5 border-t border-white/[0.06] pt-3 text-[11px] leading-relaxed text-amber-100/75">
          <ShieldCheck size={13} className="mt-px shrink-0" />
          <span>
            {guide.launcherContents
              ? 'El archivo BAT solicita confirmación y ejecuta comprobaciones; no borra archivos ni instala software. Revisa su contenido antes de abrirlo.'
              : 'Revisa los comandos antes de ejecutarlos; algunas acciones requieren confirmación y permisos del sistema.'}
          </span>
        </p>
      </div>

      <div className="tools-code">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-2">
          <span className="font-mono text-xs text-white/65">{guide.filename}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void copy()}
              className="pressable inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-white/65 transition-colors hover:bg-white/10 hover:text-white"
            >
              {copyStatus === 'ok' ? <Check size={13} className="text-green-200" /> : <Clipboard size={13} />}
              {copyStatus === 'ok' ? 'Copiado' : 'Copiar'}
            </button>
            <button
              type="button"
              onClick={() => downloadFile(guide.contents, guide.filename)}
              className="pressable inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-white/65 transition-colors hover:bg-white/10 hover:text-white"
            >
              <Download size={13} /> Descargar
            </button>
          </div>
        </div>
        {copyStatus === 'error' && (
          <p role="alert" className="flex items-start gap-1.5 border-b border-red-300/10 bg-red-400/[0.06] px-3 py-2 text-[11px] leading-relaxed text-red-100">
            <AlertCircle size={13} className="mt-px shrink-0" />
            No se pudo copiar automáticamente. Selecciona el texto del bloque y cópialo con Ctrl+C, o usa «Descargar».
          </p>
        )}
        <pre className="max-h-80 overflow-auto p-4 text-xs leading-relaxed text-green-100/80"><code>{guide.contents}</code></pre>
      </div>

      {guide.launcherContents && guide.launcherFilename && (
        <div className="tools-code">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-3 py-2">
            <span className="font-mono text-xs text-white/65">{guide.launcherFilename} · diagnóstico interactivo</span>
            <button
              type="button"
              onClick={downloadLauncher}
              className="pressable inline-flex items-center gap-1 rounded-md border border-amber-300/20 bg-amber-400/10 px-2 py-1 text-xs text-amber-100/85 transition-colors hover:bg-amber-400/20"
            >
              <Download size={13} /> Descargar para Windows
            </button>
          </div>
          <pre className="max-h-64 overflow-auto p-4 text-xs leading-relaxed text-amber-100/75"><code>{guide.launcherContents}</code></pre>
        </div>
      )}
    </section>
  );
}
