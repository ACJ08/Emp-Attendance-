import { useState, useEffect, useCallback, useMemo } from "react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer
} from "recharts";
import {
  Clock, MapPin, Fingerprint, LogOut, LogIn, Users, Calendar, FileText,
  Settings, ChevronRight, Bell, Search, TrendingUp, AlertCircle, CheckCircle2,
  XCircle, Timer, Sun, BarChart2, Download, Filter, ChevronDown, Activity,
  Wifi, Plus, Pencil, Trash2, Eye, CheckCheck, X, UserCheck, UserX,
  ThumbsUp, ThumbsDown, RefreshCw, ChevronUp, ExternalLink, Navigation,
  ShieldCheck, ShieldAlert, Info
} from "lucide-react";
import { toast, Toaster } from "sonner";

// ─── Types ───────────────────────────────────────────────────────────────────

type Role = "admin" | "employee";
type AttendanceStatus = "Early" | "On Time" | "Late" | "Absent" | "Holiday" | "On Leave";
type OTStatus = "Pending" | "Approved" | "Rejected";
type EmpStatus = "Active" | "Inactive";
type AppPhase = "login" | "force-checkin" | "app";

interface User {
  id: string; name: string; role: Role; department: string; position: string;
  employeeId: string; avatar: string;
  schedule: { timeIn: string; timeOut: string; breakHours: number; coreHours: number };
}

interface Employee {
  id: string; employeeId: string; firstName: string; lastName: string; email: string;
  department: string; position: string; role: Role; schedule: string;
  fingerprintId: string; contactNumber: string; status: EmpStatus; avatar: string;
}

interface LocationInfo {
  lat: number; lng: number; accuracy: number;
  placeName: string; address: string; city: string; province: string;
  country: string; postalCode: string; mapsUrl: string;
}

interface AttendanceRecord {
  id: string; employeeId: string; date: string;
  timeIn: string; timeOut: string | null;
  locationIn: LocationInfo; locationOut: LocationInfo | null;
  totalHours: number | null; overtimeHours: number; holidayHours: number;
  status: AttendanceStatus; late: number; earlyMinutes: number; undertime: number;
  fingerprintIn: string; fingerprintOut: string | null;
  device: string; otStatus: OTStatus | null;
}

interface Holiday {
  id: number; name: string; date: string;
  type: "Regular Holiday" | "Special Holiday" | "Company Holiday"; pay: string;
}

interface Notification {
  id: string; type: "checkin" | "checkout" | "ot-request" | "ot-approved" | "ot-rejected" | "geofence" | "manual" | "late";
  message: string; time: string; read: boolean; employee?: string;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const WORK_START_H = 7;   // 7:00 AM PHT
const WORK_END_H = 16;    // 4:00 PM PHT
const OFFICE_LAT = 14.5995;
const OFFICE_LNG = 120.9842;
const ALLOWED_RADIUS = 200;
const DEPARTMENTS = ["Engineering", "Marketing", "Finance", "HR", "Operations", "Design", "Sales"];
const SCHEDULES = ["7:00 AM – 4:00 PM", "8:00 AM – 5:00 PM", "9:00 AM – 6:00 PM"];

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getPHTDate(): Date {
  return new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Manila" }));
}

function fmtTimePHT(d: Date): string {
  return d.toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true });
}

function fmtTimePHTShort(d: Date): string {
  return d.toLocaleTimeString("en-PH", { timeZone: "Asia/Manila", hour: "2-digit", minute: "2-digit", hour12: true });
}

function fmtDatePHT(d: Date): string {
  return d.toLocaleDateString("en-PH", { timeZone: "Asia/Manila", weekday: "long", year: "numeric", month: "long", day: "numeric" });
}

function todayStrPHT(): string {
  return getPHTDate().toISOString().slice(0, 10);
}

function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseTime12(t: string): number {
  const [time, period] = t.split(" ");
  const [h, m] = time.split(":").map(Number);
  return (period === "PM" && h !== 12 ? h + 12 : period === "AM" && h === 12 ? 0 : h) * 60 + m;
}

function getArrivalStatus(phtHour: number, phtMin: number): AttendanceStatus {
  const mins = phtHour * 60 + phtMin;
  const startMins = WORK_START_H * 60;
  if (mins < startMins) return "Early";
  if (mins === startMins) return "On Time";
  return "Late";
}

function computeLateMinutes(timeIn: string): number {
  const mins = parseTime12(timeIn);
  const start = WORK_START_H * 60;
  return Math.max(0, mins - start);
}

function computeEarlyMinutes(timeIn: string): number {
  const mins = parseTime12(timeIn);
  const start = WORK_START_H * 60;
  return Math.max(0, start - mins);
}

function computeOTHours(timeOut: string): number {
  const mins = parseTime12(timeOut);
  const end = WORK_END_H * 60;
  return Math.max(0, (mins - end) / 60);
}

function computeUndertimeMinutes(timeOut: string): number {
  const mins = parseTime12(timeOut);
  const end = WORK_END_H * 60;
  return Math.max(0, end - mins);
}

function exportCSV(filename: string, headers: string[], rows: (string | number)[][]) {
  const csv = [headers.join(","), ...rows.map(r => r.map(c => `"${c}"`).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

function initials(name: string): string {
  return name.split(" ").map(w => w[0]).slice(0, 2).join("").toUpperCase();
}

// ─── Environment Detection ────────────────────────────────────────────────────

function isInIframe(): boolean {
  try { return window.self !== window.top; } catch { return true; }
}

function isHTTPS(): boolean {
  return location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1";
}

type Platform = "Windows" | "macOS" | "iOS" | "Android" | "Linux" | "Unknown";

function detectPlatform(): Platform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return "iOS";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh|Mac OS X/.test(ua)) return "macOS";
  if (/Windows/.test(ua)) return "Windows";
  if (/Linux/.test(ua)) return "Linux";
  return "Unknown";
}

function getBiometricLabel(platform: Platform): string {
  switch (platform) {
    case "iOS": return "Face ID or Touch ID";
    case "Android": return "Fingerprint or Face Unlock";
    case "macOS": return "Touch ID";
    case "Windows": return "Windows Hello (fingerprint, face, or PIN)";
    default: return "Device Biometrics";
  }
}

function getBiometricInstructions(platform: Platform): string[] {
  switch (platform) {
    case "iOS": return ["When prompted, look at your camera (Face ID)", "or press the Home/Side button (Touch ID)"];
    case "Android": return ["When prompted, place your registered finger on the sensor", "or use your device's face unlock"];
    case "macOS": return ["When prompted, place your finger on the Touch ID sensor", "(top-right key on MacBook keyboard)"];
    case "Windows": return ["When prompted, use your fingerprint sensor or look at the Windows Hello camera", "You can also enter your PIN if biometrics aren't available"];
    default: return ["Follow your device's biometric prompt when it appears"];
  }
}

// ─── WebAuthn ────────────────────────────────────────────────────────────────

type WebAuthnResult = { success: boolean; method: string; error?: string; errorCode?: string };

async function webAuthnAuthenticate(): Promise<WebAuthnResult> {
  if (!window.PublicKeyCredential) return { success: false, method: "none", errorCode: "unsupported", error: "WebAuthn not supported in this browser" };
  if (isInIframe()) return { success: false, method: "none", errorCode: "iframe", error: "WebAuthn cannot run inside an iframe" };
  if (!isHTTPS()) return { success: false, method: "none", errorCode: "http", error: "WebAuthn requires HTTPS" };
  try {
    const available = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
    if (!available) return { success: false, method: "none", errorCode: "no_authenticator", error: "No platform authenticator found on this device" };
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const credential = await navigator.credentials.get({
      publicKey: { challenge, userVerification: "required", timeout: 60000 },
    }) as PublicKeyCredential | null;
    if (!credential) return { success: false, method: "webauthn", errorCode: "cancelled", error: "Verification was cancelled" };
    return { success: true, method: `WebAuthn · ${getBiometricLabel(detectPlatform())}` };
  } catch (err: unknown) {
    const n = err instanceof DOMException ? err.name : "";
    const m = err instanceof Error ? err.message : "Unknown error";
    if (n === "NotAllowedError") return { success: false, method: "webauthn", errorCode: "dismissed", error: "The biometric prompt was dismissed or timed out" };
    if (n === "SecurityError") return { success: false, method: "webauthn", errorCode: "security", error: "Security context error — ensure the page is served over HTTPS" };
    if (n === "InvalidStateError") return { success: false, method: "webauthn", errorCode: "no_credential", error: "No registered credential found — registration required" };
    if (n === "AbortError") return { success: false, method: "webauthn", errorCode: "aborted", error: "Authentication was aborted" };
    return { success: false, method: "webauthn", errorCode: "unknown", error: m };
  }
}

async function webAuthnRegister(userId: string, userName: string): Promise<WebAuthnResult & { credentialId?: string }> {
  if (!window.PublicKeyCredential) return { success: false, method: "none", errorCode: "unsupported", error: "WebAuthn not supported" };
  if (isInIframe()) return { success: false, method: "none", errorCode: "iframe", error: "WebAuthn cannot run inside an iframe" };
  if (!isHTTPS()) return { success: false, method: "none", errorCode: "http", error: "WebAuthn requires HTTPS" };
  try {
    const available = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
    if (!available) return { success: false, method: "none", errorCode: "no_authenticator", error: "No platform authenticator found" };
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const userIdBytes = crypto.getRandomValues(new Uint8Array(16));
    const credential = await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: "TimeTrack Pro" }, // no id — let browser pick the effective domain
        user: { id: userIdBytes, name: userName, displayName: userName },
        pubKeyCredParams: [{ alg: -7, type: "public-key" }, { alg: -257, type: "public-key" }],
        authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", requireResidentKey: false },
        timeout: 60000, attestation: "none",
      },
    }) as PublicKeyCredential | null;
    if (!credential) return { success: false, method: "webauthn", errorCode: "cancelled", error: "Registration cancelled" };
    try {
      const stored = JSON.parse(localStorage.getItem("webauthn_creds") || "{}");
      stored[userId] = { id: credential.id, platform: detectPlatform(), registeredAt: new Date().toISOString() };
      localStorage.setItem("webauthn_creds", JSON.stringify(stored));
    } catch { /* localStorage may be blocked */ }
    return { success: true, method: `WebAuthn · ${getBiometricLabel(detectPlatform())}`, credentialId: credential.id };
  } catch (err: unknown) {
    const n = err instanceof DOMException ? err.name : "";
    const m = err instanceof Error ? err.message : "Unknown error";
    if (n === "NotAllowedError") return { success: false, method: "webauthn", errorCode: "dismissed", error: "Registration prompt was dismissed" };
    if (n === "SecurityError") return { success: false, method: "webauthn", errorCode: "security", error: "Security context error" };
    if (n === "InvalidStateError") return { success: false, method: "webauthn", errorCode: "already_registered", error: "A credential already exists for this device" };
    return { success: false, method: "webauthn", errorCode: "unknown", error: m };
  }
}

function hasStoredCredential(userId: string): boolean {
  try {
    const stored = JSON.parse(localStorage.getItem("webauthn_creds") || "{}");
    return !!stored[userId];
  } catch { return false; }
}

// ─── GPS + Reverse Geocoding ─────────────────────────────────────────────────

type GPSSource = "gps" | "ip" | "manual";
type GPSFailCode = "permission_denied" | "unavailable" | "timeout" | "unsupported" | "iframe" | "http";

interface GPSResult {
  location: LocationInfo & { source: GPSSource };
  failCode?: never;
  ok: true;
}
interface GPSFailure {
  ok: false;
  failCode: GPSFailCode;
  message: string;
}

async function reverseGeocode(lat: number, lng: number): Promise<Omit<LocationInfo, "lat" | "lng" | "accuracy" | "mapsUrl">> {
  try {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
      { headers: { "Accept-Language": "en", "User-Agent": "TimeTrackPro/1.0" }, signal: ctrl.signal }
    );
    if (!res.ok) throw new Error("Geocoding error");
    const data = await res.json();
    const a = data.address ?? {};
    const placeName = data.name || a.amenity || a.building || a.road || a.neighbourhood || a.suburb || "Location";
    const city = a.city || a.town || a.municipality || a.county || "";
    const province = a.state || a.region || "";
    const country = a.country || "Philippines";
    const postalCode = a.postcode || "";
    const parts = [a.road, a.neighbourhood || a.suburb, city, province, country].filter(Boolean);
    return { placeName, address: parts.join(", "), city, province, country, postalCode };
  } catch {
    return { placeName: "Location", address: `${lat.toFixed(4)}, ${lng.toFixed(4)}`, city: "", province: "", country: "Philippines", postalCode: "" };
  }
}

// Query permission state BEFORE requesting — avoids a silent failure
type GeoPermState = "granted" | "prompt" | "denied" | "unsupported";

async function queryGeolocationPermission(): Promise<GeoPermState> {
  if (!navigator.geolocation) return "unsupported";
  if (!navigator.permissions) return "prompt"; // assume prompt if API unavailable
  try {
    const status = await navigator.permissions.query({ name: "geolocation" });
    return status.state as GeoPermState;
  } catch { return "prompt"; }
}

// Primary: real browser GPS only. Checks permission state first.
async function tryBrowserGPS(): Promise<GPSResult | GPSFailure> {
  if (!navigator.geolocation) {
    return { ok: false, failCode: "unsupported", message: "Geolocation API is not supported by this browser. Try Chrome, Edge, or Safari." };
  }
  if (!isHTTPS()) {
    return { ok: false, failCode: "http", message: "GPS requires HTTPS. This page is served over HTTP — switch to HTTPS or use localhost." };
  }

  // Pre-check permission state so we can show a better message immediately
  const permState = await queryGeolocationPermission();
  if (permState === "denied") {
    return { ok: false, failCode: "permission_denied", message: "Location permission is blocked in your browser settings." };
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude: lat, longitude: lng, accuracy } = pos.coords;
        const geo = await reverseGeocode(lat, lng);
        resolve({ ok: true, location: { lat, lng, accuracy, mapsUrl: `https://maps.google.com/?q=${lat},${lng}`, ...geo, source: "gps" } });
      },
      (err) => {
        const failCode: GPSFailCode = err.code === 1 ? "permission_denied" : err.code === 2 ? "unavailable" : "timeout";
        const message = err.code === 1
          ? "Location permission was denied. You need to allow location access in your browser."
          : err.code === 2
          ? "GPS signal unavailable. Make sure Location Services are enabled on your device."
          : "Location request timed out (>12s). Check your GPS signal and try again.";
        resolve({ ok: false, failCode, message });
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  });
}

// Collect full diagnostics for the debug panel
interface DiagnosticsInfo {
  protocol: string;
  isHTTPS: boolean;
  inIframe: boolean;
  platform: Platform;
  geolocationAPI: boolean;
  permissionsAPI: boolean;
  geoPermState: GeoPermState;
  webAuthnSupported: boolean;
  platformAuthAvailable: boolean | "checking";
  storedCredential: boolean;
  userAgent: string;
}

async function collectDiagnostics(userId: string): Promise<DiagnosticsInfo> {
  const geoPermState = await queryGeolocationPermission();
  let platformAuthAvailable: boolean | "checking" = false;
  try {
    if (window.PublicKeyCredential) {
      platformAuthAvailable = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
    }
  } catch { platformAuthAvailable = false; }

  return {
    protocol: location.protocol,
    isHTTPS: isHTTPS(),
    inIframe: isInIframe(),
    platform: detectPlatform(),
    geolocationAPI: !!navigator.geolocation,
    permissionsAPI: !!navigator.permissions,
    geoPermState,
    webAuthnSupported: !!window.PublicKeyCredential,
    platformAuthAvailable,
    storedCredential: hasStoredCredential(userId),
    userAgent: navigator.userAgent.slice(0, 80) + "...",
  };
}

// Multi-attempt GPS — retries up to maxAttempts, keeps best accuracy result.
async function tryMultiAttemptGPS(
  onProgress: (attempt: number, accuracy: number | null, status: string) => void,
  maxAttempts = 3,
  acceptableAccuracy = 50
): Promise<GPSResult | GPSFailure> {
  if (!navigator.geolocation) return { ok: false, failCode: "unsupported", message: "Geolocation is not supported by this browser." };
  if (!isHTTPS()) return { ok: false, failCode: "http", message: "GPS requires HTTPS." };
  const permState = await queryGeolocationPermission();
  if (permState === "denied") return { ok: false, failCode: "permission_denied", message: "Location permission is blocked in your browser settings." };

  let bestResult: (LocationInfo & { source: GPSSource }) | null = null;
  let lastFailure: GPSFailure | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    onProgress(attempt, null, "Requesting GPS signal...");
    const result = await new Promise<GPSResult | GPSFailure>((resolve) => {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          const { latitude: lat, longitude: lng, accuracy } = pos.coords;
          onProgress(attempt, Math.round(accuracy), `Accuracy: ${Math.round(accuracy)}m`);
          const geo = await reverseGeocode(lat, lng);
          resolve({ ok: true, location: { lat, lng, accuracy, mapsUrl: `https://maps.google.com/?q=${lat},${lng}`, ...geo, source: "gps" } });
        },
        (err) => {
          const failCode: GPSFailCode = err.code === 1 ? "permission_denied" : err.code === 2 ? "unavailable" : "timeout";
          const message = err.code === 1 ? "Location permission denied." : err.code === 2 ? "GPS signal unavailable." : "Location timed out.";
          resolve({ ok: false, failCode, message });
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
      );
    });

    if (!result.ok) { lastFailure = result; break; }

    // Keep best (lowest) accuracy
    if (!bestResult || result.location.accuracy < bestResult.accuracy) {
      bestResult = result.location;
    }

    // Accept if within threshold
    if (result.location.accuracy <= acceptableAccuracy) {
      onProgress(attempt, Math.round(result.location.accuracy), `Precise fix achieved`);
      break;
    }

    // Not good enough yet — wait and retry
    if (attempt < maxAttempts) {
      onProgress(attempt, Math.round(result.location.accuracy), `Accuracy ${Math.round(result.location.accuracy)}m — retrying for better signal...`);
      await new Promise(r => setTimeout(r, 1500));
    }
  }

  if (bestResult) return { ok: true, location: bestResult };
  return lastFailure ?? { ok: false, failCode: "unavailable", message: "Could not get GPS location." };
}

// IP fallback — clearly labeled as approximate.
async function tryIPGeolocation(): Promise<(LocationInfo & { source: GPSSource }) | null> {
  try {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch("https://ipapi.co/json/", { signal: ctrl.signal });
    if (!res.ok) throw new Error("API error");
    const d = await res.json();
    if (!d.latitude || !d.longitude) return null;
    const lat = Number(d.latitude), lng = Number(d.longitude);
    const geo = await reverseGeocode(lat, lng);
    return { lat, lng, accuracy: 10000, mapsUrl: `https://maps.google.com/?q=${lat},${lng}`, ...geo, source: "ip" };
  } catch { return null; }
}

// ─── PIN Helpers ─────────────────────────────────────────────────────────────

function hashPIN(pin: string): string {
  // Simple reversible hash for demo — real apps use bcrypt server-side
  return btoa(pin.split("").reverse().join("") + "_att");
}
function verifyPIN(pin: string, stored: string): boolean {
  return hashPIN(pin) === stored;
}
function getStoredPIN(userId: string): string | null {
  try { return JSON.parse(localStorage.getItem("att_pins") || "{}")[userId] ?? null; } catch { return null; }
}
function storePIN(userId: string, pin: string) {
  try {
    const d = JSON.parse(localStorage.getItem("att_pins") || "{}");
    d[userId] = hashPIN(pin);
    localStorage.setItem("att_pins", JSON.stringify(d));
  } catch { /* ignore */ }
}
// Demo default PIN for all users is "1234"
function ensureDefaultPIN(userId: string) {
  if (!getStoredPIN(userId)) storePIN(userId, "1234");
}

// ─── PIN Modal ────────────────────────────────────────────────────────────────

function PINModal({ userId, onSuccess, onCancel }: {
  userId: string; onSuccess: () => void; onCancel: () => void;
}) {
  const [digits, setDigits] = useState(["", "", "", ""]);
  const [error, setError] = useState("");
  const [resetting, setResetting] = useState(false);
  const [newPin, setNewPin] = useState(["", "", "", ""]);
  const refs = [0, 1, 2, 3].map(() => ({ current: null as HTMLInputElement | null }));

  useEffect(() => { ensureDefaultPIN(userId); }, [userId]);

  function handleDigit(i: number, v: string) {
    if (!/^\d?$/.test(v)) return;
    const next = [...digits]; next[i] = v;
    setDigits(next);
    if (v && i < 3) refs[i + 1].current?.focus();
    if (next.every(d => d !== "") && !v === false) {
      const pin = next.join("");
      if (verifyPIN(pin, getStoredPIN(userId) ?? hashPIN("1234"))) {
        onSuccess();
      } else {
        setError("Incorrect PIN. Try again."); setDigits(["", "", "", ""]);
        refs[0].current?.focus();
      }
    }
  }

  function handleKey(i: number, e: React.KeyboardEvent) {
    if (e.key === "Backspace" && !digits[i] && i > 0) refs[i - 1].current?.focus();
  }

  function saveNewPIN() {
    const pin = newPin.join("");
    if (pin.length !== 4) { setError("Enter a 4-digit PIN"); return; }
    storePIN(userId, pin); setResetting(false); setNewPin(["", "", "", ""]);
    toast.success("Attendance PIN updated"); setError("");
  }

  const boxCls = "w-11 h-14 text-center text-xl font-mono font-bold bg-input-background border border-border rounded-lg text-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary/50 transition";

  return (
    <Modal title="Attendance PIN Verification" onClose={onCancel}>
      <div className="space-y-5">
        {!resetting ? (
          <>
            <div className="text-center space-y-1">
              <p className="text-sm text-foreground">Enter your 4-digit Attendance PIN</p>
              <p className="text-[10px] text-muted-foreground">Demo PIN: <span className="font-mono text-primary">1234</span></p>
            </div>
            <div className="flex justify-center gap-3">
              {digits.map((d, i) => (
                <input key={i} ref={el => { refs[i].current = el; }} type="password" inputMode="numeric"
                  maxLength={1} value={d} onChange={e => handleDigit(i, e.target.value)}
                  onKeyDown={e => handleKey(i, e)} className={boxCls} autoFocus={i === 0} />
              ))}
            </div>
            {error && <p className="text-xs text-red-400 text-center">{error}</p>}
            <div className="flex gap-3">
              <button onClick={onCancel} className="flex-1 py-2 bg-secondary rounded-lg text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors">Cancel</button>
              <button onClick={() => { setResetting(true); setError(""); }} className="flex-1 py-2 bg-secondary rounded-lg text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors">Forgot PIN?</button>
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-foreground text-center">Set a new 4-digit PIN</p>
            <div className="flex justify-center gap-3">
              {newPin.map((d, i) => (
                <input key={i} type="password" inputMode="numeric" maxLength={1} value={d}
                  onChange={e => { const n = [...newPin]; n[i] = e.target.value.replace(/\D/, ""); setNewPin(n); }}
                  className={boxCls} />
              ))}
            </div>
            {error && <p className="text-xs text-red-400 text-center">{error}</p>}
            <div className="flex gap-3">
              <button onClick={() => setResetting(false)} className="flex-1 py-2 bg-secondary rounded-lg text-xs font-semibold text-muted-foreground hover:text-foreground">Back</button>
              <button onClick={saveNewPIN} className="flex-1 py-2 bg-primary text-primary-foreground rounded-lg text-xs font-semibold hover:bg-primary/90">Save PIN</button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

// ─── Auth Method Selector ─────────────────────────────────────────────────────

type AuthMethod = "fingerprint" | "face" | "pin";

interface AuthMethodAvailability {
  fingerprint: boolean;
  face: boolean;
  pin: true;
}

function getAuthAvailability(platform: Platform, platformAuthAvailable: boolean | "checking"): AuthMethodAvailability {
  const bio = platformAuthAvailable === true;
  return {
    fingerprint: bio && platform !== "Linux",
    face: bio && (platform === "Windows" || platform === "iOS" || platform === "Android"),
    pin: true,
  };
}

function AuthMethodSelector({ platform, platformAuthAvailable, inIframe, onSelect }: {
  platform: Platform;
  platformAuthAvailable: boolean | "checking";
  inIframe: boolean;
  onSelect: (method: AuthMethod) => void;
}) {
  const avail = getAuthAvailability(platform, platformAuthAvailable);
  const blocked = inIframe || platformAuthAvailable !== true;

  const methodLabel: Record<string, { label: string; sub: string; icon: React.ElementType }> = {
    fingerprint: { label: "Fingerprint", sub: platform === "macOS" ? "Touch ID" : platform === "iOS" ? "Touch ID" : platform === "Android" ? "Fingerprint Sensor" : "Windows Hello Fingerprint", icon: Fingerprint },
    face: { label: "Face Recognition", sub: platform === "iOS" ? "Face ID" : platform === "Android" ? "Face Unlock" : platform === "Windows" ? "Windows Hello Face" : "Not available on this device", icon: Eye },
    pin: { label: "Attendance PIN", sub: "4-digit personal PIN", icon: ShieldCheck },
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground text-center">Choose how to verify your identity</p>

      {blocked && (
        <div className="flex gap-2 p-2.5 bg-amber-500/10 border border-amber-500/20 rounded-lg">
          <Info size={12} className="text-amber-400 shrink-0 mt-0.5" />
          <p className="text-[10px] text-amber-400">
            {inIframe ? "Biometric unavailable in iframe — use Attendance PIN or open in a new tab." : "No biometric authenticator detected — use Attendance PIN."}
          </p>
        </div>
      )}

      <div className="space-y-2">
        {(["fingerprint", "face", "pin"] as AuthMethod[]).map((method) => {
          const { label, sub, icon: Icon } = methodLabel[method];
          const available = method === "pin" ? true : (avail[method] && !blocked);
          const unavailableMsg = method === "face" && platform === "macOS" ? "Not supported on macOS" : blocked ? "Requires direct browser tab" : "Not available on this device";

          return (
            <button key={method} onClick={() => available && onSelect(method)} disabled={!available}
              className={`w-full flex items-center gap-3 p-3.5 rounded-xl border transition-all text-left ${
                available
                  ? "bg-card border-border hover:border-primary/40 hover:bg-primary/5 active:scale-[0.99] cursor-pointer"
                  : "bg-secondary/30 border-border/40 opacity-50 cursor-not-allowed"
              }`}>
              <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${available ? "bg-primary/15" : "bg-muted"}`}>
                <Icon size={18} className={available ? "text-primary" : "text-muted-foreground"} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-semibold text-foreground">{label}</p>
                  {available
                    ? <span className="text-[9px] font-mono text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded">Available</span>
                    : <span className="text-[9px] font-mono text-muted-foreground bg-secondary px-1.5 py-0.5 rounded">Unavailable</span>
                  }
                </div>
                <p className="text-[10px] text-muted-foreground mt-0.5">{available ? sub : unavailableMsg}</p>
              </div>
              {available && <ChevronRight size={14} className="text-muted-foreground shrink-0" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ─── Accuracy Badge ───────────────────────────────────────────────────────────

function AccuracyBadge({ accuracy }: { accuracy: number }) {
  const quality = accuracy <= 10 ? "Excellent" : accuracy <= 30 ? "Good" : accuracy <= 100 ? "Fair" : "Poor";
  const color = accuracy <= 10 ? "text-emerald-400 bg-emerald-500/10 border-emerald-500/20"
    : accuracy <= 30 ? "text-sky-400 bg-sky-500/10 border-sky-500/20"
    : accuracy <= 100 ? "text-amber-400 bg-amber-500/10 border-amber-500/20"
    : "text-red-400 bg-red-500/10 border-red-500/20";
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-mono ${color}`}>
      ±{Math.round(accuracy)}m · {quality}
    </span>
  );
}

// ─── Diagnostics Panel ───────────────────────────────────────────────────────

function DiagnosticsPanel({ info, onClearCredential }: { info: DiagnosticsInfo; onClearCredential: () => void }) {
  const [open, setOpen] = useState(false);

  const Row = ({ label, value, ok }: { label: string; value: string; ok?: boolean }) => (
    <div className="flex items-center justify-between py-1.5 border-b border-border/40 last:border-0">
      <span className="text-[10px] text-muted-foreground font-mono">{label}</span>
      <span className={`text-[10px] font-mono font-semibold ${ok === true ? "text-emerald-400" : ok === false ? "text-red-400" : "text-foreground"}`}>
        {value}
      </span>
    </div>
  );

  const gpsOk = info.isHTTPS && !info.inIframe && info.geolocationAPI && info.geoPermState !== "denied";
  const bioOk = info.webAuthnSupported && !info.inIframe && info.isHTTPS && info.platformAuthAvailable === true;

  return (
    <div className="bg-secondary/40 border border-border rounded-lg overflow-hidden">
      <button onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-3 py-2 text-[10px] font-mono text-muted-foreground hover:text-foreground transition-colors">
        <span className="flex items-center gap-1.5">
          <Activity size={11} />
          System Diagnostics
          {(!gpsOk || !bioOk) && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 ml-1" />}
        </span>
        {open ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-3">
          <div className="bg-card rounded-lg p-2.5">
            <p className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider mb-1.5">GPS Diagnostics</p>
            <Row label="Protocol" value={info.protocol} ok={info.isHTTPS} />
            <Row label="HTTPS" value={info.isHTTPS ? "Yes ✓" : "No ✗ — GPS blocked"} ok={info.isHTTPS} />
            <Row label="In iframe" value={info.inIframe ? "Yes — GPS blocked" : "No ✓"} ok={!info.inIframe} />
            <Row label="Geolocation API" value={info.geolocationAPI ? "Available ✓" : "Not supported ✗"} ok={info.geolocationAPI} />
            <Row label="Permissions API" value={info.permissionsAPI ? "Available ✓" : "Not available"} />
            <Row label="Location Permission"
              value={info.geoPermState === "granted" ? "Granted ✓" : info.geoPermState === "denied" ? "Denied ✗" : info.geoPermState === "prompt" ? "Not yet asked" : "Unsupported"}
              ok={info.geoPermState === "granted" ? true : info.geoPermState === "denied" ? false : undefined} />
            <Row label="Platform" value={info.platform} />
          </div>
          <div className="bg-card rounded-lg p-2.5">
            <p className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider mb-1.5">Biometric Diagnostics</p>
            <Row label="WebAuthn API" value={info.webAuthnSupported ? "Supported ✓" : "Not supported ✗"} ok={info.webAuthnSupported} />
            <Row label="Platform Auth" value={info.platformAuthAvailable === true ? "Available ✓" : info.platformAuthAvailable === false ? "Not available ✗" : "Checking..."} ok={info.platformAuthAvailable === true ? true : info.platformAuthAvailable === false ? false : undefined} />
            <Row label="In iframe" value={info.inIframe ? "Yes — WebAuthn blocked" : "No ✓"} ok={!info.inIframe} />
            <Row label="Stored Credential" value={info.storedCredential ? "Found ✓" : "None (will register)"} ok={info.storedCredential} />
          </div>
          {info.inIframe && (
            <div className="bg-amber-500/10 border border-amber-500/20 rounded-lg p-2.5">
              <p className="text-[10px] text-amber-400 font-semibold mb-1">Running inside a preview iframe</p>
              <p className="text-[10px] text-muted-foreground">Both GPS and WebAuthn are browser-blocked in cross-origin iframes. Open this URL directly in a browser tab to use real GPS and biometrics.</p>
              <button onClick={() => window.open(window.location.href, "_blank")}
                className="flex items-center gap-1 text-[10px] text-primary font-mono hover:underline mt-1.5">
                <ExternalLink size={9} /> Open in new tab
              </button>
            </div>
          )}
          {info.geoPermState === "denied" && !info.inIframe && (
            <div className="bg-red-500/10 border border-red-500/20 rounded-lg p-2.5">
              <p className="text-[10px] text-red-400 font-semibold mb-1">Location permission is blocked</p>
              <p className="text-[10px] text-muted-foreground">Click the 🔒 lock in your address bar → Site settings → Location → Allow, then refresh.</p>
            </div>
          )}
          {info.storedCredential && (
            <button onClick={onClearCredential}
              className="w-full flex items-center justify-center gap-1.5 py-1.5 bg-red-500/10 border border-red-500/20 rounded-lg text-[10px] font-mono text-red-400 hover:bg-red-500/20 transition-colors">
              <Trash2 size={10} /> Clear stored credential &amp; re-register biometric
            </button>
          )}
          <p className="text-[9px] text-muted-foreground font-mono break-all">{info.userAgent}</p>
        </div>
      )}
    </div>
  );
}

// ─── GPS Permission Modal ─────────────────────────────────────────────────────

function GPSPermissionModal({ failCode, message, onRetry, onUseIP, onUseOffice, ipLoading }: {
  failCode: GPSFailCode; message: string;
  onRetry: () => void; onUseIP: () => void; onUseOffice: () => void; ipLoading: boolean;
}) {
  const isPermDenied = failCode === "permission_denied";
  const isHTTPIssue = !isHTTPS();

  const steps: string[] = isHTTPIssue
    ? ["The page must be served over HTTPS for GPS to work.", "In production, ensure your Vercel deployment uses HTTPS.", "For local testing, use https://localhost."]
    : isPermDenied
    ? [
        "Click the 🔒 lock icon in your browser's address bar.",
        "Find 'Location' in the site settings.",
        "Change it from 'Block' to 'Allow'.",
        "Click 'Retry GPS' below.",
      ]
    : failCode === "unavailable"
    ? ["Enable Location Services on your device.", "On Windows: Settings → Privacy → Location → On.", "On macOS: System Preferences → Security & Privacy → Location.", "On Android/iOS: Settings → Location → On."]
    : ["Check your internet connection.", "Try moving to an area with better GPS signal.", "Then click 'Retry GPS' below."];

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" />
      <div className="relative bg-card border border-border rounded-xl shadow-2xl w-full max-w-sm p-5 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-amber-500/15 flex items-center justify-center shrink-0">
            <MapPin size={18} className="text-amber-400" />
          </div>
          <div>
            <p className="text-sm font-bold text-foreground">GPS Access Required</p>
            <p className="text-[11px] text-muted-foreground mt-0.5">{message}</p>
          </div>
        </div>

        <div className="bg-secondary/60 rounded-lg p-3 space-y-2">
          <p className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider mb-2">
            {isHTTPIssue ? "Issue: HTTP Context" : isPermDenied ? "How to allow location" : "How to fix"}
          </p>
          {steps.map((s, i) => (
            <div key={i} className="flex gap-2 items-start">
              <span className="w-4 h-4 rounded-full bg-primary/20 text-primary text-[9px] font-bold flex items-center justify-center shrink-0 mt-0.5">{i + 1}</span>
              <p className="text-[11px] text-foreground leading-snug">{s}</p>
            </div>
          ))}
        </div>

        <div className="space-y-2">
          <button onClick={onRetry}
            className="w-full flex items-center justify-center gap-2 bg-primary text-primary-foreground rounded-lg py-2.5 text-xs font-semibold hover:bg-primary/90 transition-all">
            <RefreshCw size={13} /> Retry GPS
          </button>
          <button onClick={onUseIP} disabled={ipLoading}
            className="w-full flex items-center justify-center gap-2 bg-amber-500/15 border border-amber-500/25 rounded-lg py-2 text-xs font-semibold text-amber-400 hover:bg-amber-500/25 disabled:opacity-50 transition-all">
            {ipLoading ? <RefreshCw size={13} className="animate-spin" /> : <Activity size={13} />}
            {ipLoading ? "Fetching approximate location..." : "Use Approximate Location (IP-Based)"}
          </button>
          <button onClick={onUseOffice}
            className="w-full flex items-center justify-center gap-2 bg-secondary border border-border rounded-lg py-2 text-xs text-muted-foreground hover:text-foreground transition-all">
            <MapPin size={13} /> Use Registered Office Location
          </button>
        </div>
        <p className="text-[10px] text-muted-foreground text-center">IP-based location is approximate (±5–10 km) and will be clearly marked in your record.</p>
      </div>
    </div>
  );
}

// ─── Mock Data ────────────────────────────────────────────────────────────────

const MOCK_LOCATION: LocationInfo = {
  lat: 14.5995, lng: 120.9842, accuracy: 15,
  placeName: "TechCorp HQ", address: "Ayala Ave, Salcedo Village, Makati City, Metro Manila, Philippines",
  city: "Makati City", province: "Metro Manila", country: "Philippines", postalCode: "1227",
  mapsUrl: "https://maps.google.com/?q=14.5995,120.9842",
};

const USERS: User[] = [
  { id: "1", name: "Maria Santos", role: "employee", department: "Engineering", position: "Software Developer", employeeId: "EMP-0042", avatar: "MS", schedule: { timeIn: "7:00 AM", timeOut: "4:00 PM", breakHours: 1, coreHours: 8 } },
  { id: "2", name: "James Reyes", role: "admin", department: "HR", position: "HR Manager", employeeId: "ADM-0001", avatar: "JR", schedule: { timeIn: "7:00 AM", timeOut: "4:00 PM", breakHours: 1, coreHours: 8 } },
];

const INIT_EMPLOYEES: Employee[] = [
  { id: "1", employeeId: "EMP-0042", firstName: "Maria", lastName: "Santos", email: "maria.santos@techcorp.ph", department: "Engineering", position: "Software Developer", role: "employee", schedule: "7:00 AM – 4:00 PM", fingerprintId: "FP-1042", contactNumber: "09171234567", status: "Active", avatar: "MS" },
  { id: "2", employeeId: "EMP-0043", firstName: "Carlo", lastName: "Mendez", email: "carlo.mendez@techcorp.ph", department: "Marketing", position: "Marketing Specialist", role: "employee", schedule: "7:00 AM – 4:00 PM", fingerprintId: "FP-1043", contactNumber: "09182345678", status: "Active", avatar: "CM" },
  { id: "3", employeeId: "EMP-0044", firstName: "Ana", lastName: "Reyes", email: "ana.reyes@techcorp.ph", department: "Finance", position: "Accountant", role: "employee", schedule: "7:00 AM – 4:00 PM", fingerprintId: "FP-1044", contactNumber: "09193456789", status: "Active", avatar: "AR" },
  { id: "4", employeeId: "EMP-0045", firstName: "Ben", lastName: "Torres", email: "ben.torres@techcorp.ph", department: "Engineering", position: "QA Engineer", role: "employee", schedule: "7:00 AM – 4:00 PM", fingerprintId: "FP-1045", contactNumber: "09204567890", status: "Active", avatar: "BT" },
  { id: "5", employeeId: "EMP-0046", firstName: "Liza", lastName: "Cruz", email: "liza.cruz@techcorp.ph", department: "HR", position: "HR Associate", role: "employee", schedule: "7:00 AM – 4:00 PM", fingerprintId: "FP-1046", contactNumber: "09215678901", status: "Active", avatar: "LC" },
  { id: "6", employeeId: "EMP-0047", firstName: "Rico", lastName: "Dela Cruz", email: "rico.delacruz@techcorp.ph", department: "Operations", position: "Operations Lead", role: "employee", schedule: "7:00 AM – 4:00 PM", fingerprintId: "FP-1047", contactNumber: "09226789012", status: "Active", avatar: "RD" },
  { id: "7", employeeId: "EMP-0048", firstName: "Jenny", lastName: "Park", email: "jenny.park@techcorp.ph", department: "Design", position: "UI/UX Designer", role: "employee", schedule: "8:00 AM – 5:00 PM", fingerprintId: "", contactNumber: "09237890123", status: "Active", avatar: "JP" },
  { id: "8", employeeId: "EMP-0049", firstName: "Mark", lastName: "Villanueva", email: "mark.villanueva@techcorp.ph", department: "Engineering", position: "DevOps Engineer", role: "employee", schedule: "7:00 AM – 4:00 PM", fingerprintId: "FP-1049", contactNumber: "09248901234", status: "Inactive", avatar: "MV" },
];

const INIT_ATTENDANCE: AttendanceRecord[] = [
  { id: "2", employeeId: "EMP-0042", date: "2026-06-20", timeIn: "07:12 AM", timeOut: "06:45 PM", locationIn: MOCK_LOCATION, locationOut: MOCK_LOCATION, totalHours: 11.55, overtimeHours: 2.75, holidayHours: 0, status: "Late", late: 12, earlyMinutes: 0, undertime: 0, fingerprintIn: "WebAuthn/Verified", fingerprintOut: "WebAuthn/Verified", device: "Chrome/Windows Hello", otStatus: "Pending" },
  { id: "3", employeeId: "EMP-0042", date: "2026-06-19", timeIn: "06:55 AM", timeOut: "04:05 PM", locationIn: MOCK_LOCATION, locationOut: MOCK_LOCATION, totalHours: 9.17, overtimeHours: 0.08, holidayHours: 0, status: "Early", late: 0, earlyMinutes: 5, undertime: 0, fingerprintIn: "WebAuthn/Verified", fingerprintOut: "WebAuthn/Verified", device: "Safari/Touch ID", otStatus: "Approved" },
  { id: "4", employeeId: "EMP-0042", date: "2026-06-18", timeIn: "07:00 AM", timeOut: "04:00 PM", locationIn: MOCK_LOCATION, locationOut: MOCK_LOCATION, totalHours: 9, overtimeHours: 0, holidayHours: 0, status: "On Time", late: 0, earlyMinutes: 0, undertime: 0, fingerprintIn: "WebAuthn/Verified", fingerprintOut: "WebAuthn/Verified", device: "Chrome/Windows Hello", otStatus: null },
  { id: "5", employeeId: "EMP-0042", date: "2026-06-17", timeIn: "07:30 AM", timeOut: "03:45 PM", locationIn: { ...MOCK_LOCATION, placeName: "Remote – Quezon City", address: "Quezon Ave, Quezon City, Metro Manila" }, locationOut: MOCK_LOCATION, totalHours: 8.25, overtimeHours: 0, holidayHours: 0, status: "Late", late: 30, earlyMinutes: 0, undertime: 15, fingerprintIn: "WebAuthn/Verified", fingerprintOut: "WebAuthn/Verified", device: "Android Fingerprint", otStatus: null },
  { id: "6", employeeId: "EMP-0042", date: "2026-06-16", timeIn: "06:58 AM", timeOut: "07:30 PM", locationIn: MOCK_LOCATION, locationOut: MOCK_LOCATION, totalHours: 12.53, overtimeHours: 3.5, holidayHours: 0, status: "Early", late: 0, earlyMinutes: 2, undertime: 0, fingerprintIn: "WebAuthn/Verified", fingerprintOut: "WebAuthn/Verified", device: "Chrome/Windows Hello", otStatus: "Approved" },
  { id: "7", employeeId: "EMP-0042", date: "2026-06-15", timeIn: "07:00 AM", timeOut: "04:00 PM", locationIn: MOCK_LOCATION, locationOut: MOCK_LOCATION, totalHours: 9, overtimeHours: 0, holidayHours: 0, status: "On Time", late: 0, earlyMinutes: 0, undertime: 0, fingerprintIn: "WebAuthn/Verified", fingerprintOut: "WebAuthn/Verified", device: "Safari/Touch ID", otStatus: null },
  { id: "8", employeeId: "EMP-0042", date: "2026-06-13", timeIn: "07:00 AM", timeOut: "08:00 PM", locationIn: MOCK_LOCATION, locationOut: MOCK_LOCATION, totalHours: 13, overtimeHours: 4, holidayHours: 13, status: "On Time", late: 0, earlyMinutes: 0, undertime: 0, fingerprintIn: "WebAuthn/Verified", fingerprintOut: "WebAuthn/Verified", device: "Chrome/Windows Hello", otStatus: "Approved" },
  { id: "9", employeeId: "EMP-0043", date: "2026-06-21", timeIn: "07:32 AM", timeOut: null, locationIn: MOCK_LOCATION, locationOut: null, totalHours: null, overtimeHours: 0, holidayHours: 0, status: "Late", late: 32, earlyMinutes: 0, undertime: 0, fingerprintIn: "WebAuthn/Verified", fingerprintOut: null, device: "Android Fingerprint", otStatus: null },
  { id: "10", employeeId: "EMP-0044", date: "2026-06-21", timeIn: "06:55 AM", timeOut: null, locationIn: MOCK_LOCATION, locationOut: null, totalHours: null, overtimeHours: 0, holidayHours: 0, status: "Early", late: 0, earlyMinutes: 5, undertime: 0, fingerprintIn: "WebAuthn/Verified", fingerprintOut: null, device: "Safari/Touch ID", otStatus: null },
];

const INIT_HOLIDAYS: Holiday[] = [
  { id: 1, name: "Araw ng Kagitingan", date: "2026-04-09", type: "Regular Holiday", pay: "200%" },
  { id: 2, name: "Labor Day", date: "2026-05-01", type: "Regular Holiday", pay: "200%" },
  { id: 3, name: "Independence Day", date: "2026-06-12", type: "Regular Holiday", pay: "200%" },
  { id: 4, name: "Ninoy Aquino Day", date: "2026-08-21", type: "Special Holiday", pay: "130%" },
  { id: 5, name: "National Heroes Day", date: "2026-08-31", type: "Regular Holiday", pay: "200%" },
  { id: 6, name: "Christmas Eve", date: "2026-12-24", type: "Special Holiday", pay: "130%" },
  { id: 7, name: "Christmas Day", date: "2026-12-25", type: "Regular Holiday", pay: "200%" },
  { id: 8, name: "Rizal Day", date: "2026-12-30", type: "Regular Holiday", pay: "200%" },
];

const INIT_NOTIFICATIONS: Notification[] = [
  { id: "n1", type: "checkin", message: "Carlo Mendez checked in late at 07:32 AM", time: "07:32 AM", read: false, employee: "Carlo Mendez" },
  { id: "n2", type: "late", message: "Ana Reyes arrived early at 06:55 AM", time: "06:55 AM", read: false, employee: "Ana Reyes" },
  { id: "n3", type: "ot-request", message: "Carlo Mendez submitted OT request — 1.75 hrs", time: "06:46 PM", read: false, employee: "Carlo Mendez" },
  { id: "n4", type: "manual", message: "Ben Torres submitted manual attendance request", time: "09:12 AM", read: true, employee: "Ben Torres" },
];

const DAILY_CHART = [
  { day: "Mon", present: 5, late: 1, early: 1 },
  { day: "Tue", present: 6, late: 0, early: 2 },
  { day: "Wed", present: 5, late: 2, early: 0 },
  { day: "Thu", present: 6, late: 1, early: 1 },
  { day: "Fri", present: 4, late: 2, early: 1 },
];

// ─── Custom SVG SparkLine (no recharts multi-series) ─────────────────────────

function SparkLine({ data, dataKey, color, height = 60 }: {
  data: Record<string, number>[]; dataKey: string; color: string; height?: number;
}) {
  const W = 400; const PAD = { t: 4, r: 4, b: 4, l: 4 };
  const iW = W - PAD.l - PAD.r; const iH = height - PAD.t - PAD.b;
  const vals = data.map(d => d[dataKey] ?? 0);
  const max = Math.max(...vals, 1);
  if (vals.length < 2) return null;
  const step = iW / (vals.length - 1);
  const pts = vals.map((v, i) => `${PAD.l + i * step},${PAD.t + iH - (v / max) * iH}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${height}`} className="w-full" style={{ height }}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

// ─── UI Primitives ────────────────────────────────────────────────────────────

function Modal({ title, onClose, children, wide }: {
  title: string; onClose: () => void; children: React.ReactNode; wide?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className={`relative bg-card border border-border rounded-xl shadow-2xl w-full ${wide ? "max-w-2xl" : "max-w-md"} max-h-[90vh] overflow-y-auto`}
        style={{ scrollbarWidth: "none" }}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-border sticky top-0 bg-card z-10">
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          <button onClick={onClose} className="p-1 hover:bg-muted rounded-lg transition-colors">
            <X size={15} className="text-muted-foreground" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-mono text-muted-foreground mb-1.5 uppercase tracking-wide">{label}</label>
      {children}
    </div>
  );
}

const inputCls = "w-full bg-input-background border border-border rounded-lg px-3 py-2 text-xs text-foreground placeholder-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/50 focus:border-primary/50 transition";
const selectCls = "w-full bg-input-background border border-border rounded-lg px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary/50 transition";

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    "On Time": "bg-emerald-500/15 text-emerald-400 border-emerald-500/25",
    Early: "bg-sky-500/15 text-sky-400 border-sky-500/25",
    Late: "bg-amber-500/15 text-amber-400 border-amber-500/25",
    Absent: "bg-red-500/15 text-red-400 border-red-500/25",
    Holiday: "bg-indigo-500/15 text-indigo-400 border-indigo-500/25",
    "On Leave": "bg-violet-500/15 text-violet-400 border-violet-500/25",
    Active: "bg-emerald-500/15 text-emerald-400 border-emerald-500/25",
    Inactive: "bg-slate-500/15 text-slate-400 border-slate-500/25",
    Pending: "bg-amber-500/15 text-amber-400 border-amber-500/25",
    Approved: "bg-emerald-500/15 text-emerald-400 border-emerald-500/25",
    Rejected: "bg-red-500/15 text-red-400 border-red-500/25",
    Present: "bg-emerald-500/15 text-emerald-400 border-emerald-500/25",
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-mono border ${map[status] ?? "bg-muted text-muted-foreground border-border"}`}>
      {status}
    </span>
  );
}

function StatCard({ label, value, sub, icon: Icon, color }: {
  label: string; value: string; sub?: string; icon: React.ElementType; color: string;
}) {
  return (
    <div className="bg-card border border-border rounded-lg p-4 flex gap-3 items-start hover:border-primary/30 transition-colors">
      <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${color}`}>
        <Icon size={16} />
      </div>
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground font-mono uppercase tracking-wider">{label}</p>
        <p className="text-xl font-bold text-foreground mt-0.5 leading-tight">{value}</p>
        {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
      </div>
    </div>
  );
}

function LocationCard({ loc, title = "Location" }: { loc: LocationInfo; title?: string }) {
  return (
    <div className="bg-secondary/50 border border-border rounded-lg p-3 space-y-2">
      <div className="flex items-center justify-between">
        <p className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">{title}</p>
        <a href={loc.mapsUrl} target="_blank" rel="noreferrer"
          className="flex items-center gap-1 text-[10px] font-mono text-primary hover:underline">
          <ExternalLink size={10} /> Open Maps
        </a>
      </div>
      <div className="flex items-start gap-2">
        <MapPin size={13} className="text-primary mt-0.5 shrink-0" />
        <div>
          <p className="text-xs font-semibold text-foreground">{loc.placeName}</p>
          <p className="text-[10px] text-muted-foreground mt-0.5 leading-relaxed">{loc.address}</p>
          <p className="text-[10px] font-mono text-muted-foreground mt-1">
            {loc.lat.toFixed(5)}, {loc.lng.toFixed(5)} · ±{Math.round(loc.accuracy)}m
          </p>
        </div>
      </div>
    </div>
  );
}

// ─── Login Page ───────────────────────────────────────────────────────────────

function LoginPage({ onLogin }: { onLogin: (u: User) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true); setError("");
    await new Promise(r => setTimeout(r, 500));
    const user = USERS.find(u => u.name.toLowerCase().replace(/\s/g, ".") + "@techcorp.ph" === email.toLowerCase());
    if (user && password === "password123") {
      onLogin(user);
    } else {
      setError("Invalid credentials. Use the demo accounts below.");
    }
    setLoading(false);
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-primary/15 border border-primary/25 mb-4">
            <Clock size={22} className="text-primary" />
          </div>
          <h1 className="text-2xl font-bold text-foreground">TimeTrack Pro</h1>
          <p className="text-muted-foreground text-sm mt-1">Employee Attendance System</p>
          <div className="flex items-center justify-center gap-1.5 mt-2">
            <Activity size={11} className="text-emerald-400" />
            <span className="text-[11px] font-mono text-emerald-400">System Online · Asia/Manila (PHT)</span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="bg-card border border-border rounded-xl p-6 space-y-4">
          <Field label="Email Address">
            <input type="email" value={email} onChange={e => setEmail(e.target.value)}
              placeholder="you@techcorp.ph" className={inputCls} required />
          </Field>
          <Field label="Password">
            <input type="password" value={password} onChange={e => setPassword(e.target.value)}
              placeholder="••••••••" className={inputCls} required />
          </Field>
          {error && (
            <div className="flex gap-2 items-start p-3 bg-red-500/10 border border-red-500/20 rounded-lg">
              <AlertCircle size={14} className="text-red-400 mt-0.5 shrink-0" />
              <p className="text-xs text-red-400">{error}</p>
            </div>
          )}
          <button type="submit" disabled={loading}
            className="w-full bg-primary text-primary-foreground rounded-lg py-2.5 text-sm font-semibold hover:bg-primary/90 disabled:opacity-60 active:scale-[0.99] transition-all flex items-center justify-center gap-2">
            {loading ? <RefreshCw size={14} className="animate-spin" /> : <LogIn size={14} />}
            {loading ? "Signing in..." : "Sign In"}
          </button>
        </form>

        <div className="mt-4 p-4 bg-card/50 border border-border/50 rounded-lg">
          <p className="text-xs font-mono text-muted-foreground mb-2">DEMO ACCOUNTS</p>
          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">Employee:</span>
              <button onClick={() => { setEmail("maria.santos@techcorp.ph"); setPassword("password123"); }}
                className="text-primary font-mono hover:underline">maria.santos@techcorp.ph</button>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">Admin:</span>
              <button onClick={() => { setEmail("james.reyes@techcorp.ph"); setPassword("password123"); }}
                className="text-primary font-mono hover:underline">james.reyes@techcorp.ph</button>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">Password:</span>
              <span className="text-primary font-mono">password123</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Force Check-In Gate ──────────────────────────────────────────────────────

type CheckInStep = "intro" | "gps" | "gps_confirm" | "auth_select" | "saving" | "done";
type AuthState = "idle" | "webauthn" | "pin";

function ForceCheckInGate({ user, onComplete }: {
  user: User; onComplete: (record: AttendanceRecord) => void;
}) {
  const [step, setStep] = useState<CheckInStep>("intro");
  const [gpsAttempt, setGpsAttempt] = useState(0);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsStatus, setGpsStatus] = useState("");
  const [gpsFail, setGpsFail] = useState<GPSFailure | null>(null);
  const [ipLoading, setIpLoading] = useState(false);
  const [location, setLocation] = useState<(LocationInfo & { source: GPSSource }) | null>(null);
  const [authState, setAuthState] = useState<AuthState>("idle");
  const [bioLoading, setBioLoading] = useState(false);
  const [bioError, setBioError] = useState("");
  const [bioErrorCode, setBioErrorCode] = useState("");
  const [selectedMethod, setSelectedMethod] = useState<AuthMethod | null>(null);
  const [showPIN, setShowPIN] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [checkinResult, setCheckinResult] = useState<{ timeIn: string; status: string; method: string; accuracy: number } | null>(null);
  const [phtNow, setPhtNow] = useState(new Date());
  const [diagnostics, setDiagnostics] = useState<DiagnosticsInfo | null>(null);
  const platform = detectPlatform();
  const inIframe = isInIframe();

  useEffect(() => {
    const t = setInterval(() => setPhtNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    collectDiagnostics(user.id).then(setDiagnostics);
    ensureDefaultPIN(user.id);
  }, [user.id]);

  const phtTime = fmtTimePHTShort(phtNow);
  const phtD = getPHTDate();
  const arrivalStatus = getArrivalStatus(phtD.getHours(), phtD.getMinutes());
  const statusColor: Record<string, string> = { Early: "text-sky-400", "On Time": "text-emerald-400", Late: "text-amber-400" };

  function clearCredential() {
    try {
      const s = JSON.parse(localStorage.getItem("webauthn_creds") || "{}");
      delete s[user.id];
      localStorage.setItem("webauthn_creds", JSON.stringify(s));
    } catch { /* ignore */ }
    setBioError(""); setBioErrorCode(""); setRetryCount(0);
    collectDiagnostics(user.id).then(setDiagnostics);
    toast.success("Credential cleared — will re-register on next attempt");
  }

  async function doGPS() {
    setStep("gps"); setGpsFail(null); setGpsAttempt(0); setGpsAccuracy(null); setGpsStatus("Starting GPS...");
    const result = await tryMultiAttemptGPS(
      (attempt, accuracy, status) => { setGpsAttempt(attempt); setGpsAccuracy(accuracy); setGpsStatus(status); },
      3, 50
    );
    collectDiagnostics(user.id).then(setDiagnostics);
    if (result.ok) {
      setLocation(result.location);
      setStep("gps_confirm");
    } else {
      setGpsFail(result);
    }
  }

  async function doIPFallback() {
    setIpLoading(true); setGpsFail(null);
    const loc = await tryIPGeolocation();
    setIpLoading(false);
    setLocation(loc ?? { ...MOCK_LOCATION, source: "manual" });
    setStep("gps_confirm");
  }

  function useOfficeFallback() {
    setGpsFail(null);
    setLocation({ ...MOCK_LOCATION, source: "manual" });
    setStep("gps_confirm");
  }

  async function handleAuthMethod(method: AuthMethod) {
    setSelectedMethod(method);
    if (method === "pin") { setShowPIN(true); return; }
    // fingerprint or face → WebAuthn (browser decides which sensor to use)
    setAuthState("webauthn");
    setBioLoading(true); setBioError(""); setBioErrorCode("");
    let result: WebAuthnResult;
    if (hasStoredCredential(user.id)) { result = await webAuthnAuthenticate(); }
    else { result = await webAuthnRegister(user.id, user.name); }
    setBioLoading(false);
    collectDiagnostics(user.id).then(setDiagnostics);
    if (result.success) {
      doSaveCheckin(method === "fingerprint" ? `Fingerprint · ${result.method}` : `Face · ${result.method}`);
    } else {
      setBioError(result.error ?? "Biometric failed");
      setBioErrorCode(result.errorCode ?? "");
      setRetryCount(c => c + 1);
      setAuthState("idle");
    }
  }

  function handlePINSuccess() {
    setShowPIN(false);
    doSaveCheckin("Attendance PIN");
  }

  function handleSimulate() {
    setBioLoading(true);
    setTimeout(() => { setBioLoading(false); doSaveCheckin("Simulated · Demo Mode"); }, 1200);
  }

  function doSaveCheckin(method: string) {
    setStep("saving");
    const now = getPHTDate();
    const timeIn = fmtTimePHTShort(now);
    const ua = navigator.userAgent;
    const browser = /Edg/.test(ua) ? "Edge" : /Chrome/.test(ua) && !/Chromium/.test(ua) ? "Chrome" : /Firefox/.test(ua) ? "Firefox" : /Safari/.test(ua) ? "Safari" : "Browser";
    const status = getArrivalStatus(now.getHours(), now.getMinutes());
    const record: AttendanceRecord = {
      id: String(Date.now()), employeeId: user.employeeId, date: todayStrPHT(),
      timeIn, timeOut: null,
      locationIn: location ?? { ...MOCK_LOCATION, source: "manual" },
      locationOut: null, totalHours: null, overtimeHours: 0, holidayHours: 0,
      status, late: computeLateMinutes(timeIn), earlyMinutes: computeEarlyMinutes(timeIn), undertime: 0,
      fingerprintIn: method, fingerprintOut: null, device: `${platform} · ${browser}`, otStatus: null,
    };
    setCheckinResult({ timeIn, status, method, accuracy: Math.round(location?.accuracy ?? 9999) });
    setTimeout(() => { setStep("done"); setTimeout(() => onComplete(record), 1500); }, 600);
  }

  const STEP_LABELS = ["GPS", "Confirm", "Verify", "Done"];
  const stepIdx = { intro: 0, gps: 0, gps_confirm: 1, auth_select: 2, saving: 2, done: 3 }[step] ?? 0;

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-3 sm:p-6">
      <Toaster theme="dark" position="top-right" richColors />

      {showPIN && <PINModal userId={user.id} onSuccess={handlePINSuccess} onCancel={() => setShowPIN(false)} />}

      {gpsFail && (
        <GPSPermissionModal
          failCode={gpsFail.failCode} message={gpsFail.message}
          onRetry={() => doGPS()}
          onUseIP={doIPFallback}
          onUseOffice={useOfficeFallback}
          ipLoading={ipLoading}
        />
      )}

      <div className="w-full max-w-lg">
        {/* Header */}
        <div className="text-center mb-4">
          <div className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-primary/15 border border-primary/25 mb-2">
            <Clock size={20} className="text-primary" />
          </div>
          <h1 className="text-xl font-bold text-foreground">Check In for Today</h1>
          <p className="text-muted-foreground text-sm mt-0.5">GPS + identity verification required</p>
        </div>

        {/* Step indicator */}
        <div className="flex items-center justify-center gap-2 mb-4 text-[10px] font-mono text-muted-foreground">
          {STEP_LABELS.map((label, idx) => (
            <div key={label} className="flex items-center gap-2">
              {idx > 0 && <div className="w-6 h-px bg-border" />}
              <span className={`flex items-center gap-1 ${idx <= stepIdx ? "text-primary" : ""}`}>
                <span className={`w-4 h-4 rounded-full border flex items-center justify-center text-[8px] font-bold ${idx < stepIdx ? "border-primary bg-primary text-primary-foreground" : idx === stepIdx ? "border-primary bg-primary/20 text-primary" : "border-border"}`}>
                  {idx < stepIdx ? "✓" : idx + 1}
                </span>
                <span className="hidden sm:inline">{label}</span>
              </span>
            </div>
          ))}
        </div>

        <div className="bg-card border border-border rounded-xl p-4 sm:p-5 space-y-4">
          {/* User + PHT time header */}
          <div className="flex items-center justify-between pb-4 border-b border-border">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-full bg-primary/20 flex items-center justify-center text-sm font-bold text-primary">{user.avatar}</div>
              <div>
                <p className="text-sm font-semibold text-foreground">{user.name}</p>
                <p className="text-[10px] font-mono text-muted-foreground">{user.employeeId} · {user.department}</p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-sm font-mono font-bold text-primary">{phtTime}</p>
              <p className={`text-[10px] font-mono font-bold ${statusColor[arrivalStatus] ?? "text-muted-foreground"}`}>{arrivalStatus} · PHT</p>
            </div>
          </div>

          {/* ── INTRO ── */}
          {step === "intro" && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                {[
                  { icon: MapPin, label: "GPS", sub: diagnostics?.geoPermState === "granted" ? "Ready ✓" : diagnostics?.geoPermState === "denied" ? "Blocked ✗" : "Location", ok: diagnostics?.geoPermState === "granted" },
                  { icon: ShieldCheck, label: "Verify", sub: diagnostics?.platformAuthAvailable === true ? "Ready ✓" : inIframe ? "Use PIN" : "Biometric", ok: diagnostics?.platformAuthAvailable === true },
                  { icon: CheckCheck, label: "Check In", sub: "Save record", ok: undefined },
                ].map(({ icon: Icon, label, sub, ok }) => (
                  <div key={label} className="bg-secondary/50 rounded-lg p-3 text-center space-y-1">
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center mx-auto ${ok === true ? "bg-emerald-500/15" : ok === false ? "bg-red-500/15" : "bg-primary/15"}`}>
                      <Icon size={14} className={ok === true ? "text-emerald-400" : ok === false ? "text-red-400" : "text-primary"} />
                    </div>
                    <p className="text-[10px] font-semibold text-foreground">{label}</p>
                    <p className="text-[9px] text-muted-foreground">{sub}</p>
                  </div>
                ))}
              </div>
              {diagnostics?.geoPermState === "denied" && (
                <div className="flex gap-2 p-2.5 bg-red-500/10 border border-red-500/20 rounded-lg">
                  <AlertCircle size={12} className="text-red-400 shrink-0 mt-0.5" />
                  <p className="text-[10px] text-red-400">Location blocked — click 🔒 in address bar → Location → Allow → reload page.</p>
                </div>
              )}
              {inIframe && (
                <div className="flex gap-2 p-2.5 bg-amber-500/10 border border-amber-500/20 rounded-lg">
                  <Info size={12} className="text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[10px] text-amber-400">Preview iframe — GPS &amp; biometrics restricted. Use Attendance PIN or open in a new tab.</p>
                    <button onClick={() => window.open(window.location.href, "_blank")} className="text-[10px] text-primary hover:underline flex items-center gap-1 mt-0.5"><ExternalLink size={9} /> Open in new tab</button>
                  </div>
                </div>
              )}
              <button onClick={doGPS}
                className="w-full bg-primary text-primary-foreground rounded-xl py-3 text-sm font-semibold hover:bg-primary/90 active:scale-[0.99] transition-all flex items-center justify-center gap-2">
                <Navigation size={15} /> Begin Check-In
              </button>
              {diagnostics && <DiagnosticsPanel info={diagnostics} onClearCredential={clearCredential} />}
            </div>
          )}

          {/* ── GPS ACQUIRING ── */}
          {step === "gps" && (
            <div className="space-y-4">
              <div className="flex flex-col items-center py-4 gap-3">
                <div className="relative">
                  <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center">
                    <MapPin size={28} className="text-primary animate-pulse" />
                  </div>
                  <div className="absolute inset-0 rounded-full border-2 border-primary/30 animate-ping" />
                </div>
                <p className="text-sm font-semibold text-foreground">Acquiring Precise GPS</p>
                <p className="text-xs text-muted-foreground text-center">{gpsStatus || "Requesting location..."}</p>
                {gpsAttempt > 0 && (
                  <div className="w-full bg-secondary rounded-lg p-3 space-y-1.5">
                    <div className="flex justify-between text-[10px] font-mono">
                      <span className="text-muted-foreground">Attempt</span>
                      <span className="text-foreground">{gpsAttempt} / 3</span>
                    </div>
                    {gpsAccuracy !== null && (
                      <div className="flex justify-between text-[10px] font-mono items-center">
                        <span className="text-muted-foreground">Accuracy</span>
                        <AccuracyBadge accuracy={gpsAccuracy} />
                      </div>
                    )}
                    <div className="w-full bg-border rounded-full h-1 mt-1">
                      <div className="bg-primary h-1 rounded-full transition-all" style={{ width: `${(gpsAttempt / 3) * 100}%` }} />
                    </div>
                  </div>
                )}
                {gpsAttempt === 0 && <p className="text-[10px] text-muted-foreground text-center">A browser permission prompt should appear.<br/>Please click <strong>Allow</strong> to continue.</p>}
              </div>
            </div>
          )}

          {/* ── GPS CONFIRM ── */}
          {step === "gps_confirm" && location && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 size={14} className={location.source === "gps" ? "text-emerald-400" : "text-amber-400"} />
                <span className="text-xs font-semibold text-foreground">
                  {location.source === "gps" ? "Precise GPS Location Acquired" : location.source === "ip" ? "Approximate Location (IP-Based)" : "Office Location (Manual)"}
                </span>
                {location.source === "gps" && <AccuracyBadge accuracy={location.accuracy} />}
              </div>

              {location.source !== "gps" && (
                <div className="flex gap-2 p-2.5 bg-amber-500/10 border border-amber-500/20 rounded-lg">
                  <Info size={12} className="text-amber-400 shrink-0 mt-0.5" />
                  <p className="text-[10px] text-amber-400">{location.source === "ip" ? "Approximate Location (IP-Based) — accuracy ±5–10 km." : "Office Location fallback used."} Clearly marked in attendance record.</p>
                </div>
              )}

              <LocationCard loc={location} title="Your Current Location" />

              <p className="text-xs text-center text-foreground font-semibold">Is this your current location?</p>

              <div className="grid grid-cols-2 gap-2">
                <button onClick={doGPS}
                  className="flex items-center justify-center gap-2 py-2.5 bg-secondary border border-border rounded-xl text-xs font-semibold text-muted-foreground hover:text-foreground transition-all">
                  <RefreshCw size={13} /> Retry GPS
                </button>
                <button onClick={() => setStep("auth_select")}
                  className="flex items-center justify-center gap-2 py-2.5 bg-primary text-primary-foreground rounded-xl text-xs font-semibold hover:bg-primary/90 transition-all">
                  <CheckCircle2 size={13} /> Confirm Location
                </button>
              </div>
            </div>
          )}

          {/* ── AUTH METHOD SELECT ── */}
          {step === "auth_select" && (
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-[10px] font-mono text-emerald-400">
                <CheckCircle2 size={11} /> Location confirmed
              </div>

              {bioLoading && (
                <div className="flex flex-col items-center py-4 gap-2">
                  <RefreshCw size={22} className="text-primary animate-spin" />
                  <p className="text-xs text-foreground font-semibold">
                    {selectedMethod === "fingerprint" ? "Touch your fingerprint sensor..." : selectedMethod === "face" ? "Look at your camera..." : "Verifying..."}
                  </p>
                  <p className="text-[10px] text-muted-foreground">{getBiometricInstructions(platform)[0]}</p>
                </div>
              )}

              {!bioLoading && (
                <>
                  {bioError && (
                    <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-lg">
                      <p className="text-xs text-red-400 font-semibold">{bioError}</p>
                      {bioErrorCode === "dismissed" && <p className="text-[10px] text-muted-foreground mt-1">{getBiometricInstructions(platform)[0]}</p>}
                      {retryCount >= 2 && <p className="text-[10px] text-amber-400 mt-1">Tip: Use Attendance PIN to proceed.</p>}
                    </div>
                  )}
                  <AuthMethodSelector
                    platform={platform}
                    platformAuthAvailable={diagnostics?.platformAuthAvailable ?? false}
                    inIframe={inIframe}
                    onSelect={handleAuthMethod}
                  />
                  <button onClick={handleSimulate} disabled={bioLoading}
                    className="w-full flex items-center justify-center gap-2 py-2 bg-secondary border border-border rounded-lg text-[10px] font-mono text-muted-foreground hover:text-foreground transition-all">
                    <Fingerprint size={11} /> Simulate Biometric (Demo / Testing)
                  </button>
                  {diagnostics && <DiagnosticsPanel info={diagnostics} onClearCredential={clearCredential} />}
                </>
              )}
            </div>
          )}

          {/* ── SAVING ── */}
          {step === "saving" && (
            <div className="flex flex-col items-center py-8 gap-3">
              <RefreshCw size={26} className="text-primary animate-spin" />
              <p className="text-sm font-semibold text-foreground">Saving attendance record...</p>
            </div>
          )}

          {/* ── DONE ── */}
          {step === "done" && checkinResult && (
            <div className="space-y-4">
              <div className="flex flex-col items-center py-4 gap-3">
                <div className="w-14 h-14 rounded-full bg-emerald-500/20 flex items-center justify-center">
                  <CheckCheck size={28} className="text-emerald-400" />
                </div>
                <p className="text-base font-bold text-foreground">Check-In Successful!</p>
              </div>
              <div className="bg-secondary/50 rounded-xl p-4 grid grid-cols-2 gap-3">
                {[
                  ["Time In", checkinResult.timeIn],
                  ["Status", checkinResult.status],
                  ["Method", checkinResult.method],
                  ["GPS Accuracy", checkinResult.accuracy > 5000 ? "Approx." : `±${checkinResult.accuracy}m`],
                  ["Location", location?.placeName ?? "—"],
                  ["Date", todayStrPHT()],
                ].map(([k, v]) => (
                  <div key={k}>
                    <p className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider">{k}</p>
                    <p className="text-xs font-semibold text-foreground mt-0.5 truncate">{v}</p>
                  </div>
                ))}
              </div>
              <p className="text-[10px] text-muted-foreground text-center">Redirecting to dashboard...</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Check-Out Modal ──────────────────────────────────────────────────────────

function CheckOutModal({ user, todayRecord, onComplete, onClose }: {
  user: User; todayRecord: AttendanceRecord;
  onComplete: (updated: AttendanceRecord) => void; onClose: () => void;
}) {
  const [step, setStep] = useState<"gps" | "biometric" | "saving" | "done">("gps");
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsFail, setGpsFail] = useState<GPSFailure | null>(null);
  const [ipLoading, setIpLoading] = useState(false);
  const [location, setLocation] = useState<(LocationInfo & { source: GPSSource }) | null>(null);
  const [bioLoading, setBioLoading] = useState(false);
  const [bioError, setBioError] = useState("");
  const [bioErrorCode, setBioErrorCode] = useState("");
  const platform = detectPlatform();
  const inIframe = isInIframe();

  useEffect(() => { doGPS(); }, []);

  async function doGPS() {
    setGpsLoading(true); setGpsFail(null);
    const result = await tryBrowserGPS();
    setGpsLoading(false);
    if (result.ok) { setLocation(result.location); }
    else { setGpsFail(result); }
  }

  async function doIPFallback() {
    setIpLoading(true);
    const loc = await tryIPGeolocation();
    setIpLoading(false); setGpsFail(null);
    setLocation(loc ?? { ...MOCK_LOCATION, source: "manual" });
  }

  async function doBiometric() {
    setBioLoading(true); setBioError(""); setBioErrorCode("");
    const result = await webAuthnAuthenticate();
    setBioLoading(false);
    if (result.success) {
      setStep("saving");
      await new Promise(r => setTimeout(r, 700));
      completeCheckout(result.method);
    } else {
      setBioError(result.error ?? "Biometric failed");
      setBioErrorCode(result.errorCode ?? "");
    }
  }

  function simulateBiometric() {
    setBioLoading(true);
    setTimeout(() => { setBioLoading(false); setStep("saving"); setTimeout(() => completeCheckout("Simulated · Demo Mode"), 700); }, 1200);
  }

  function completeCheckout(method: string) {
    const now = getPHTDate();
    const timeOut = fmtTimePHTShort(now);
    const inMins = parseTime12(todayRecord.timeIn);
    const outMins = now.getHours() * 60 + now.getMinutes();
    const totalHours = parseFloat(((outMins - inMins) / 60).toFixed(2));
    const ot = computeOTHours(timeOut);
    const updated: AttendanceRecord = {
      ...todayRecord, timeOut,
      locationOut: location ?? { ...MOCK_LOCATION, source: "manual" },
      totalHours, overtimeHours: parseFloat(ot.toFixed(2)),
      undertime: computeUndertimeMinutes(timeOut),
      fingerprintOut: method, otStatus: ot > 0 ? "Pending" : null,
    };
    setStep("done");
    setTimeout(() => {
      onComplete(updated);
      toast.success(`Checked out at ${timeOut} · ${totalHours}h worked${ot > 0 ? ` · ${ot.toFixed(2)}h OT pending approval` : ""}`);
    }, 500);
  }

  const isBioBlocked = ["iframe", "http", "unsupported", "no_authenticator"].includes(bioErrorCode);

  return (
    <Modal title="Check Out — GPS + Identity Verification" onClose={onClose}>
      {gpsFail && (
        <GPSPermissionModal
          failCode={gpsFail.failCode} message={gpsFail.message}
          onRetry={() => { setGpsFail(null); doGPS(); }}
          onUseIP={doIPFallback}
          onUseOffice={() => { setGpsFail(null); setLocation({ ...MOCK_LOCATION, source: "manual" }); }}
          ipLoading={ipLoading}
        />
      )}
      <div className="space-y-4">
        {step === "gps" && (
          <>
            <div className="flex items-center gap-2">
              <MapPin size={14} className={gpsLoading ? "text-amber-400 animate-pulse" : location ? "text-emerald-400" : "text-muted-foreground"} />
              <span className="text-xs font-mono text-foreground">{gpsLoading ? "Requesting location from GPS sensor..." : location ? "Location acquired" : "Waiting..."}</span>
            </div>
            {gpsLoading && <div className="flex items-center justify-center py-3"><RefreshCw size={18} className="text-primary animate-spin" /></div>}
            {location && (
              <>
                {location.source !== "gps" && (
                  <div className="flex gap-2 p-2.5 bg-amber-500/10 border border-amber-500/20 rounded-lg">
                    <Info size={12} className="text-amber-400 shrink-0 mt-0.5" />
                    <p className="text-[10px] text-amber-400">{location.source === "ip" ? "Approximate Location (IP-Based)" : "Office Location (Manual Fallback)"} — GPS was unavailable.</p>
                  </div>
                )}
                <LocationCard loc={location} title="Check-Out Location" />
                <button onClick={() => setStep("biometric")}
                  className="w-full bg-primary text-primary-foreground rounded-lg py-2.5 text-sm font-semibold hover:bg-primary/90 transition-all flex items-center justify-center gap-2">
                  <Fingerprint size={14} /> Continue to Identity Verification
                </button>
              </>
            )}
          </>
        )}

        {step === "biometric" && (
          <>
            {location && <LocationCard loc={location} title="Check-Out Location" />}
            <div className="pt-3 border-t border-border space-y-3">
              <p className="text-xs font-semibold text-foreground">Identity Verification — {getBiometricLabel(platform)}</p>
              {(inIframe || isBioBlocked) && (
                <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-lg space-y-1">
                  <p className="text-xs text-amber-400 font-semibold">WebAuthn unavailable in this context</p>
                  <p className="text-[10px] text-muted-foreground">{inIframe ? "Running inside a preview iframe — biometrics require a direct browser tab." : "No platform authenticator found."}</p>
                </div>
              )}
              {bioError && !isBioBlocked && (
                <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-lg">
                  <p className="text-xs text-red-400">{bioError}</p>
                  {bioErrorCode === "dismissed" && <p className="text-[10px] text-muted-foreground mt-1">{getBiometricInstructions(platform)[0]}</p>}
                </div>
              )}
              <div className={`grid gap-2 ${inIframe || isBioBlocked ? "grid-cols-1" : "grid-cols-2"}`}>
                {!inIframe && !isBioBlocked && (
                  <button onClick={doBiometric} disabled={bioLoading}
                    className="flex items-center justify-center gap-2 bg-red-500/15 border border-red-500/30 text-red-400 rounded-lg py-2.5 text-xs font-semibold hover:bg-red-500/25 disabled:opacity-50">
                    {bioLoading ? <RefreshCw size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
                    {bioLoading ? "Verifying..." : "Verify & Check Out"}
                  </button>
                )}
                <button onClick={simulateBiometric} disabled={bioLoading}
                  className="flex items-center justify-center gap-2 bg-emerald-500/15 border border-emerald-500/25 text-emerald-400 rounded-lg py-2.5 text-xs font-semibold hover:bg-emerald-500/25 disabled:opacity-50">
                  <Fingerprint size={13} /> {inIframe ? "Simulate & Check Out (Demo)" : "Simulate Biometric"}
                </button>
              </div>
            </div>
          </>
        )}

        {step === "saving" && (
          <div className="flex flex-col items-center py-6 gap-3">
            <RefreshCw size={22} className="text-primary animate-spin" />
            <p className="text-sm text-foreground">Saving check-out record...</p>
          </div>
        )}

        {step === "done" && (
          <div className="flex flex-col items-center py-6 gap-3">
            <div className="w-12 h-12 rounded-full bg-emerald-500/20 flex items-center justify-center">
              <CheckCheck size={24} className="text-emerald-400" />
            </div>
            <p className="text-sm font-semibold text-foreground">Check-Out Complete!</p>
          </div>
        )}
      </div>
    </Modal>
  );
}

// ─── Sidebar ──────────────────────────────────────────────────────────────────

type EmployeePage = "dashboard" | "checkout" | "history" | "schedule";
type AdminPage = "dashboard" | "employees" | "attendance" | "holidays" | "payroll" | "settings";
type AnyPage = EmployeePage | AdminPage;

function Sidebar({ user, page, setPage, onLogout }: {
  user: User; page: AnyPage; setPage: (p: AnyPage) => void; onLogout: () => void;
}) {
  const employeeNav = [
    { id: "dashboard", label: "Dashboard", icon: BarChart2 },
    { id: "checkout", label: "Check Out", icon: LogOut },
    { id: "history", label: "Attendance History", icon: Calendar },
    { id: "schedule", label: "My Schedule", icon: Timer },
  ];
  const adminNav = [
    { id: "dashboard", label: "Dashboard", icon: BarChart2 },
    { id: "employees", label: "Employees", icon: Users },
    { id: "attendance", label: "Attendance Logs", icon: Clock },
    { id: "holidays", label: "Holiday Config", icon: Sun },
    { id: "payroll", label: "Payroll Cutoff", icon: FileText },
    { id: "settings", label: "Settings", icon: Settings },
  ];
  const nav = user.role === "admin" ? adminNav : employeeNav;

  return (
    <aside className="w-56 shrink-0 flex flex-col bg-sidebar border-r border-sidebar-border h-full">
      <div className="px-4 py-4 border-b border-sidebar-border">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-primary/20 flex items-center justify-center">
            <Clock size={14} className="text-primary" />
          </div>
          <div>
            <p className="text-sm font-bold text-foreground leading-none">TimeTrack</p>
            <p className="text-[10px] font-mono text-muted-foreground">PRO · PHT System</p>
          </div>
        </div>
      </div>
      <div className="px-3 py-3 border-b border-sidebar-border">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-primary/20 flex items-center justify-center text-xs font-bold text-primary">{user.avatar}</div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-foreground truncate">{user.name}</p>
            <p className="text-[10px] font-mono text-muted-foreground">{user.employeeId}</p>
          </div>
          <div className={`ml-auto w-1.5 h-1.5 rounded-full ${user.role === "admin" ? "bg-amber-400" : "bg-emerald-400"}`} />
        </div>
      </div>
      <nav className="flex-1 px-2 py-3 space-y-0.5 overflow-y-auto" style={{ scrollbarWidth: "none" }}>
        <p className="px-2 py-1 text-[10px] font-mono text-muted-foreground uppercase tracking-wider mb-1">
          {user.role === "admin" ? "Admin Panel" : "My Workspace"}
        </p>
        {nav.map(({ id, label, icon: Icon }) => (
          <button key={id} onClick={() => setPage(id as AnyPage)}
            className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-all ${page === id ? "bg-primary/15 text-primary" : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"}`}>
            <Icon size={14} />
            {label}
            {page === id && <ChevronRight size={10} className="ml-auto" />}
          </button>
        ))}
      </nav>
      <div className="px-3 py-3 border-t border-sidebar-border">
        <button onClick={onLogout} className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-muted-foreground hover:text-red-400 hover:bg-red-500/10 transition-all">
          <LogOut size={13} /> Sign Out
        </button>
      </div>
    </aside>
  );
}

// ─── Topbar ───────────────────────────────────────────────────────────────────

function Topbar({ title, user, unreadCount, onBell }: {
  title: string; user: User; unreadCount: number; onBell: () => void;
}) {
  const [time, setTime] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  return (
    <header className="h-12 px-5 flex items-center justify-between border-b border-border bg-card/40 backdrop-blur-sm shrink-0">
      <h1 className="text-sm font-semibold text-foreground">{title}</h1>
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-1.5 text-xs font-mono text-muted-foreground">
          <Activity size={12} className="text-emerald-400" />
          <span className="text-foreground">{fmtTimePHT(time)}</span>
          <span className="text-[10px]">PHT</span>
        </div>
        <button onClick={onBell} className="relative p-1.5 hover:bg-muted rounded-lg transition-colors">
          <Bell size={14} className="text-muted-foreground" />
          {unreadCount > 0 && <span className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-primary rounded-full text-[9px] font-bold text-primary-foreground flex items-center justify-center">{unreadCount}</span>}
        </button>
        <div className="w-7 h-7 rounded-full bg-primary/20 flex items-center justify-center text-xs font-bold text-primary">{user.avatar}</div>
      </div>
    </header>
  );
}

// ─── Notifications Panel ──────────────────────────────────────────────────────

function NotificationsPanel({ notifications, onUpdate, onClose }: {
  notifications: Notification[]; onUpdate: (n: Notification[]) => void; onClose: () => void;
}) {
  const unread = notifications.filter(n => !n.read).length;
  const iconMap: Record<string, React.ElementType> = {
    checkin: CheckCircle2, checkout: LogOut, "ot-request": TrendingUp,
    "ot-approved": ThumbsUp, "ot-rejected": ThumbsDown, geofence: MapPin, manual: FileText, late: AlertCircle,
  };
  const colorMap: Record<string, string> = {
    checkin: "text-emerald-400", checkout: "text-sky-400", "ot-request": "text-amber-400",
    "ot-approved": "text-emerald-400", "ot-rejected": "text-red-400", geofence: "text-red-400", manual: "text-indigo-400", late: "text-amber-400",
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative w-80 bg-card border-l border-border h-full flex flex-col shadow-2xl">
        <div className="px-4 py-3 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bell size={14} className="text-primary" />
            <span className="text-sm font-semibold text-foreground">Notifications</span>
            {unread > 0 && <span className="bg-primary text-primary-foreground text-[10px] font-bold px-1.5 py-0.5 rounded-full">{unread}</span>}
          </div>
          <div className="flex items-center gap-2">
            {unread > 0 && <button onClick={() => onUpdate(notifications.map(n => ({ ...n, read: true })))} className="text-[10px] font-mono text-primary hover:underline">Mark all read</button>}
            <button onClick={onClose} className="p-1 hover:bg-muted rounded-lg"><X size={13} className="text-muted-foreground" /></button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-border/40" style={{ scrollbarWidth: "none" }}>
          {notifications.length === 0 && (
            <div className="flex flex-col items-center justify-center h-32 text-muted-foreground">
              <CheckCheck size={20} className="mb-2 opacity-40" /><p className="text-xs">All caught up!</p>
            </div>
          )}
          {notifications.map(n => {
            const Icon = iconMap[n.type] ?? Info;
            return (
              <div key={n.id} className={`px-4 py-3 flex gap-3 items-start hover:bg-secondary/20 ${!n.read ? "bg-primary/5" : ""}`}>
                <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 bg-card border border-border mt-0.5 ${colorMap[n.type] ?? ""}`}>
                  <Icon size={12} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className={`text-xs leading-snug ${!n.read ? "text-foreground" : "text-muted-foreground"}`}>{n.message}</p>
                  <p className="text-[10px] font-mono text-muted-foreground mt-1">{n.time}</p>
                </div>
                <button onClick={() => onUpdate(notifications.filter(x => x.id !== n.id))} className="p-1 hover:bg-red-500/10 rounded">
                  <X size={10} className="text-muted-foreground hover:text-red-400" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ─── Employee Dashboard ───────────────────────────────────────────────────────

function EmployeeDashboard({ user, attendance, onNavigateTo }: {
  user: User; attendance: AttendanceRecord[]; onNavigateTo: (p: AnyPage) => void;
}) {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const myRecords = attendance.filter(r => r.employeeId === user.employeeId);
  const todayStr = todayStrPHT();
  const todayRecord = myRecords.find(r => r.date === todayStr);
  const totalHours = myRecords.reduce((s, r) => s + (r.totalHours ?? 0), 0);
  const totalOT = myRecords.reduce((s, r) => s + r.overtimeHours, 0);

  const workedMs = todayRecord && !todayRecord.timeOut ? (() => {
    const phtNow = getPHTDate();
    const mins = parseTime12(todayRecord.timeIn);
    const refDate = new Date(phtNow);
    refDate.setHours(Math.floor(mins / 60), mins % 60, 0, 0);
    return Math.max(0, phtNow.getTime() - refDate.getTime());
  })() : null;

  const wH = workedMs != null ? Math.floor(workedMs / 3600000) : 0;
  const wM = workedMs != null ? Math.floor((workedMs % 3600000) / 60000) : 0;
  const wS = workedMs != null ? Math.floor((workedMs % 60000) / 1000) : 0;

  const statusColor: Record<string, string> = {
    Early: "text-sky-400", "On Time": "text-emerald-400", Late: "text-amber-400",
  };

  const chartData = myRecords.filter(r => r.totalHours).slice(0, 7).reverse().map(r => ({
    date: r.date.slice(5), v: r.totalHours ?? 0,
  }));

  return (
    <div className="p-6 space-y-5">
      {/* PHT Attendance Card */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-card border border-border rounded-xl p-5">
          <div className="flex items-center justify-between mb-1">
            <p className="text-xs font-mono text-muted-foreground uppercase tracking-wider">Today&apos;s Attendance</p>
            <div className="flex items-center gap-1.5">
              <Activity size={11} className="text-emerald-400" />
              <span className="text-[10px] font-mono text-emerald-400">Asia/Manila · PHT</span>
            </div>
          </div>
          <p className="text-4xl font-mono font-bold text-foreground">{fmtTimePHT(now)}</p>
          <p className="text-xs text-muted-foreground mt-1">{fmtDatePHT(now)}</p>
          <div className="grid grid-cols-4 gap-3 mt-4 pt-4 border-t border-border">
            <div>
              <p className="text-[10px] font-mono text-muted-foreground uppercase">Check In</p>
              <p className="text-sm font-bold text-foreground mt-1">{todayRecord?.timeIn ?? "—"}</p>
            </div>
            <div>
              <p className="text-[10px] font-mono text-muted-foreground uppercase">Check Out</p>
              <p className="text-sm font-bold text-foreground mt-1">{todayRecord?.timeOut ?? "Not yet"}</p>
            </div>
            <div>
              <p className="text-[10px] font-mono text-muted-foreground uppercase">Working Hrs</p>
              {workedMs != null ? (
                <p className="text-sm font-bold text-primary font-mono mt-1">
                  {String(wH).padStart(2, "0")}:{String(wM).padStart(2, "0")}:{String(wS).padStart(2, "0")}
                </p>
              ) : (
                <p className="text-sm font-bold text-foreground mt-1">{todayRecord?.totalHours != null ? todayRecord.totalHours + "h" : "—"}</p>
              )}
            </div>
            <div>
              <p className="text-[10px] font-mono text-muted-foreground uppercase">Status</p>
              <p className={`text-sm font-bold mt-1 ${todayRecord ? statusColor[todayRecord.status] ?? "text-foreground" : "text-muted-foreground"}`}>
                {todayRecord?.status ?? "—"}
              </p>
            </div>
          </div>
        </div>
        <div className="bg-card border border-border rounded-xl p-5 flex flex-col">
          <p className="text-xs font-mono text-muted-foreground uppercase tracking-wider mb-3">Check-In Location</p>
          {todayRecord?.locationIn ? (
            <LocationCard loc={todayRecord.locationIn} />
          ) : (
            <div className="flex-1 flex items-center justify-center text-muted-foreground text-xs">No record today</div>
          )}
          {todayRecord && !todayRecord.timeOut && (
            <button onClick={() => onNavigateTo("checkout")}
              className="mt-3 w-full flex items-center justify-center gap-2 bg-red-500/15 border border-red-500/30 text-red-400 rounded-lg py-2 text-xs font-semibold hover:bg-red-500/25 transition-all">
              <LogOut size={13} /> Check Out Now
            </button>
          )}
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="Month Hours" value={totalHours.toFixed(1) + "h"} sub="June cutoff 1" icon={Clock} color="bg-sky-500/15 text-sky-400" />
        <StatCard label="Overtime" value={totalOT.toFixed(1) + "h"} sub="This period" icon={TrendingUp} color="bg-indigo-500/15 text-indigo-400" />
        <StatCard label="Days Present" value={String(myRecords.filter(r => r.status !== "Absent").length)} sub="This month" icon={CheckCircle2} color="bg-emerald-500/15 text-emerald-400" />
        <StatCard label="Late Count" value={String(myRecords.filter(r => r.status === "Late").length)} sub="This month" icon={AlertCircle} color="bg-amber-500/15 text-amber-400" />
      </div>

      {/* Sparkline */}
      {chartData.length > 1 && (
        <div className="bg-card border border-border rounded-xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-mono text-muted-foreground uppercase tracking-wider">Hours Worked — Recent Days</h3>
            <div className="flex gap-3 text-[10px] font-mono text-muted-foreground">
              {chartData.map(d => (
                <span key={d.date}>{d.date}: <span className="text-primary">{d.v}h</span></span>
              ))}
            </div>
          </div>
          <SparkLine data={chartData.map(d => ({ v: d.v }))} dataKey="v" color="#00d4aa" height={64} />
        </div>
      )}

      {/* Biometric status */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-card border border-border rounded-xl p-5">
          <p className="text-xs font-mono text-muted-foreground uppercase tracking-wider mb-3">Fingerprint Status</p>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-emerald-500/15 flex items-center justify-center">
              <ShieldCheck size={18} className="text-emerald-400" />
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">Verified</p>
              <p className="text-xs text-muted-foreground">{todayRecord?.fingerprintIn ?? "Not verified today"}</p>
              {todayRecord && <p className="text-[10px] font-mono text-muted-foreground mt-0.5">Check-in: {todayRecord.timeIn}</p>}
            </div>
          </div>
        </div>
        <div className="bg-card border border-border rounded-xl p-5">
          <p className="text-xs font-mono text-muted-foreground uppercase tracking-wider mb-3">Work Schedule</p>
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">Shift</span>
              <span className="font-mono text-foreground">7:00 AM – 4:00 PM</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">Timezone</span>
              <span className="font-mono text-foreground">Asia/Manila (PHT)</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">Days</span>
              <span className="font-mono text-foreground">Monday – Friday</span>
            </div>
            <div className="flex justify-between text-xs">
              <span className="text-muted-foreground">Core Hours</span>
              <span className="font-mono text-primary">9 hours</span>
            </div>
          </div>
        </div>
      </div>

      {/* Recent attendance */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-border flex items-center justify-between">
          <h3 className="text-xs font-mono text-muted-foreground uppercase tracking-wider">Recent Attendance</h3>
          <button onClick={() => onNavigateTo("history")} className="text-[10px] font-mono text-primary hover:underline">View All</button>
        </div>
        <div className="divide-y divide-border/50">
          {myRecords.slice(0, 5).map(r => (
            <div key={r.id} className="flex items-center justify-between px-5 py-3 hover:bg-secondary/20 transition-colors">
              <div className="flex items-center gap-3">
                <StatusBadge status={r.status} />
                <span className="text-xs font-mono text-muted-foreground">{r.date}</span>
              </div>
              <div className="flex items-center gap-4 text-xs font-mono">
                <span className="text-foreground">{r.timeIn}</span>
                <span className="text-muted-foreground">→</span>
                <span className="text-foreground">{r.timeOut ?? <span className="text-primary animate-pulse">Active</span>}</span>
                <span className={r.overtimeHours > 0 ? "text-indigo-400" : "text-muted-foreground"}>
                  {r.totalHours != null ? r.totalHours + "h" : "—"}
                </span>
              </div>
            </div>
          ))}
          {myRecords.length === 0 && <div className="px-5 py-8 text-center text-xs text-muted-foreground">No attendance records yet</div>}
        </div>
      </div>
    </div>
  );
}

// ─── Check-Out Page ───────────────────────────────────────────────────────────

function CheckOutPage({ user, attendance, onUpdate }: {
  user: User; attendance: AttendanceRecord[]; onUpdate: (r: AttendanceRecord[]) => void;
}) {
  const todayStr = todayStrPHT();
  const todayRecord = attendance.find(r => r.employeeId === user.employeeId && r.date === todayStr);
  const [showModal, setShowModal] = useState(false);

  if (!todayRecord) return (
    <div className="p-6"><div className="bg-card border border-border rounded-xl p-8 text-center text-muted-foreground text-sm">No check-in found for today. Please check in first.</div></div>
  );

  if (todayRecord.timeOut) return (
    <div className="p-6 space-y-4 max-w-lg">
      <div className="bg-card border border-border rounded-xl p-5">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-full bg-emerald-500/15 flex items-center justify-center">
            <CheckCheck size={18} className="text-emerald-400" />
          </div>
          <div>
            <p className="text-sm font-semibold text-foreground">Already Checked Out</p>
            <p className="text-xs text-muted-foreground">{todayStr}</p>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-4 text-center">
          <div><p className="text-[10px] font-mono text-muted-foreground uppercase">Time In</p><p className="text-sm font-bold text-foreground mt-1">{todayRecord.timeIn}</p></div>
          <div><p className="text-[10px] font-mono text-muted-foreground uppercase">Time Out</p><p className="text-sm font-bold text-foreground mt-1">{todayRecord.timeOut}</p></div>
          <div><p className="text-[10px] font-mono text-muted-foreground uppercase">Total Hrs</p><p className="text-sm font-bold text-primary mt-1">{todayRecord.totalHours}h</p></div>
        </div>
        {todayRecord.locationOut && <div className="mt-4"><LocationCard loc={todayRecord.locationOut} title="Check-Out Location" /></div>}
      </div>
    </div>
  );

  return (
    <div className="p-6 space-y-4 max-w-lg">
      <div className="bg-card border border-border rounded-xl p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Check Out</h2>
          <p className="text-xs text-muted-foreground mt-0.5">Biometric verification + GPS required</p>
        </div>
        <div className="grid grid-cols-3 gap-3 text-center border-t border-border pt-4">
          <div><p className="text-[10px] font-mono text-muted-foreground uppercase">Checked In</p><p className="text-sm font-bold text-foreground mt-1">{todayRecord.timeIn}</p></div>
          <div><p className="text-[10px] font-mono text-muted-foreground uppercase">Status</p><div className="mt-1"><StatusBadge status={todayRecord.status} /></div></div>
          <div><p className="text-[10px] font-mono text-muted-foreground uppercase">Biometric</p><p className="text-[10px] text-emerald-400 mt-1 font-mono">Verified</p></div>
        </div>
        <LocationCard loc={todayRecord.locationIn} title="Check-In Location" />
        <button onClick={() => setShowModal(true)}
          className="w-full flex items-center justify-center gap-2 bg-red-500/15 border border-red-500/30 text-red-400 rounded-lg py-3 text-sm font-semibold hover:bg-red-500/25 active:scale-[0.99] transition-all">
          <LogOut size={15} /> Check Out Now
        </button>
      </div>
      {showModal && (
        <CheckOutModal
          user={user}
          todayRecord={todayRecord}
          onComplete={(updated) => {
            onUpdate(attendance.map(r => r.id === todayRecord.id ? updated : r));
            setShowModal(false);
          }}
          onClose={() => setShowModal(false)}
        />
      )}
    </div>
  );
}

// ─── Attendance History Page ──────────────────────────────────────────────────

function AttendanceHistoryPage({ attendance, employeeId, isAdmin, onUpdateOT }: {
  attendance: AttendanceRecord[]; employeeId?: string; isAdmin?: boolean;
  onUpdateOT?: (id: string, status: OTStatus) => void;
}) {
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [monthFilter, setMonthFilter] = useState("");
  const [page, setPage] = useState(1);
  const PER_PAGE = 10;

  const base = useMemo(() => attendance.filter(r => !employeeId || r.employeeId === employeeId), [attendance, employeeId]);

  const filtered = useMemo(() => base.filter(r => {
    if (filter !== "all" && r.status.toLowerCase() !== filter) return false;
    if (monthFilter && !r.date.startsWith(monthFilter)) return false;
    if (search && !r.date.includes(search) && !r.locationIn.placeName.toLowerCase().includes(search.toLowerCase()) && !r.employeeId.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  }), [base, filter, search, monthFilter]);

  const totalPages = Math.ceil(filtered.length / PER_PAGE);
  const paged = filtered.slice((page - 1) * PER_PAGE, page * PER_PAGE);

  function handleExport() {
    exportCSV("attendance_history.csv",
      ["Date", "Emp ID", "Status", "Time In", "Time Out", "Total Hrs", "Late (min)", "OT Hrs", "Undertime (min)", "Check-In Place", "Check-Out Place", "Fingerprint In"],
      filtered.map(r => [r.date, r.employeeId, r.status, r.timeIn, r.timeOut ?? "", r.totalHours ?? "", r.late, r.overtimeHours, r.undertime, r.locationIn.placeName, r.locationOut?.placeName ?? "", r.fingerprintIn])
    );
    toast.success("Exported to CSV");
  }

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">{isAdmin ? "Attendance Logs" : "My Attendance History"}</h2>
          <p className="text-xs text-muted-foreground">{filtered.length} records</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1 bg-secondary rounded-lg px-3 py-1.5">
            <Search size={12} className="text-muted-foreground" />
            <input value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} placeholder="Search..." className="bg-transparent text-xs text-foreground placeholder-muted-foreground outline-none w-32" />
            {search && <button onClick={() => setSearch("")}><X size={11} className="text-muted-foreground" /></button>}
          </div>
          <input type="month" value={monthFilter} onChange={e => { setMonthFilter(e.target.value); setPage(1); }}
            className="bg-secondary border border-border rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none" />
          <button onClick={handleExport} className="flex items-center gap-1.5 px-3 py-1.5 bg-primary/15 border border-primary/25 rounded-lg text-xs text-primary font-semibold hover:bg-primary/25">
            <Download size={12} /> Export CSV
          </button>
          <button onClick={() => { window.print(); toast.info("Print dialog opened"); }}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-secondary rounded-lg text-xs text-muted-foreground hover:text-foreground">
            <Download size={12} /> PDF
          </button>
        </div>
      </div>

      <div className="flex gap-1.5 flex-wrap">
        {["all", "Early", "On Time", "Late", "Absent", "Holiday"].map(f => (
          <button key={f} onClick={() => { setFilter(f === "all" ? "all" : f); setPage(1); }}
            className={`px-3 py-1 rounded-lg text-xs font-mono transition-all ${filter === f || (f === "all" && filter === "all") ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-secondary"}`}>
            {f}
          </button>
        ))}
      </div>

      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border bg-secondary/30">
                {isAdmin && <th className="px-3 py-2 text-left text-[10px] font-mono text-muted-foreground uppercase tracking-wider">Emp ID</th>}
                <th className="px-3 py-2 text-left text-[10px] font-mono text-muted-foreground uppercase">Date</th>
                <th className="px-3 py-2 text-left text-[10px] font-mono text-muted-foreground uppercase">Status</th>
                <th className="px-3 py-2 text-left text-[10px] font-mono text-muted-foreground uppercase">Time In</th>
                <th className="px-3 py-2 text-left text-[10px] font-mono text-muted-foreground uppercase">Time Out</th>
                <th className="px-3 py-2 text-left text-[10px] font-mono text-muted-foreground uppercase">Total</th>
                <th className="px-3 py-2 text-left text-[10px] font-mono text-muted-foreground uppercase">Late</th>
                <th className="px-3 py-2 text-left text-[10px] font-mono text-muted-foreground uppercase">OT</th>
                <th className="px-3 py-2 text-left text-[10px] font-mono text-muted-foreground uppercase">Location</th>
                <th className="px-3 py-2 text-left text-[10px] font-mono text-muted-foreground uppercase">Biometric</th>
                {isAdmin && <th className="px-3 py-2 text-left text-[10px] font-mono text-muted-foreground uppercase">OT Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {paged.map((r, i) => (
                <tr key={r.id} className={`hover:bg-secondary/20 transition-colors ${i % 2 === 0 ? "" : "bg-secondary/5"}`}>
                  {isAdmin && <td className="px-3 py-2.5 font-mono text-muted-foreground">{r.employeeId}</td>}
                  <td className="px-3 py-2.5 font-mono text-muted-foreground">{r.date}</td>
                  <td className="px-3 py-2.5"><StatusBadge status={r.status} /></td>
                  <td className="px-3 py-2.5 font-mono text-foreground">{r.timeIn}</td>
                  <td className="px-3 py-2.5 font-mono text-foreground">{r.timeOut ?? "—"}</td>
                  <td className="px-3 py-2.5 font-mono text-foreground">{r.totalHours != null ? r.totalHours + "h" : <span className="text-primary text-[10px] animate-pulse">Active</span>}</td>
                  <td className={`px-3 py-2.5 font-mono ${r.late > 0 ? "text-amber-400" : "text-muted-foreground"}`}>{r.late > 0 ? r.late + "m" : "—"}</td>
                  <td className={`px-3 py-2.5 font-mono ${r.overtimeHours > 0 ? "text-indigo-400" : "text-muted-foreground"}`}>{r.overtimeHours > 0 ? r.overtimeHours + "h" : "—"}</td>
                  <td className="px-3 py-2.5 max-w-32">
                    <a href={r.locationIn.mapsUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-[10px] text-primary hover:underline truncate">
                      <MapPin size={9} /> {r.locationIn.placeName}
                    </a>
                  </td>
                  <td className="px-3 py-2.5">
                    {r.fingerprintIn ? (
                      <span className="flex items-center gap-1 text-[10px] text-emerald-400 font-mono">
                        <ShieldCheck size={9} /> Verified
                      </span>
                    ) : <span className="text-[10px] text-muted-foreground">—</span>}
                  </td>
                  {isAdmin && (
                    <td className="px-3 py-2.5">
                      {r.otStatus === "Pending" && onUpdateOT ? (
                        <div className="flex gap-1">
                          <button onClick={() => { onUpdateOT(r.id, "Approved"); toast.success(`OT approved`); }} className="p-1 bg-emerald-500/15 rounded hover:bg-emerald-500/25" title="Approve">
                            <ThumbsUp size={10} className="text-emerald-400" />
                          </button>
                          <button onClick={() => { onUpdateOT(r.id, "Rejected"); toast.error(`OT rejected`); }} className="p-1 bg-red-500/15 rounded hover:bg-red-500/25" title="Reject">
                            <ThumbsDown size={10} className="text-red-400" />
                          </button>
                        </div>
                      ) : r.otStatus ? <StatusBadge status={r.otStatus} /> : <span className="text-muted-foreground">—</span>}
                    </td>
                  )}
                </tr>
              ))}
              {paged.length === 0 && (
                <tr><td colSpan={12} className="px-5 py-10 text-center text-muted-foreground text-xs font-mono">No records match your filters</td></tr>
              )}
            </tbody>
          </table>
        </div>
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-5 py-3 border-t border-border">
            <span className="text-[10px] font-mono text-muted-foreground">Page {page} of {totalPages} · {filtered.length} records</span>
            <div className="flex gap-1">
              <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} className="px-3 py-1 bg-secondary rounded text-xs disabled:opacity-40 hover:bg-muted transition-colors">Prev</button>
              <button onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages} className="px-3 py-1 bg-secondary rounded text-xs disabled:opacity-40 hover:bg-muted transition-colors">Next</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Schedule Page ────────────────────────────────────────────────────────────

function SchedulePage({ user }: { user: User }) {
  const today = getPHTDate().toLocaleDateString("en-US", { weekday: "long" });
  const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const rules = [
    { label: "Before 7:00 AM", status: "Early", color: "text-sky-400" },
    { label: "Exactly 7:00 AM", status: "On Time", color: "text-emerald-400" },
    { label: "After 7:00 AM", status: "Late", color: "text-amber-400" },
    { label: "After 4:00 PM (Out)", status: "Overtime", color: "text-indigo-400" },
  ];

  return (
    <div className="p-6 space-y-5 max-w-xl">
      <div className="bg-card border border-border rounded-xl p-5">
        <h3 className="text-xs font-mono text-muted-foreground uppercase tracking-wider mb-4">Weekly Schedule</h3>
        <div className="space-y-2">
          {days.map(day => {
            const isWork = !["Saturday", "Sunday"].includes(day);
            const isToday = day === today;
            return (
              <div key={day} className={`flex items-center justify-between p-3 rounded-lg ${isToday ? "bg-primary/10 border border-primary/20" : "bg-secondary/40"}`}>
                <div className="flex items-center gap-3">
                  <div className={`w-2 h-2 rounded-full ${isToday ? "bg-primary" : isWork ? "bg-emerald-500/60" : "bg-muted-foreground/30"}`} />
                  <span className={`text-xs font-medium ${isToday ? "text-primary" : "text-foreground"}`}>{day}</span>
                  {isToday && <span className="text-[10px] font-mono text-primary bg-primary/10 px-1.5 py-0.5 rounded">TODAY</span>}
                </div>
                {isWork ? (
                  <span className="text-xs font-mono text-foreground">7:00 AM – 4:00 PM · 9h</span>
                ) : (
                  <span className="text-xs font-mono text-muted-foreground/50">Rest Day</span>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div className="bg-card border border-border rounded-xl p-5">
        <h3 className="text-xs font-mono text-muted-foreground uppercase tracking-wider mb-4">Status Rules — Philippine Time</h3>
        <div className="space-y-2">
          {rules.map(r => (
            <div key={r.status} className="flex items-center justify-between p-3 bg-secondary/40 rounded-lg">
              <span className="text-xs text-muted-foreground">{r.label}</span>
              <span className={`text-xs font-bold font-mono ${r.color}`}>{r.status}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── Admin Dashboard ──────────────────────────────────────────────────────────

function AdminDashboard({ employees, attendance, onNavigate, onUpdateOT }: {
  employees: Employee[]; attendance: AttendanceRecord[];
  onNavigate: (p: AnyPage) => void;
  onUpdateOT: (id: string, status: OTStatus) => void;
}) {
  const [statusFilter, setStatusFilter] = useState("all");
  const [filterOpen, setFilterOpen] = useState(false);
  const todayStr = todayStrPHT();
  const todayAtt = attendance.filter(r => r.date === todayStr);

  const present = todayAtt.filter(r => r.status === "On Time" || r.status === "Early").length;
  const late = todayAtt.filter(r => r.status === "Late").length;
  const absent = employees.filter(e => e.status === "Active" && !todayAtt.find(r => r.employeeId === e.employeeId)).length;
  const totalOT = attendance.reduce((s, r) => s + r.overtimeHours, 0);

  const displayRecords = useMemo(() => {
    const merged = employees.filter(e => e.status === "Active").map(e => {
      const rec = todayAtt.find(r => r.employeeId === e.employeeId);
      return { ...e, timeIn: rec?.timeIn ?? "—", attStatus: rec?.status ?? "Absent", mapsUrl: rec?.locationIn.mapsUrl };
    });
    if (statusFilter === "all") return merged;
    return merged.filter(e => e.attStatus === statusFilter);
  }, [employees, todayAtt, statusFilter]);

  function exportReport() {
    exportCSV(`admin_report_${todayStr}.csv`,
      ["Emp ID", "Name", "Dept", "Status", "Time In", "Maps URL"],
      displayRecords.map(e => [e.employeeId, `${e.firstName} ${e.lastName}`, e.department, e.attStatus, e.timeIn, e.mapsUrl ?? ""])
    );
    toast.success("Report exported");
  }

  const pendingOT = attendance.filter(r => r.otStatus === "Pending");

  return (
    <div className="p-6 space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Admin Dashboard</h2>
          <p className="text-xs text-muted-foreground">{fmtDatePHT(new Date())} · June 1–15 cutoff</p>
        </div>
        <button onClick={exportReport}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-primary/15 border border-primary/25 rounded-lg text-xs text-primary font-semibold hover:bg-primary/25 transition-colors">
          <Download size={12} /> Export Today
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="Active Employees" value={String(employees.filter(e => e.status === "Active").length)} sub="Total headcount" icon={Users} color="bg-sky-500/15 text-sky-400" />
        <StatCard label="Present Today" value={String(present + late)} sub={`${late} late · ${present} on time/early`} icon={CheckCircle2} color="bg-emerald-500/15 text-emerald-400" />
        <StatCard label="Absent Today" value={String(absent)} sub="Not checked in" icon={AlertCircle} color="bg-amber-500/15 text-amber-400" />
        <StatCard label="Pending OT" value={String(pendingOT.length)} sub="Awaiting approval" icon={TrendingUp} color="bg-indigo-500/15 text-indigo-400" />
      </div>

      {/* BarChart — single series per Bar, safe from duplicate key bug */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-card border border-border rounded-xl p-5">
          <h3 className="text-xs font-mono text-muted-foreground uppercase tracking-wider mb-4">Daily Attendance — This Week</h3>
          <ResponsiveContainer width="100%" height={150}>
            <BarChart data={DAILY_CHART} margin={{ top: 4, right: 4, bottom: 0, left: -20 }} barSize={12}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.04)" />
              <XAxis dataKey="day" tick={{ fill: "#6b7fa8", fontSize: 10, fontFamily: "JetBrains Mono" }} />
              <YAxis tick={{ fill: "#6b7fa8", fontSize: 10, fontFamily: "JetBrains Mono" }} />
              <Tooltip contentStyle={{ background: "#131e35", border: "1px solid rgba(255,255,255,0.07)", borderRadius: "8px", fontSize: "11px", fontFamily: "JetBrains Mono" }} />
              <Bar dataKey="present" name="Present" fill="#00d4aa" radius={[3, 3, 0, 0]} />
              <Bar dataKey="late" name="Late" fill="#f59e0b" radius={[3, 3, 0, 0]} />
              <Bar dataKey="early" name="Early" fill="#38bdf8" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
          <div className="flex gap-4 mt-2">
            {[["Present", "#00d4aa"], ["Late", "#f59e0b"], ["Early", "#38bdf8"]].map(([l, c]) => (
              <div key={l} className="flex items-center gap-1.5 text-[10px] font-mono text-muted-foreground">
                <span className="w-2 h-2 rounded-sm inline-block" style={{ background: c }} /> {l}
              </div>
            ))}
          </div>
        </div>
        <div className="bg-card border border-border rounded-xl p-5">
          <h3 className="text-xs font-mono text-muted-foreground uppercase tracking-wider mb-3">OT Hours This Month</h3>
          {attendance.filter(r => r.overtimeHours > 0).length === 0 ? (
            <div className="flex items-center justify-center h-32 text-muted-foreground text-xs">No overtime recorded</div>
          ) : (
            <>
              <SparkLine
                data={attendance.filter(r => r.overtimeHours > 0).slice(-10).map(r => ({ v: r.overtimeHours }))}
                dataKey="v" color="#6366f1" height={100}
              />
              <p className="text-xs font-mono text-muted-foreground mt-2">
                Total: <span className="text-indigo-400">{totalOT.toFixed(1)}h</span> overtime this period
              </p>
            </>
          )}
        </div>
      </div>

      {/* Pending OT approvals */}
      {pendingOT.length > 0 && (
        <div className="bg-card border border-border rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-border">
            <h3 className="text-xs font-mono text-muted-foreground uppercase tracking-wider">Pending OT Approvals</h3>
          </div>
          <div className="divide-y divide-border/40">
            {pendingOT.map(r => {
              const emp = employees.find(e => e.employeeId === r.employeeId);
              return (
                <div key={r.id} className="flex items-center justify-between px-5 py-3 text-xs">
                  <div>
                    <span className="font-medium text-foreground">{emp?.firstName} {emp?.lastName}</span>
                    <span className="font-mono text-muted-foreground ml-2">{r.date} · {r.overtimeHours}h OT</span>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => { onUpdateOT(r.id, "Approved"); toast.success("OT approved"); }}
                      className="flex items-center gap-1 px-2.5 py-1 bg-emerald-500/15 text-emerald-400 rounded-lg hover:bg-emerald-500/25 transition-colors text-[10px] font-mono">
                      <ThumbsUp size={10} /> Approve
                    </button>
                    <button onClick={() => { onUpdateOT(r.id, "Rejected"); toast.error("OT rejected"); }}
                      className="flex items-center gap-1 px-2.5 py-1 bg-red-500/15 text-red-400 rounded-lg hover:bg-red-500/25 transition-colors text-[10px] font-mono">
                      <ThumbsDown size={10} /> Reject
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Live attendance log */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-border flex items-center justify-between">
          <h3 className="text-xs font-mono text-muted-foreground uppercase tracking-wider">Today&apos;s Attendance Log</h3>
          <div className="flex items-center gap-2">
            <div className="relative">
              <button onClick={() => setFilterOpen(p => !p)}
                className="flex items-center gap-1 text-[10px] font-mono text-muted-foreground hover:text-foreground px-2 py-1 bg-secondary rounded-lg">
                <Filter size={10} /> {statusFilter === "all" ? "All" : statusFilter}
                {filterOpen ? <ChevronUp size={9} /> : <ChevronDown size={9} />}
              </button>
              {filterOpen && (
                <div className="absolute right-0 top-full mt-1 bg-card border border-border rounded-lg shadow-xl z-20 overflow-hidden min-w-28">
                  {["all", "On Time", "Early", "Late", "Absent"].map(s => (
                    <button key={s} onClick={() => { setStatusFilter(s); setFilterOpen(false); }}
                      className={`w-full text-left px-3 py-2 text-[10px] font-mono hover:bg-secondary ${statusFilter === s ? "text-primary" : "text-muted-foreground"}`}>
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button onClick={() => onNavigate("attendance")} className="text-[10px] font-mono text-primary hover:underline">View All</button>
          </div>
        </div>
        <div className="grid grid-cols-7 px-5 py-2 border-b border-border bg-secondary/30 text-[10px] font-mono text-muted-foreground uppercase">
          <span className="col-span-2">Employee</span><span>Dept</span><span>Status</span><span>Time In</span><span>Location</span><span>Biometric</span>
        </div>
        <div className="divide-y divide-border/40">
          {displayRecords.map(emp => (
            <div key={emp.id} className="grid grid-cols-7 px-5 py-3 items-center hover:bg-secondary/20 transition-colors text-xs">
              <div className="col-span-2 flex items-center gap-2.5">
                <div className="w-6 h-6 rounded-full bg-primary/15 flex items-center justify-center text-[10px] font-bold text-primary">{emp.avatar}</div>
                <div>
                  <p className="font-medium text-foreground">{emp.firstName} {emp.lastName}</p>
                  <p className="text-[10px] font-mono text-muted-foreground">{emp.employeeId}</p>
                </div>
              </div>
              <span className="text-muted-foreground text-[10px]">{emp.department}</span>
              <StatusBadge status={emp.attStatus} />
              <span className="font-mono text-foreground">{emp.timeIn}</span>
              {emp.mapsUrl ? (
                <a href={emp.mapsUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-[10px] text-primary hover:underline">
                  <ExternalLink size={9} /> Maps
                </a>
              ) : <span className="text-muted-foreground text-[10px]">—</span>}
              <span className="flex items-center gap-1 text-[10px] text-emerald-400 font-mono">
                <ShieldCheck size={9} /> {emp.attStatus !== "Absent" ? "OK" : "—"}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ─── Employee Form Modal ──────────────────────────────────────────────────────

interface EmpFormData {
  employeeId: string; firstName: string; lastName: string; email: string;
  department: string; position: string; role: Role; schedule: string;
  fingerprintId: string; contactNumber: string; status: EmpStatus;
}

function EmployeeFormModal({ employee, onSave, onClose }: {
  employee?: Employee; onSave: (d: EmpFormData) => void; onClose: () => void;
}) {
  const [form, setForm] = useState<EmpFormData>({
    employeeId: employee?.employeeId ?? `EMP-${String(Math.floor(Math.random() * 9000) + 1000)}`,
    firstName: employee?.firstName ?? "", lastName: employee?.lastName ?? "",
    email: employee?.email ?? "", department: employee?.department ?? DEPARTMENTS[0],
    position: employee?.position ?? "", role: employee?.role ?? "employee",
    schedule: employee?.schedule ?? SCHEDULES[0], fingerprintId: employee?.fingerprintId ?? "",
    contactNumber: employee?.contactNumber ?? "", status: employee?.status ?? "Active",
  });
  const set = (k: keyof EmpFormData) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm(f => ({ ...f, [k]: e.target.value }));

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.firstName.trim() || !form.email.trim()) { toast.error("Name and email required"); return; }
    onSave(form);
  }

  return (
    <Modal title={employee ? `Edit — ${employee.firstName} ${employee.lastName}` : "Add New Employee"} onClose={onClose} wide>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Employee ID"><input value={form.employeeId} onChange={set("employeeId")} className={inputCls} /></Field>
          <Field label="Status"><select value={form.status} onChange={set("status")} className={selectCls}><option value="Active">Active</option><option value="Inactive">Inactive</option></select></Field>
          <Field label="First Name"><input value={form.firstName} onChange={set("firstName")} placeholder="Maria" className={inputCls} required /></Field>
          <Field label="Last Name"><input value={form.lastName} onChange={set("lastName")} placeholder="Santos" className={inputCls} required /></Field>
          <Field label="Email"><input type="email" value={form.email} onChange={set("email")} placeholder="name@techcorp.ph" className={inputCls} required /></Field>
          <Field label="Contact"><input value={form.contactNumber} onChange={set("contactNumber")} placeholder="09171234567" className={inputCls} /></Field>
          <Field label="Department"><select value={form.department} onChange={set("department")} className={selectCls}>{DEPARTMENTS.map(d => <option key={d} value={d}>{d}</option>)}</select></Field>
          <Field label="Position"><input value={form.position} onChange={set("position")} placeholder="Software Developer" className={inputCls} /></Field>
          <Field label="Role"><select value={form.role} onChange={set("role")} className={selectCls}><option value="employee">Employee</option><option value="admin">Admin</option></select></Field>
          <Field label="Schedule"><select value={form.schedule} onChange={set("schedule")} className={selectCls}>{SCHEDULES.map(s => <option key={s} value={s}>{s}</option>)}</select></Field>
          <Field label="Fingerprint ID"><input value={form.fingerprintId} onChange={set("fingerprintId")} placeholder="FP-1000" className={inputCls} /></Field>
        </div>
        <div className="flex gap-3 pt-2">
          <button type="button" onClick={onClose} className="flex-1 py-2 bg-secondary rounded-lg text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors">Cancel</button>
          <button type="submit" className="flex-1 py-2 bg-primary text-primary-foreground rounded-lg text-xs font-semibold hover:bg-primary/90 transition-colors">{employee ? "Save Changes" : "Add Employee"}</button>
        </div>
      </form>
    </Modal>
  );
}

// ─── Admin Employees Page ─────────────────────────────────────────────────────

function AdminEmployeesPage({ employees, onUpdate }: { employees: Employee[]; onUpdate: (e: Employee[]) => void }) {
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");
  const [modal, setModal] = useState<"add" | "edit" | "view" | "delete" | null>(null);
  const [selected, setSelected] = useState<Employee | null>(null);

  const filtered = useMemo(() => employees.filter(e => {
    if (deptFilter !== "all" && e.department !== deptFilter) return false;
    if (search && !`${e.firstName} ${e.lastName} ${e.employeeId} ${e.email}`.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  }), [employees, deptFilter, search]);

  function handleSave(data: EmpFormData) {
    if (selected) {
      onUpdate(employees.map(e => e.id === selected.id ? { ...e, ...data, avatar: initials(`${data.firstName} ${data.lastName}`) } : e));
      toast.success(`${data.firstName} ${data.lastName} updated`);
    } else {
      onUpdate([...employees, { id: String(Date.now()), ...data, avatar: initials(`${data.firstName} ${data.lastName}`) }]);
      toast.success(`${data.firstName} ${data.lastName} added`);
    }
    setModal(null); setSelected(null);
  }

  function handleDelete() {
    if (!selected) return;
    onUpdate(employees.filter(e => e.id !== selected.id));
    toast.success(`${selected.firstName} ${selected.lastName} removed`);
    setModal(null); setSelected(null);
  }

  function toggleStatus(emp: Employee) {
    const next = emp.status === "Active" ? "Inactive" : "Active";
    onUpdate(employees.map(e => e.id === emp.id ? { ...e, status: next } : e));
    toast.success(`${emp.firstName} ${emp.lastName} → ${next}`);
  }

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h2 className="text-sm font-semibold text-foreground">Employee Management</h2>
        <button onClick={() => { setSelected(null); setModal("add"); }}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-primary/15 border border-primary/25 rounded-lg text-xs text-primary font-semibold hover:bg-primary/25 transition-colors">
          <Plus size={12} /> Add Employee
        </button>
      </div>
      <div className="flex gap-2 flex-wrap">
        <div className="flex items-center gap-1 bg-secondary rounded-lg px-3 py-1.5">
          <Search size={12} className="text-muted-foreground" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, ID, email..." className="bg-transparent text-xs text-foreground placeholder-muted-foreground outline-none w-44" />
          {search && <button onClick={() => setSearch("")}><X size={11} className="text-muted-foreground" /></button>}
        </div>
        <select value={deptFilter} onChange={e => setDeptFilter(e.target.value)} className="bg-secondary border border-border rounded-lg px-3 py-1.5 text-xs text-foreground focus:outline-none">
          <option value="all">All Departments</option>
          {DEPARTMENTS.map(d => <option key={d} value={d}>{d}</option>)}
        </select>
        <span className="ml-auto text-[10px] font-mono text-muted-foreground self-center">{filtered.length} employees</span>
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="grid grid-cols-8 px-5 py-2 border-b border-border bg-secondary/30 text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
          <span className="col-span-2">Name / ID</span><span>Dept</span><span>Position</span><span>Status</span><span>Bio</span><span>Role</span><span>Actions</span>
        </div>
        <div className="divide-y divide-border/40">
          {filtered.map(emp => (
            <div key={emp.id} className="grid grid-cols-8 px-5 py-3.5 items-center hover:bg-secondary/20 transition-colors text-xs">
              <div className="col-span-2 flex items-center gap-2.5">
                <div className="w-7 h-7 rounded-full bg-primary/15 flex items-center justify-center text-xs font-bold text-primary">{emp.avatar}</div>
                <div><p className="font-medium text-foreground">{emp.firstName} {emp.lastName}</p><p className="text-[10px] font-mono text-muted-foreground">{emp.employeeId}</p></div>
              </div>
              <span className="text-muted-foreground text-[10px]">{emp.department}</span>
              <span className="text-muted-foreground text-[10px]">{emp.position}</span>
              <StatusBadge status={emp.status} />
              <span className={`text-[10px] font-mono ${emp.fingerprintId ? "text-emerald-400" : "text-muted-foreground"}`}>{emp.fingerprintId ? "Yes" : "No"}</span>
              <span className="text-muted-foreground capitalize text-[10px]">{emp.role}</span>
              <div className="flex gap-1">
                <button onClick={() => { setSelected(emp); setModal("view"); }} className="p-1.5 hover:bg-sky-500/15 rounded-lg"><Eye size={11} className="text-sky-400" /></button>
                <button onClick={() => { setSelected(emp); setModal("edit"); }} className="p-1.5 hover:bg-primary/15 rounded-lg"><Pencil size={11} className="text-primary" /></button>
                <button onClick={() => toggleStatus(emp)} className="p-1.5 hover:bg-amber-500/15 rounded-lg">
                  {emp.status === "Active" ? <UserX size={11} className="text-amber-400" /> : <UserCheck size={11} className="text-emerald-400" />}
                </button>
                <button onClick={() => { setSelected(emp); setModal("delete"); }} className="p-1.5 hover:bg-red-500/15 rounded-lg"><Trash2 size={11} className="text-red-400" /></button>
              </div>
            </div>
          ))}
          {filtered.length === 0 && <div className="text-center py-8 text-muted-foreground text-xs font-mono">No employees match your search</div>}
        </div>
      </div>
      {(modal === "add" || modal === "edit") && <EmployeeFormModal employee={modal === "edit" ? selected ?? undefined : undefined} onSave={handleSave} onClose={() => { setModal(null); setSelected(null); }} />}
      {modal === "view" && selected && (
        <Modal title={`Profile — ${selected.firstName} ${selected.lastName}`} onClose={() => { setModal(null); setSelected(null); }}>
          <div className="space-y-4">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-full bg-primary/20 flex items-center justify-center text-xl font-bold text-primary">{selected.avatar}</div>
              <div><p className="font-semibold text-foreground">{selected.firstName} {selected.lastName}</p><p className="text-xs font-mono text-muted-foreground">{selected.employeeId}</p><StatusBadge status={selected.status} /></div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[["Email", selected.email], ["Contact", selected.contactNumber], ["Dept", selected.department], ["Position", selected.position], ["Schedule", selected.schedule], ["Fingerprint", selected.fingerprintId || "Not enrolled"]].map(([k, v]) => (
                <div key={k} className="bg-secondary/50 rounded-lg p-3">
                  <p className="text-[10px] font-mono text-muted-foreground uppercase">{k}</p>
                  <p className="text-xs text-foreground mt-1">{v}</p>
                </div>
              ))}
            </div>
            <button onClick={() => { setModal(null); setSelected(null); }} className="w-full py-2 bg-secondary rounded-lg text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors">Close</button>
          </div>
        </Modal>
      )}
      {modal === "delete" && selected && (
        <Modal title="Confirm Delete" onClose={() => { setModal(null); setSelected(null); }}>
          <div className="space-y-4">
            <p className="text-sm text-foreground">Delete <strong>{selected.firstName} {selected.lastName}</strong> permanently?</p>
            <p className="text-xs text-muted-foreground">Attendance records will remain. This cannot be undone.</p>
            <div className="flex gap-3">
              <button onClick={() => { setModal(null); setSelected(null); }} className="flex-1 py-2 bg-secondary rounded-lg text-xs font-semibold text-muted-foreground hover:text-foreground">Cancel</button>
              <button onClick={handleDelete} className="flex-1 py-2 bg-red-500/15 border border-red-500/30 text-red-400 rounded-lg text-xs font-semibold hover:bg-red-500/25">Delete</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── Holidays Page ────────────────────────────────────────────────────────────

function HolidaysPage({ holidays, onUpdate }: { holidays: Holiday[]; onUpdate: (h: Holiday[]) => void }) {
  const [modal, setModal] = useState<"add" | "edit" | "delete" | null>(null);
  const [selected, setSelected] = useState<Holiday | null>(null);
  const payMap: Record<string, string> = { "Regular Holiday": "200%", "Special Holiday": "130%", "Company Holiday": "150%" };
  const [form, setForm] = useState({ name: "", date: "", type: "Regular Holiday" as Holiday["type"] });

  function openAdd() { setForm({ name: "", date: "", type: "Regular Holiday" }); setSelected(null); setModal("add"); }
  function openEdit(h: Holiday) { setForm({ name: h.name, date: h.date, type: h.type }); setSelected(h); setModal("edit"); }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim() || !form.date) { toast.error("Name and date required"); return; }
    const data = { name: form.name, date: form.date, type: form.type, pay: payMap[form.type] };
    if (selected) {
      onUpdate(holidays.map(h => h.id === selected.id ? { ...h, ...data } : h));
      toast.success(`"${form.name}" updated`);
    } else {
      onUpdate([...holidays, { id: Date.now(), ...data }]);
      toast.success(`"${form.name}" added`);
    }
    setModal(null); setSelected(null);
  }

  function handleDelete() {
    if (!selected) return;
    onUpdate(holidays.filter(h => h.id !== selected.id));
    toast.success(`"${selected.name}" removed`);
    setModal(null); setSelected(null);
  }

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between">
        <div><h2 className="text-sm font-semibold text-foreground">Holiday Configuration</h2><p className="text-xs text-muted-foreground">{holidays.length} holidays configured</p></div>
        <button onClick={openAdd} className="flex items-center gap-1.5 px-3 py-1.5 bg-primary/15 border border-primary/25 rounded-lg text-xs text-primary font-semibold hover:bg-primary/25">
          <Plus size={12} /> Add Holiday
        </button>
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="grid grid-cols-6 px-5 py-2 border-b border-border bg-secondary/30 text-[10px] font-mono text-muted-foreground uppercase">
          <span className="col-span-2">Name</span><span>Date</span><span>Type</span><span>Pay</span><span>Actions</span>
        </div>
        <div className="divide-y divide-border/40">
          {holidays.map(h => (
            <div key={h.id} className="grid grid-cols-6 px-5 py-3 items-center hover:bg-secondary/20 text-xs">
              <div className="col-span-2 flex items-center gap-2"><Sun size={12} className="text-amber-400" /><span className="text-foreground font-medium">{h.name}</span></div>
              <span className="font-mono text-muted-foreground">{h.date}</span>
              <span className={`text-[10px] px-2 py-0.5 rounded font-mono w-fit ${h.type === "Regular Holiday" ? "bg-amber-500/10 text-amber-400" : h.type === "Special Holiday" ? "bg-sky-500/10 text-sky-400" : "bg-indigo-500/10 text-indigo-400"}`}>
                {h.type.replace(" Holiday", "")}
              </span>
              <span className="font-mono text-emerald-400">{h.pay}</span>
              <div className="flex gap-1.5">
                <button onClick={() => openEdit(h)} className="p-1.5 hover:bg-primary/15 rounded-lg"><Pencil size={11} className="text-primary" /></button>
                <button onClick={() => { setSelected(h); setModal("delete"); }} className="p-1.5 hover:bg-red-500/15 rounded-lg"><Trash2 size={11} className="text-red-400" /></button>
              </div>
            </div>
          ))}
        </div>
      </div>
      {(modal === "add" || modal === "edit") && (
        <Modal title={modal === "add" ? "Add Holiday" : "Edit Holiday"} onClose={() => { setModal(null); setSelected(null); }}>
          <form onSubmit={handleSave} className="space-y-4">
            <Field label="Holiday Name"><input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="Christmas Day" className={inputCls} required /></Field>
            <Field label="Date"><input type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} className={inputCls} required /></Field>
            <Field label="Type">
              <select value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value as Holiday["type"] }))} className={selectCls}>
                <option value="Regular Holiday">Regular Holiday (200%)</option>
                <option value="Special Holiday">Special Holiday (130%)</option>
                <option value="Company Holiday">Company Holiday (150%)</option>
              </select>
            </Field>
            <div className="flex gap-3">
              <button type="button" onClick={() => { setModal(null); setSelected(null); }} className="flex-1 py-2 bg-secondary rounded-lg text-xs font-semibold text-muted-foreground hover:text-foreground">Cancel</button>
              <button type="submit" className="flex-1 py-2 bg-primary text-primary-foreground rounded-lg text-xs font-semibold hover:bg-primary/90">{modal === "add" ? "Add" : "Save"}</button>
            </div>
          </form>
        </Modal>
      )}
      {modal === "delete" && selected && (
        <Modal title="Confirm Delete" onClose={() => { setModal(null); setSelected(null); }}>
          <div className="space-y-4">
            <p className="text-sm text-foreground">Delete <strong>{selected.name}</strong>?</p>
            <div className="flex gap-3">
              <button onClick={() => { setModal(null); setSelected(null); }} className="flex-1 py-2 bg-secondary rounded-lg text-xs font-semibold text-muted-foreground hover:text-foreground">Cancel</button>
              <button onClick={handleDelete} className="flex-1 py-2 bg-red-500/15 border border-red-500/30 text-red-400 rounded-lg text-xs font-semibold hover:bg-red-500/25">Delete</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── Payroll Page ─────────────────────────────────────────────────────────────

function PayrollPage({ employees, attendance }: { employees: Employee[]; attendance: AttendanceRecord[] }) {
  const [cutoff, setCutoff] = useState("june-1");
  const cutoffs = [
    { id: "june-1", label: "June 1–15, 2026", start: "2026-06-01", end: "2026-06-15" },
    { id: "may-2", label: "May 16–31, 2026", start: "2026-05-16", end: "2026-05-31" },
    { id: "may-1", label: "May 1–15, 2026", start: "2026-05-01", end: "2026-05-15" },
  ];
  const sel = cutoffs.find(c => c.id === cutoff)!;

  const data = useMemo(() => employees.filter(e => e.status === "Active").map(e => {
    const recs = attendance.filter(r => r.employeeId === e.employeeId && r.date >= sel.start && r.date <= sel.end);
    return {
      emp: e,
      present: recs.filter(r => r.status !== "Absent").length,
      absent: recs.filter(r => r.status === "Absent").length,
      totalHrs: recs.reduce((s, r) => s + (r.totalHours ?? 0), 0),
      ot: recs.reduce((s, r) => s + r.overtimeHours, 0),
      holiday: recs.reduce((s, r) => s + r.holidayHours, 0),
      late: recs.reduce((s, r) => s + r.late, 0),
      undertime: recs.reduce((s, r) => s + r.undertime, 0),
    };
  }), [employees, attendance, sel]);

  function doExport(type: string) {
    if (type === "csv" || type === "excel") {
      exportCSV(`payroll_${cutoff}.${type === "excel" ? "xlsx" : "csv"}`,
        ["Emp ID", "Name", "Dept", "Days Present", "Days Absent", "Total Hrs", "OT Hrs", "Holiday Hrs", "Late (min)", "Undertime (min)"],
        data.map(d => [d.emp.employeeId, `${d.emp.firstName} ${d.emp.lastName}`, d.emp.department, d.present, d.absent, d.totalHrs.toFixed(2), d.ot.toFixed(2), d.holiday, d.late, d.undertime])
      );
      toast.success(`${type.toUpperCase()} exported for ${sel.label}`);
    } else {
      window.print();
      toast.info("Print dialog opened — save as PDF");
    }
  }

  return (
    <div className="p-6 space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div><h2 className="text-sm font-semibold text-foreground">Payroll Cutoff Reports</h2><p className="text-xs text-muted-foreground">{sel.label}</p></div>
        <div className="flex gap-2">
          <button onClick={() => doExport("pdf")} className="flex items-center gap-1.5 px-3 py-1.5 bg-secondary rounded-lg text-xs text-muted-foreground hover:text-foreground"><Download size={12} /> PDF</button>
          <button onClick={() => doExport("excel")} className="flex items-center gap-1.5 px-3 py-1.5 bg-secondary rounded-lg text-xs text-muted-foreground hover:text-foreground"><Download size={12} /> Excel</button>
          <button onClick={() => doExport("csv")} className="flex items-center gap-1.5 px-3 py-1.5 bg-primary/15 border border-primary/25 rounded-lg text-xs text-primary font-semibold hover:bg-primary/25"><Download size={12} /> CSV</button>
        </div>
      </div>
      <div className="flex gap-1.5">
        {cutoffs.map(c => (
          <button key={c.id} onClick={() => setCutoff(c.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-mono transition-all ${cutoff === c.id ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-secondary"}`}>
            {c.label}
          </button>
        ))}
      </div>
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="grid grid-cols-10 px-4 py-2 border-b border-border bg-secondary/30 text-[10px] font-mono text-muted-foreground uppercase">
          <span className="col-span-2">Employee</span><span>Dept</span><span>Present</span><span>Absent</span><span>Total Hrs</span><span>OT Hrs</span><span>Holiday</span><span>Late</span><span>Undertime</span>
        </div>
        <div className="divide-y divide-border/40">
          {data.map(({ emp, present, absent, totalHrs, ot, holiday, late, undertime }) => (
            <div key={emp.id} className="grid grid-cols-10 px-4 py-3 items-center hover:bg-secondary/20 text-xs">
              <div className="col-span-2 flex items-center gap-2">
                <div className="w-5 h-5 rounded-full bg-primary/15 flex items-center justify-center text-[9px] font-bold text-primary">{emp.avatar}</div>
                <span className="text-foreground font-medium truncate">{emp.firstName} {emp.lastName}</span>
              </div>
              <span className="font-mono text-muted-foreground text-[10px]">{emp.department.slice(0, 4)}</span>
              <span className="font-mono text-emerald-400">{present}d</span>
              <span className={`font-mono ${absent > 0 ? "text-red-400" : "text-muted-foreground"}`}>{absent}d</span>
              <span className="font-mono text-foreground">{totalHrs.toFixed(1)}h</span>
              <span className={`font-mono ${ot > 0 ? "text-indigo-400" : "text-muted-foreground"}`}>{ot.toFixed(1)}h</span>
              <span className={`font-mono ${holiday > 0 ? "text-amber-400" : "text-muted-foreground"}`}>{holiday}h</span>
              <span className={`font-mono ${late > 0 ? "text-amber-400" : "text-muted-foreground"}`}>{late}m</span>
              <span className={`font-mono ${undertime > 0 ? "text-amber-400" : "text-muted-foreground"}`}>{undertime}m</span>
            </div>
          ))}
          {data.length === 0 && <div className="text-center py-8 text-muted-foreground text-xs font-mono">No records for this period</div>}
        </div>
        {data.length > 0 && (
          <div className="grid grid-cols-10 px-4 py-2.5 border-t border-border bg-secondary/30 text-xs font-mono font-bold">
            <span className="col-span-3 text-muted-foreground">TOTALS</span>
            <span className="text-emerald-400">{data.reduce((s, d) => s + d.present, 0)}d</span>
            <span className="text-red-400">{data.reduce((s, d) => s + d.absent, 0)}d</span>
            <span className="text-foreground">{data.reduce((s, d) => s + d.totalHrs, 0).toFixed(1)}h</span>
            <span className="text-indigo-400">{data.reduce((s, d) => s + d.ot, 0).toFixed(1)}h</span>
            <span className="text-amber-400">{data.reduce((s, d) => s + d.holiday, 0)}h</span>
            <span className="text-amber-400">{data.reduce((s, d) => s + d.late, 0)}m</span>
            <span className="text-amber-400">{data.reduce((s, d) => s + d.undertime, 0)}m</span>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Settings Page ────────────────────────────────────────────────────────────

function SettingsPage() {
  const [gps, setGps] = useState({ lat: "14.59950", lng: "120.98420", radius: "200" });
  const [bio, setBio] = useState({ model: "ZKTeco K40", ip: "192.168.1.200", interval: "5" });
  const [ot, setOt] = useState({ after: "9", weekday: "1.25", weekend: "1.30" });

  const sectionCls = "bg-card border border-border rounded-xl p-5";
  const rowCls = "flex items-center justify-between";
  const inputRCls = "bg-secondary border border-border rounded-lg px-3 py-1.5 text-xs font-mono text-foreground w-40 text-right focus:outline-none focus:ring-1 focus:ring-primary/50";

  return (
    <div className="p-6 space-y-4 max-w-xl">
      <h2 className="text-sm font-semibold text-foreground">System Configuration</h2>

      <form onSubmit={e => { e.preventDefault(); toast.success(`GPS config saved — radius: ${gps.radius}m`); }} className={sectionCls}>
        <div className="flex items-center gap-2 mb-4"><MapPin size={14} className="text-primary" /><h3 className="text-xs font-semibold text-foreground">GPS & Geofencing</h3></div>
        <div className="space-y-3">
          {[["Office Latitude", gps.lat, (v: string) => setGps(g => ({ ...g, lat: v }))], ["Office Longitude", gps.lng, (v: string) => setGps(g => ({ ...g, lng: v }))], ["Allowed Radius (m)", gps.radius, (v: string) => setGps(g => ({ ...g, radius: v }))]].map(([l, v, fn]) => (
            <div key={l as string} className={rowCls}>
              <label className="text-xs text-muted-foreground">{l as string}</label>
              <input value={v as string} onChange={e => (fn as (v: string) => void)(e.target.value)} className={inputRCls} />
            </div>
          ))}
        </div>
        <button type="submit" className="mt-4 px-4 py-1.5 bg-primary/15 border border-primary/25 rounded-lg text-xs text-primary font-semibold hover:bg-primary/25">Save GPS Config</button>
      </form>

      <form onSubmit={e => { e.preventDefault(); toast.success(`Biometric device ${bio.model} configured`); }} className={sectionCls}>
        <div className="flex items-center gap-2 mb-4"><Fingerprint size={14} className="text-primary" /><h3 className="text-xs font-semibold text-foreground">Biometric Integration (ZKTeco / DigitalPersona)</h3></div>
        <div className="space-y-3">
          <div className={rowCls}>
            <label className="text-xs text-muted-foreground">Device Model</label>
            <select value={bio.model} onChange={e => setBio(b => ({ ...b, model: e.target.value }))} className="bg-secondary border border-border rounded-lg px-3 py-1.5 text-xs text-foreground w-44 focus:outline-none">
              <option>ZKTeco K40</option><option>ZKTeco F22</option><option>DigitalPersona U.are.U 4500</option>
            </select>
          </div>
          {[["Device IP Address", bio.ip, (v: string) => setBio(b => ({ ...b, ip: v }))], ["Sync Interval (min)", bio.interval, (v: string) => setBio(b => ({ ...b, interval: v }))]].map(([l, v, fn]) => (
            <div key={l as string} className={rowCls}>
              <label className="text-xs text-muted-foreground">{l as string}</label>
              <input value={v as string} onChange={e => (fn as (v: string) => void)(e.target.value)} className={inputRCls} />
            </div>
          ))}
        </div>
        <button type="submit" className="mt-4 px-4 py-1.5 bg-primary/15 border border-primary/25 rounded-lg text-xs text-primary font-semibold hover:bg-primary/25">Save Biometric Config</button>
      </form>

      <form onSubmit={e => { e.preventDefault(); toast.success(`Overtime rules saved — OT after ${ot.after}h`); }} className={sectionCls}>
        <div className="flex items-center gap-2 mb-4"><Timer size={14} className="text-primary" /><h3 className="text-xs font-semibold text-foreground">Overtime Rules</h3></div>
        <div className="space-y-3">
          {[["OT Starts After (hours)", ot.after, (v: string) => setOt(o => ({ ...o, after: v }))], ["Weekday OT Multiplier", ot.weekday, (v: string) => setOt(o => ({ ...o, weekday: v }))], ["Weekend OT Multiplier", ot.weekend, (v: string) => setOt(o => ({ ...o, weekend: v }))]].map(([l, v, fn]) => (
            <div key={l as string} className={rowCls}>
              <label className="text-xs text-muted-foreground">{l as string}</label>
              <input value={v as string} onChange={e => (fn as (v: string) => void)(e.target.value)} className={inputRCls} />
            </div>
          ))}
        </div>
        <button type="submit" className="mt-4 px-4 py-1.5 bg-primary/15 border border-primary/25 rounded-lg text-xs text-primary font-semibold hover:bg-primary/25">Save OT Rules</button>
      </form>
    </div>
  );
}

// ─── Mobile Bottom Navigation ────────────────────────────────────────────────

function MobileBottomNav({ user, page, setPage }: { user: User; page: AnyPage; setPage: (p: AnyPage) => void }) {
  const employeeNav = [
    { id: "dashboard", label: "Home", icon: BarChart2 },
    { id: "checkout", label: "Check Out", icon: LogOut },
    { id: "history", label: "History", icon: Calendar },
    { id: "schedule", label: "Schedule", icon: Timer },
  ];
  const adminNav = [
    { id: "dashboard", label: "Home", icon: BarChart2 },
    { id: "employees", label: "People", icon: Users },
    { id: "attendance", label: "Logs", icon: Clock },
    { id: "payroll", label: "Payroll", icon: FileText },
    { id: "settings", label: "Settings", icon: Settings },
  ];
  const nav = user.role === "admin" ? adminNav : employeeNav;

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 lg:hidden bg-card/95 backdrop-blur-md border-t border-border">
      <div className="flex items-center justify-around px-2 py-2 safe-b">
        {nav.map(({ id, label, icon: Icon }) => (
          <button key={id} onClick={() => setPage(id as AnyPage)}
            className={`flex flex-col items-center gap-1 px-3 py-1.5 rounded-xl transition-all min-w-[52px] ${page === id ? "bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground"}`}>
            <Icon size={18} />
            <span className="text-[9px] font-medium">{label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}

// ─── Main App ─────────────────────────────────────────────────────────────────

export default function App() {
  const [phase, setPhase] = useState<AppPhase>("login");
  const [user, setUser] = useState<User | null>(null);
  const [page, setPage] = useState<AnyPage>("dashboard");
  const [employees, setEmployees] = useState<Employee[]>(INIT_EMPLOYEES);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>(INIT_ATTENDANCE);
  const [holidays, setHolidays] = useState<Holiday[]>(INIT_HOLIDAYS);
  const [notifications, setNotifications] = useState<Notification[]>(INIT_NOTIFICATIONS);
  const [showNotifications, setShowNotifications] = useState(false);

  const unreadCount = notifications.filter(n => !n.read).length;

  function handleLogin(u: User) {
    setUser(u);
    const todayStr = todayStrPHT();
    const alreadyCheckedIn = INIT_ATTENDANCE.some(r => r.employeeId === u.employeeId && r.date === todayStr);
    setPhase(alreadyCheckedIn ? "app" : "force-checkin");
  }

  function handleCheckInComplete(record: AttendanceRecord) {
    setAttendance(prev => [record, ...prev]);
    const newNotif: Notification = {
      id: String(Date.now()), type: "checkin",
      message: `${user?.name} checked in at ${record.timeIn} — ${record.status}`,
      time: record.timeIn, read: false, employee: user?.name,
    };
    setNotifications(prev => [newNotif, ...prev]);
    toast.success(`Welcome! Checked in at ${record.timeIn}`);
    setPhase("app");
    setPage("dashboard");
  }

  function handleUpdateOT(id: string, status: OTStatus) {
    setAttendance(prev => prev.map(r => r.id === id ? { ...r, otStatus: status } : r));
    const notif: Notification = {
      id: String(Date.now()), type: status === "Approved" ? "ot-approved" : "ot-rejected",
      message: `OT request ${status.toLowerCase()} for record #${id}`,
      time: fmtTimePHTShort(new Date()), read: false,
    };
    setNotifications(prev => [notif, ...prev]);
  }

  function handleLogout() {
    setUser(null); setPhase("login"); setPage("dashboard");
  }

  if (phase === "login") return <><LoginPage onLogin={handleLogin} /><Toaster theme="dark" position="top-right" richColors /></>;
  if (phase === "force-checkin" && user) return <ForceCheckInGate user={user} onComplete={handleCheckInComplete} />;

  if (!user) return null;

  const pageTitles: Record<AnyPage, string> = {
    dashboard: "Dashboard", checkout: "Check Out", history: "Attendance History",
    schedule: "My Schedule", employees: "Employee Management", attendance: "Attendance Logs",
    holidays: "Holiday Configuration", payroll: "Payroll Cutoff", settings: "Settings",
  };

  function renderPage() {
    if (user!.role === "employee") {
      if (page === "dashboard") return <EmployeeDashboard user={user!} attendance={attendance} onNavigateTo={setPage} />;
      if (page === "checkout") return <CheckOutPage user={user!} attendance={attendance} onUpdate={setAttendance} />;
      if (page === "history") return <AttendanceHistoryPage attendance={attendance} employeeId={user!.employeeId} />;
      if (page === "schedule") return <SchedulePage user={user!} />;
    } else {
      if (page === "dashboard") return <AdminDashboard employees={employees} attendance={attendance} onNavigate={setPage} onUpdateOT={handleUpdateOT} />;
      if (page === "employees") return <AdminEmployeesPage employees={employees} onUpdate={setEmployees} />;
      if (page === "attendance") return <AttendanceHistoryPage attendance={attendance} isAdmin onUpdateOT={handleUpdateOT} />;
      if (page === "holidays") return <HolidaysPage holidays={holidays} onUpdate={setHolidays} />;
      if (page === "payroll") return <PayrollPage employees={employees} attendance={attendance} />;
      if (page === "settings") return <SettingsPage />;
    }
    return null;
  }

  return (
    <div className="h-screen flex overflow-hidden bg-background">
      <Toaster theme="dark" position="top-right" richColors />
      {/* Sidebar — hidden on mobile, shown on lg+ */}
      <div className="hidden lg:flex">
        <Sidebar user={user} page={page} setPage={setPage} onLogout={handleLogout} />
      </div>
      <div className="flex-1 flex flex-col overflow-hidden">
        <Topbar title={pageTitles[page] ?? "Dashboard"} user={user} unreadCount={unreadCount} onBell={() => setShowNotifications(true)} />
        {/* Extra padding on mobile for bottom nav */}
        <main className="flex-1 overflow-y-auto pb-20 lg:pb-0" style={{ scrollbarWidth: "none" }}>
          {renderPage()}
        </main>
      </div>
      {/* Mobile bottom nav */}
      <MobileBottomNav user={user} page={page} setPage={setPage} />
      {showNotifications && (
        <NotificationsPanel notifications={notifications} onUpdate={setNotifications} onClose={() => setShowNotifications(false)} />
      )}
    </div>
  );
}
