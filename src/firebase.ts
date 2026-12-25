import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  GoogleAuthProvider,
  signInWithPopup,
  onAuthStateChanged,
  type Auth,
  type User,
} from 'firebase/auth';

// Config comes from Vercel env (VITE_FIREBASE_*). Firebase web config is
// public by design; access is controlled by Firebase Auth + Firestore rules
// + authorized domains, not by hiding these values.
const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
};

export const firebaseConfigured = Boolean(config.apiKey && config.projectId);

let app: FirebaseApp | null = null;
let auth: Auth | null = null;

export function getFirebaseAuth(): Auth {
  if (!firebaseConfigured) {
    throw new Error('Firebase belum dikonfigurasi admin.');
  }
  if (!app) app = initializeApp(config);
  if (!auth) auth = getAuth(app);
  return auth;
}

export function isGmail(email: string): boolean {
  return /^[a-z0-9._%+-]+@(gmail\.com|googlemail\.com)$/i.test(email.trim());
}

function requireGmail(email: string): void {
  if (!isGmail(email)) {
    throw new Error('Pendaftaran hanya untuk email Gmail (@gmail.com).');
  }
}

export async function loginWithGoogle(): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(getFirebaseAuth(), provider);
  if (cred.user.email && !isGmail(cred.user.email)) {
    await signOut(getFirebaseAuth());
    throw new Error('Pendaftaran hanya untuk email Gmail (@gmail.com).');
  }
  return cred.user;
}

export async function register(email: string, password: string): Promise<User> {
  requireGmail(email);
  const cred = await createUserWithEmailAndPassword(getFirebaseAuth(), email, password);
  return cred.user;
}

export async function login(email: string, password: string): Promise<User> {
  requireGmail(email);
  const cred = await signInWithEmailAndPassword(getFirebaseAuth(), email, password);
  return cred.user;
}

export async function logout(): Promise<void> {
  await signOut(getFirebaseAuth());
}

export function watchUser(cb: (user: User | null) => void): () => void {
  if (!firebaseConfigured) {
    cb(null);
    return () => {};
  }
  return onAuthStateChanged(getFirebaseAuth(), cb);
}

export async function idToken(): Promise<string | null> {
  if (!firebaseConfigured) return null;
  const user = getFirebaseAuth().currentUser;
  return user ? user.getIdToken() : null;
}
