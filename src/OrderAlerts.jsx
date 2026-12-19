import { useEffect, useState } from 'react';

const blocked = 'Allow notifications for T1 Orders in Settings → Notifications, then reopen the app.';
const unavailable = 'Could not reach order alerts. Check your connection and try again.';

async function request(token, action, payload) {
  const response = await fetch('/.netlify/functions/admin-order-push', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify({ action, ...payload }),
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error || unavailable), { status: response.status });
  return result;
}

// An old installed worker can't display pushes. Check before asking for permission.
async function readyWorker() {
  const channel = new MessageChannel();
  let timer;
  try {
    const ready = navigator.serviceWorker.ready.then(reg => new Promise(resolve => {
      channel.port1.onmessage = event => {
        if (event.data === 'READY') resolve(reg);
      };
      reg.active?.postMessage({ type: 'CHECK_ALERTS' }, [channel.port2]);
    }));
    return await Promise.race([ready, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Reopen T1 Orders or tap Update app to get order alerts.')), 8000);
    })]);
  } finally {
    clearTimeout(timer);
    channel.port1.close();
    channel.port2.close();
  }
}

function applicationKey(value) {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='), c => c.charCodeAt(0));
}

export default function OrderAlerts({ token, buttonStyle }) {
  const [device, setDevice] = useState(null);
  const [loadingError, setLoadingError] = useState('');
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    let cancelled = false;
    async function check() {
      const { pushManager } = await readyWorker();
      if (!pushManager) throw new Error('This device does not support order alerts.');
      const subscription = await pushManager.getSubscription();
      const status = await request(token, 'status', { endpoint: subscription?.endpoint });
      if (!cancelled) {
        setLoadingError('');
        setDevice({ pushManager, ...status, enabled: status.enabled && window.Notification.permission === 'granted' });
      }
    }
    check().catch(error => {
      if (!cancelled) setLoadingError(error.status || error.name === 'Error' ? error.message : unavailable);
    });
    return () => { cancelled = true; };
  }, [token, retry]);

  async function act(action) {
    setBusy(true);
    setNote('');
    try {
      const { pushManager, publicKey } = device;
      if (action === 'enable') {
        // iOS requires this permission request to start directly in the tap handler.
        const permission = await window.Notification.requestPermission();
        if (permission !== 'granted') {
          setNote(permission === 'denied' ? blocked : 'Alerts are off. Tap Enable alerts to try again.');
          return;
        }
        const subscription = await pushManager.subscribe({
          userVisibleOnly: true, applicationServerKey: applicationKey(publicKey),
        });
        await request(token, action, { subscription: subscription.toJSON() });
        setDevice({ ...device, enabled: true });
        setExpanded(true);
      } else {
        const subscription = await pushManager.getSubscription();
        if (!subscription) {
          setDevice({ ...device, enabled: false });
          setNote('This device is no longer subscribed. Enable alerts again.');
          return;
        }
        await request(token, action, { endpoint: subscription.endpoint });
        if (action === 'disable') {
          setDevice({ ...device, enabled: false });
          setExpanded(false);
          setNote('Order alerts are off on this device.');
          await subscription.unsubscribe().catch(() => {});
        } else {
          setNote('Test sent. Check Notification Center if you don’t see a banner.');
        }
      }
    } catch (error) {
      if ([409, 410].includes(error.status)) {
        setDevice({ ...device, enabled: false });
        if (error.status === 410) {
          const old = await device.pushManager.getSubscription().catch(() => null);
          await old?.unsubscribe().catch(() => {});
        }
      }
      setNote(error.status ? error.message : error.name === 'NotAllowedError' ? blocked : unavailable);
    } finally {
      setBusy(false);
    }
  }

  if (!device) return loadingError ? <div role="status">
    {loadingError} <button type="button" style={buttonStyle} onClick={() => { setLoadingError(''); setRetry(retry + 1); }}>Retry alerts</button>
  </div> : null;
  const { enabled } = device;
  return <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
    <button type="button" style={buttonStyle} disabled={busy} aria-expanded={enabled ? expanded : undefined}
      onClick={() => enabled ? setExpanded(!expanded) : act('enable')}>{enabled ? 'Alerts on' : 'Enable alerts'}</button>
    {enabled && expanded && <>
      <button type="button" style={buttonStyle} disabled={busy} onClick={() => act('test')}>Send test</button>
      <button type="button" style={buttonStyle} disabled={busy} onClick={() => act('disable')}>Turn off alerts</button>
      <small style={{ flexBasis: '100%' }}>New order alerts stay on after sign-out. Only enable them on your own device.</small>
    </>}
    {(busy || note) && <span role="status" style={{ flexBasis: '100%' }}>{busy ? 'Updating alerts…' : note}</span>}
  </div>;
}
