import { getApps, initializeApp } from 'firebase/app';
import {
  browserPopupRedirectResolver,
  getAuth,
  GoogleAuthProvider,
  initializeAuth,
  inMemoryPersistence,
  onAuthStateChanged,
  signInWithPopup,
  User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export const BOOTSTRAP_ADMIN_EMAIL = 'thongbao.khaithue@gmail.com';

export const SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.activity',
  'https://www.googleapis.com/auth/drive.activity.readonly',
  'https://www.googleapis.com/auth/drive.appdata',
  'https://www.googleapis.com/auth/drive.apps.readonly',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.install',
  'https://www.googleapis.com/auth/drive.meet.readonly',
  'https://www.googleapis.com/auth/drive.metadata',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
  'https://www.googleapis.com/auth/drive.photos.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.scripts',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
] as const;

const app = getApps().find((a) => a.name === '[DEFAULT]') || initializeApp(firebaseConfig);

// Isolated secondary Firebase Auth instance (strictly in-memory) so users can
// connect/switch/sign out of a different Google Drive account without affecting
// their main app Firebase Auth & Firestore session.
const driveOAuthApp =
  getApps().find((a) => a.name === 'drive-oauth') ||
  initializeApp(firebaseConfig, 'drive-oauth');

const driveAuth = (() => {
  try {
    return initializeAuth(driveOAuthApp, {
      persistence: inMemoryPersistence,
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(driveOAuthApp);
  }
})();

const FIRESTORE_DATABASE_ID =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-qunlhstmngngdoan-46146824-70d1-416f-b3a4-4c681fd4852a';

export const db = (() => {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      FIRESTORE_DATABASE_ID
    );
  } catch {
    return getFirestore(app, FIRESTORE_DATABASE_ID);
  }
})();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
SCOPES.forEach((scope) => googleProvider.addScope(scope));
googleProvider.setCustomParameters({ prompt: 'select_account' });

export interface DriveAccountInfo {
  email: string;
  displayName: string;
  photoURL: string | null;
}

export interface DriveSessionState {
  accessToken: string | null;
  account: DriveAccountInfo | null;
}

// In-memory cache only (never persisted to localStorage or sessionStorage)
let cachedDriveAccessToken: string | null = null;
let cachedDriveAccount: DriveAccountInfo | null = null;
let driveTokenListeners: Array<(token: string | null) => void> = [];
let driveSessionListeners: Array<(session: DriveSessionState) => void> = [];

function notifyDriveTokenListeners() {
  const snapshot: DriveSessionState = {
    accessToken: cachedDriveAccessToken,
    account: cachedDriveAccount,
  };
  driveTokenListeners.forEach((fn) => fn(cachedDriveAccessToken));
  driveSessionListeners.forEach((fn) => fn(snapshot));
}

onAuthStateChanged(auth, (firebaseUser: User | null) => {
  if (!firebaseUser && (cachedDriveAccessToken !== null || cachedDriveAccount !== null)) {
    cachedDriveAccessToken = null;
    cachedDriveAccount = null;
    notifyDriveTokenListeners();
    void driveAuth.signOut().catch(() => {});
  }
});

export function subscribeDriveAccessToken(
  listener: (token: string | null) => void
): () => void {
  driveTokenListeners.push(listener);
  listener(cachedDriveAccessToken);
  return () => {
    driveTokenListeners = driveTokenListeners.filter((fn) => fn !== listener);
  };
}

export function subscribeDriveSession(
  listener: (session: DriveSessionState) => void
): () => void {
  driveSessionListeners.push(listener);
  listener({
    accessToken: cachedDriveAccessToken,
    account: cachedDriveAccount,
  });
  return () => {
    driveSessionListeners = driveSessionListeners.filter((fn) => fn !== listener);
  };
}

export function getDriveAccessToken(): string | null {
  return cachedDriveAccessToken;
}

export function setDriveAccessToken(
  token: string | null,
  account?: DriveAccountInfo | null
): void {
  cachedDriveAccessToken = token;
  if (account !== undefined) {
    cachedDriveAccount = account;
  } else if (!token) {
    cachedDriveAccount = null;
  }
  notifyDriveTokenListeners();
}

export function clearDriveAccessToken(): void {
  cachedDriveAccessToken = null;
  cachedDriveAccount = null;
  notifyDriveTokenListeners();
}

export async function disconnectGoogleDrive(): Promise<void> {
  clearDriveAccessToken();
  try {
    await driveAuth.signOut();
  } catch {
    // Secondary auth is in-memory only; local state is already cleared
  }
}

export async function signInWithGoogleBasic(): Promise<{ user: User }> {
  const basicProvider = new GoogleAuthProvider();
  basicProvider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, basicProvider);
  return { user: result.user };
}

export async function signInWithGoogleAndDrive(options?: {
  loginHint?: string;
}): Promise<{ user: User; accessToken: string | null; account: DriveAccountInfo }> {
  const provider = new GoogleAuthProvider();
  SCOPES.forEach((scope) => provider.addScope(scope));

  if (options?.loginHint) {
    provider.setCustomParameters({
      login_hint: options.loginHint,
      prompt: 'select_account consent',
    });
  } else {
    // Always open Google account chooser so the user can pick any Google Drive account
    // without changing their main app login session.
    provider.setCustomParameters({ prompt: 'select_account' });
  }

  const result = await signInWithPopup(driveAuth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken ?? null;
  const account: DriveAccountInfo = {
    email: result.user.email || '',
    displayName: result.user.displayName || '',
    photoURL: result.user.photoURL || null,
  };

  if (accessToken) {
    setDriveAccessToken(accessToken, account);
  }
  return { user: result.user, accessToken, account };
}

export function emailToMemberId(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
