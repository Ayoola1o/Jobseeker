// Client-side Firebase Auth helper for Gmail access.
// Keeps the Google OAuth access token in memory only (never localStorage or sessionStorage).

const GMAIL_SCOPES = [
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.readonly'
];

let initPromise = null;
let firebaseAuth = null;
let googleProvider = null;
let firebaseAuthModule = null;
let isSigningIn = false;
let cachedAccessToken = null;
let cachedEmail = null;

async function ensureFirebase() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const res = await fetch('/firebase-config.json', { cache: 'no-store' });
    if (!res.ok) {
      throw new Error('Gmail sign-in is not configured on this server.');
    }
    const config = await res.json();
    if (!config?.apiKey || !config?.authDomain || !config?.projectId) {
      throw new Error('Gmail sign-in configuration is incomplete.');
    }
    const [{ initializeApp, getApps }, authMod] = await Promise.all([
      import('https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js'),
      import('https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js')
    ]);
    firebaseAuthModule = authMod;
    const app = getApps().length ? getApps()[0] : initializeApp(config);
    firebaseAuth = authMod.getAuth(app);
    googleProvider = new authMod.GoogleAuthProvider();
    for (const scope of GMAIL_SCOPES) {
      googleProvider.addScope(scope);
    }
    googleProvider.setCustomParameters({ prompt: 'select_account' });
    return { firebaseAuth, googleProvider, authMod };
  })().catch(err => {
    initPromise = null;
    throw err;
  });
  return initPromise;
}

export async function initGmailAuth(onTokenCleared) {
  try {
    const { firebaseAuth: auth, authMod } = await ensureFirebase();
    return authMod.onAuthStateChanged(auth, user => {
      if (!user) {
        cachedAccessToken = null;
        cachedEmail = null;
        if (typeof onTokenCleared === 'function') onTokenCleared();
      } else if (!cachedAccessToken && !isSigningIn) {
        cachedEmail = null;
        if (typeof onTokenCleared === 'function') onTokenCleared();
      }
    });
  } catch {
    return () => {};
  }
}

export async function connectGmailPopup() {
  const { firebaseAuth: auth, googleProvider: provider, authMod } = await ensureFirebase();
  isSigningIn = true;
  try {
    const result = await authMod.signInWithPopup(auth, provider);
    const credential = authMod.GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Gmail permission. Please try signing in again.');
    }
    cachedAccessToken = credential.accessToken;
    cachedEmail = result.user?.email || null;
    return { accessToken: cachedAccessToken, email: cachedEmail };
  } catch (err) {
    if (err?.code === 'auth/unauthorized-domain' || /unauthorized-domain|not authorized for OAuth/i.test(err?.message || '')) {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      const friendly = new Error(`Domain "${host}" is not authorized for Google Sign-In. Add it in Firebase Console → Authentication → Settings → Authorized domains, then retry.`);
      friendly.code = 'auth/unauthorized-domain';
      throw friendly;
    }
    throw err;
  } finally {
    isSigningIn = false;
  }
}

export function getGmailAccessToken() {
  return cachedAccessToken;
}

export function getGmailConnectedEmail() {
  return cachedEmail;
}

export function forgetGmailTokenOnly() {
  cachedAccessToken = null;
  cachedEmail = null;
}

export async function clearGmailToken() {
  cachedAccessToken = null;
  cachedEmail = null;
  if (firebaseAuth && firebaseAuthModule) {
    try {
      await firebaseAuthModule.signOut(firebaseAuth);
    } catch {}
  }
}

export function createGoogleSignInButton(label = 'Sign in with Google', onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'gsi-material-button';

  const state = document.createElement('div');
  state.className = 'gsi-material-button-state';

  const wrapper = document.createElement('div');
  wrapper.className = 'gsi-material-button-content-wrapper';

  const iconWrap = document.createElement('div');
  iconWrap.className = 'gsi-material-button-icon';

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('aria-hidden', 'true');
  const paths = [
    ['#EA4335', 'M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z'],
    ['#4285F4', 'M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z'],
    ['#FBBC05', 'M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z'],
    ['#34A853', 'M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z']
  ];
  for (const [fill, d] of paths) {
    const p = document.createElementNS(svgNS, 'path');
    p.setAttribute('fill', fill);
    p.setAttribute('d', d);
    svg.append(p);
  }
  iconWrap.append(svg);

  const contents = document.createElement('span');
  contents.className = 'gsi-material-button-contents';
  contents.textContent = label;

  wrapper.append(iconWrap, contents);
  btn.append(state, wrapper);
  if (typeof onClick === 'function') btn.addEventListener('click', onClick);
  return btn;
}
