// Installation is an enhancement to the existing staff console. Only the
// generic offline document is cached; customer records and mutations stay live.
import { safeReturnPath } from './data/access.js';

export function isOrderAppLocation(location) {
  if (/^\/admin(?:\/|$)/.test(location.pathname)) return true;
  return /^\/(?:login|signup)$/.test(location.pathname)
    && /^\/admin(?:\/|$)/.test(safeReturnPath(new URLSearchParams(location.search).get('redirect'), '/'));
}

let state;
let installPrompt;
let registration;
let registrationPending = false;
let updateRequested = false;
let initialized = false;
const listeners = new Set();

export function getOrderAppState() {
  if (!state) state = {
    online: navigator.onLine !== false,
    needsRefresh: navigator.onLine === false,
    installed: window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true,
    canInstall: false,
    updateAvailable: false,
    error: '',
  };
  return state;
}

function publish(patch) {
  state = { ...getOrderAppState(), ...patch };
  listeners.forEach(listener => listener());
}

export function subscribeOrderApp(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function initOrderApp() {
  if (initialized) return;
  initialized = true;
  getOrderAppState();
  window.addEventListener('offline', () => publish({ online: false, needsRefresh: true }));
  window.addEventListener('online', () => publish({ online: true }));
  window.addEventListener('beforeinstallprompt', event => {
    if (!isOrderAppLocation(window.location)) return;
    event.preventDefault();
    installPrompt = event;
    publish({ canInstall: true, error: '' });
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    publish({ installed: true, canInstall: false });
  });
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', event => {
      if (event.data?.type === 'OPEN_ORDER_ALERT') publish({ newOrder: true });
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // Never reload an open payment/packing form merely because a deploy
      // happened. The operator explicitly chooses when to load an update.
      if (updateRequested) window.location.reload();
    });
  }
}

export async function installOrderApp() {
  const prompt = installPrompt;
  if (!prompt) return;
  installPrompt = null;
  publish({ canInstall: false, error: '' });
  try {
    await prompt.prompt();
    await prompt.userChoice;
  } catch {
    publish({ error: 'Use your browser menu to install Tier One Orders.' });
  }
}

export function loadOrderAppUpdate() {
  if (!registration?.waiting) return window.location.reload();
  updateRequested = true;
  registration.waiting.postMessage({ type: 'ACTIVATE_UPDATE' });
}

async function registerOrderWorker() {
  if (registrationPending || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  registrationPending = true;
  try {
    registration = await navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin/', updateViaCache: 'none' });
    const checkWaiting = () => {
      if (registration.waiting && navigator.serviceWorker.controller) publish({ updateAvailable: true });
    };
    checkWaiting();
    const watchUpdate = () => registration.installing?.addEventListener('statechange', checkWaiting);
    watchUpdate();
    registration.addEventListener('updatefound', watchUpdate);
    // A long-lived installed window also checks for a new version on return.
    window.addEventListener('focus', () => { registration.update().catch(() => {}); });
  } catch {
    registrationPending = false;
    publish({ error: 'App installation support is unavailable. You can still manage orders in this browser.' });
  }
}

export function syncOrderAppMetadata(location) {
  const enabled = isOrderAppLocation(location);
  const entries = [
    ['link', 'rel', 'manifest', 'href', '/admin/manifest.webmanifest'],
    ['link', 'rel', 'apple-touch-icon', 'href', '/admin/icons/helix-apple-touch-icon.png'],
    ['meta', 'name', 'theme-color', 'content', '#090a0c'],
    ['meta', 'name', 'apple-mobile-web-app-capable', 'content', 'yes'],
    ['meta', 'name', 'apple-mobile-web-app-title', 'content', 'T1 Orders'],
  ];
  for (const [tag, key, value, attribute, content] of entries) {
    let element = document.head.querySelector(`${tag}[${key}="${value}"][data-order-app]`);
    if (!enabled) { element?.remove(); continue; }
    if (!element) {
      element = document.createElement(tag);
      element.setAttribute(key, value);
      element.setAttribute('data-order-app', '');
      document.head.appendChild(element);
    }
    element.setAttribute(attribute, content);
  }
  if (enabled) registerOrderWorker();
}
