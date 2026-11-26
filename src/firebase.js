import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getAI, GoogleAIBackend } from 'firebase/ai';

// Paste your values from Firebase console > Project settings > Your apps.
const firebaseConfig = {
  apiKey: "AIzaSyAGuzbJnuf2iIuT6t2Hfbij6_SdEBQg8o4",
  authDomain: "carbon-slip.firebaseapp.com",
  projectId: "carbon-slip",
  storageBucket: "carbon-slip.firebasestorage.app",
  messagingSenderId: "410576006472",
  appId: "1:410576006472:web:c22797180c9430d3f3977d"
};

const RECAPTCHA_SITE_KEY = '6Lfuti4uAAAAAIt1dztLvbA3Gd31zwh3cjFmQWt3';

export const app = initializeApp(firebaseConfig);

// Local development uses a debug token (registered in the App Check console).
if (location.hostname === 'localhost') self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY),
  isTokenAutoRefreshEnabled: true,
});

export const ai = getAI(app, { backend: new GoogleAIBackend() });
