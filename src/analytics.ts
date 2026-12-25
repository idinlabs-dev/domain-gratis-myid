import { getFirestore, doc, getDoc, setDoc, addDoc, collection, serverTimestamp, increment } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { getFirebaseAuth, firebaseConfigured } from './firebase';

// Usage data so the owner can see how many accounts try the service:
//   users/{uid}     email, firstSeen, lastSeen, loginCount, domainCount
//   attempts/{id}   uid, email, name, target, result, createdAt
//   domains/{fqdn}  uid, email, target, createdAt, status
// Firestore rules: a user writes only their own docs; the admin email
// (VITE_ADMIN_EMAIL) reads everything for the dashboard.

function db() {
  return getFirestore(getFirebaseAuth().app);
}

export async function recordLogin(user: User): Promise<void> {
  if (!firebaseConfigured) return;
  await setDoc(
    doc(db(), 'users', user.uid),
    {
      email: user.email || '',
      displayName: user.displayName || '',
      lastSeen: serverTimestamp(),
      loginCount: increment(1),
    },
    { merge: true },
  ).catch(() => {});
  const snap = await getDoc(doc(db(), 'users', user.uid)).catch(() => null);
  if (snap && !snap.data()?.firstSeen) {
    await setDoc(
      doc(db(), 'users', user.uid),
      { firstSeen: serverTimestamp() },
      { merge: true },
    ).catch(() => {});
  }
}

export async function recordAttempt(
  user: User,
  name: string,
  target: string,
  result: 'success' | 'failed',
  detail = '',
): Promise<void> {
  if (!firebaseConfigured) return;
  await addDoc(collection(db(), 'attempts'), {
    uid: user.uid,
    email: user.email || '',
    name,
    target,
    result,
    detail,
    createdAt: serverTimestamp(),
  }).catch(() => {});
}

export async function recordDomain(
  user: User,
  fqdn: string,
  target: string,
  deviceHash = '',
): Promise<void> {
  if (!firebaseConfigured) return;
  await setDoc(doc(db(), 'domains', fqdn), {
    uid: user.uid,
    email: user.email || '',
    fqdn,
    target,
    status: 'active',
    deviceHash,
    createdAt: serverTimestamp(),
  }).catch(() => {});
  await setDoc(
    doc(db(), 'users', user.uid),
    { domainCount: increment(1) },
    { merge: true },
  ).catch(() => {});
}

export const ADMIN_EMAIL = (import.meta.env.VITE_ADMIN_EMAIL as string | undefined) || '';
export function isAdmin(user: User | null): boolean {
  return Boolean(user?.email && ADMIN_EMAIL && user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase());
}
