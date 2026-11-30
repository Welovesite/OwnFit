// OwnFit – shared Firebase setup for login, account and admin pages
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signOut, GoogleAuthProvider, signInWithPopup,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, updateProfile,
  sendEmailVerification, sendPasswordResetEmail, updatePassword, reauthenticateWithCredential, EmailAuthProvider
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where, getDocs,
  serverTimestamp, writeBatch
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

// The super admin is recognised by a SHA-256 fingerprint of their email, so the address itself is not in the code.
// The database rules and the Apps Script backend do the real check; this only decides which screens to show.
const OWNER_HASH = 'c25978c2d9c1c9fd91062217605a01e1e8346d3f95dba0ec72dce2638eefea6b';
function sha256(str) {
  const K = [], H = [], frac = (x) => ((x - Math.floor(x)) * 4294967296) | 0;
  for (let n = 2, c = 0; c < 64; n++) {
    let prime = true;
    for (let i = 2; i * i <= n; i++) if (n % i === 0) { prime = false; break; }
    if (prime) { if (c < 8) H[c] = frac(Math.pow(n, 1 / 2)); K[c++] = frac(Math.pow(n, 1 / 3)); }
  }
  const bytes = new TextEncoder().encode(str), len = bytes.length;
  const words = new Array(((len + 8) >> 6) * 16 + 16).fill(0);
  for (let i = 0; i < len; i++) words[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
  words[len >> 2] |= 0x80 << (24 - (len % 4) * 8);
  words[words.length - 1] = len * 8;
  const r = (x, y) => (x >>> y) | (x << (32 - y));
  for (let j = 0; j < words.length; j += 16) {
    const w = words.slice(j, j + 16);
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      if (i >= 16) {
        const x = w[i - 15], y = w[i - 2];
        w[i] = (w[i - 16] + (r(x, 7) ^ r(x, 18) ^ (x >>> 3)) + w[i - 7] + (r(y, 17) ^ r(y, 19) ^ (y >>> 10))) | 0;
      }
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = (H[i] + v) | 0; });
  }
  return H.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}
const ownerCache = new Map();
export function isOwnerEmail(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!e) return false;
  if (!ownerCache.has(e)) ownerCache.set(e, sha256(e) === OWNER_HASH);
  return ownerCache.get(e);
}
export const BACKEND = 'https://script.google.com/macros/s/AKfycby2CpAIINv7aZd5Cc-ybKLzv4Z1xzPfcyNkCdMBuYwiuhHhL-iEji66Bx1LpRkc-anhgg/exec';
export const SHEET_URL = 'https://docs.google.com/spreadsheets/d/1_YXX0QjRIKNAize6-5PPredhPGxyvnr25WZ7dGVUKTE/edit';

const app = initializeApp({
  apiKey: 'AIzaSyBPu2_PTeWKDNcch-AQ7tfI4_z1nbhdwUs',
  authDomain: 'ownfit-baea8.firebaseapp.com',
  projectId: 'ownfit-baea8',
  storageBucket: 'ownfit-baea8.firebasestorage.app',
  messagingSenderId: '641625731251',
  appId: '1:641625731251:web:2b45fe542763f6f053c0c6'
});
export const auth = getAuth(app);
export const db = getFirestore(app);
export {
  onAuthStateChanged, signOut, GoogleAuthProvider, signInWithPopup, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, updateProfile, sendEmailVerification, sendPasswordResetEmail,
  updatePassword, reauthenticateWithCredential, EmailAuthProvider,
  doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, query, where, getDocs, serverTimestamp, writeBatch
};

export const $ = (id) => document.getElementById(id);
export function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export function isOwner(user) { return !!user && user.emailVerified === true && isOwnerEmail(user.email); }

// Areas the super admin can switch on/off for each admin
export const PERMS = [['users', 'Users & access'], ['sessions', 'Sessions & packages'], ['coaches', 'Coaches & website'], ['bookings', 'Bookings sheet'], ['applications', 'Coach applications']];
export const ALL_PERMS = { users: true, sessions: true, coaches: true, bookings: true, applications: true };

// Name and mobile are required for every account (the super admin is exempt: no profile record).
export const validPhone = (v) => String(v || '').replace(/\D/g, '').length >= 7;
export function profileComplete(user, profile) {
  if (isOwner(user)) return true;
  return !!profile && String(profile.name || '').trim().length >= 2 && validPhone(profile.phone);
}

// Loads (or on first login creates) the user's profile. Returns { profile, isNew }.
// The super admin has no profile document, so no other admin can ever see that account.
// The website's visitor counter keeps a random id per browser (ownfit_vid). Linking it to the
// signed-in account lets the super admin see that person's visits; ownfit_uid tags new events.
function browserVid() { try { return localStorage.getItem('ownfit_vid') || ''; } catch (e) { return ''; } }
function markUser(uid) { try { if (uid) localStorage.setItem('ownfit_uid', uid); else localStorage.removeItem('ownfit_uid'); } catch (e) { /* ignore */ } }
onAuthStateChanged(auth, (u) => { if (!u || isOwner(u)) markUser(''); });

export async function ensureProfile(user, extra = {}) {
  if (isOwner(user)) {
    return { profile: { id: user.uid, email: user.email, name: user.displayName || 'Super admin', role: 'admin', status: 'active', super: true, perms: ALL_PERMS }, isNew: false };
  }
  const ref = doc(db, 'users', user.uid);
  const snap = await getDoc(ref);
  const vid = browserVid();
  markUser(user.uid);
  if (snap.exists()) {
    const data = snap.data(), patch = { lastLogin: serverTimestamp() };
    const vids = Array.isArray(data.visitorIds) ? data.visitorIds : [];
    if (/^[a-z0-9]{6,24}$/.test(vid) && vids[vids.length - 1] !== vid) patch.visitorIds = vids.filter((x) => x !== vid).concat(vid).slice(-20);
    try { await updateDoc(ref, patch); } catch (e) { /* blocked users can still be read */ }
    return { profile: { id: user.uid, ...data }, isNew: false };
  }
  const profile = {
    email: user.email || '',
    name: (extra.name || user.displayName || '').trim().slice(0, 80),
    phone: (extra.phone || '').trim().slice(0, 30),
    role: 'client', status: 'active',
    provider: (user.providerData[0] && user.providerData[0].providerId) || 'password',
    createdAt: serverTimestamp(), lastLogin: serverTimestamp()
  };
  if (/^[a-z0-9]{6,24}$/.test(vid)) profile.visitorIds = [vid];
  await setDoc(ref, profile);
  return { profile: { id: user.uid, ...profile }, isNew: true };
}

export function roleOf(user, profile) {
  if (isOwner(user)) return 'admin';
  if (!profile || profile.status !== 'active') return 'blocked';
  return profile.role || 'client';
}

// Calls the Apps Script backend with the user's sign-in token.
export async function backend(action, data = {}) {
  const idToken = await auth.currentUser.getIdToken();
  const body = new URLSearchParams({ action, idToken, ...data });
  const res = await fetch(BACKEND, { method: 'POST', body });
  return res.json();
}

export function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return esc(iso);
  return d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

// Current local date-time in the same format as <input type="datetime-local"> (YYYY-MM-DDTHH:MM)
export function localNow() {
  const d = new Date(), z = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + 'T' + z(d.getHours()) + ':' + z(d.getMinutes());
}

export function remaining(pkg, sessions) {
  const done = sessions.filter((s) => s.packageId === pkg.id && s.status === 'done').length;
  return { done, left: Math.max(0, (pkg.total || 0) - done) };
}

export function friendlyError(e) {
  const c = (e && e.code) || '';
  const map = {
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/wrong-password': 'Wrong email or password.',
    'auth/user-not-found': 'No account with this email. Create one below.',
    'auth/email-already-in-use': 'An account with this email already exists. Sign in instead.',
    'auth/weak-password': 'Use a password with at least 8 characters.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/popup-closed-by-user': 'Google sign-in was closed before finishing.',
    'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups and try again.',
    'permission-denied': 'You don’t have access to this.'
  };
  return map[c] || (e && e.message) || 'Something went wrong. Please try again.';
}
