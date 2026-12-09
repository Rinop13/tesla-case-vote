import { finalizeEvent, generateSecretKey, verifyEvent } from 'nostr-tools/pure';

const params = new URLSearchParams(location.search);
const room = 'baas330-tesla-dec-2026' + (params.has('practice') ? '-rehearsal' : '');
const relays = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'];
const labels = new Map([['driver', 'Driver’s fault'], ['tesla', 'Tesla’s fault'], ['both', 'Both']]);
const votes = new Map();
const ready = new Set();
const el = id => document.getElementById(id);
const storageKey = room + '-receipt';
let receipt;
try { receipt = JSON.parse(localStorage.getItem(storageKey)); } catch {}
const presenter = params.has('results');

function render() {
  const counts = { driver: 0, tesla: 0, both: 0 };
  for (const event of votes.values()) counts[event.content]++;
  el('total').textContent = ready.size ? votes.size + (votes.size === 1 ? ' vote' : ' votes') : 'Connecting to the tally…';
  el('bars').replaceChildren();
  for (const [key, label] of labels) {
    const row = document.createElement('div');
    row.className = 'row';
    const value = document.createElement('b');
    const percent = votes.size ? Math.round(100 * counts[key] / votes.size) : 0;
    value.textContent = counts[key] + ' · ' + percent + '%';
    row.append(label, value);
    const bar = document.createElement('progress');
    bar.max = 100; bar.value = percent; bar.setAttribute('aria-label', label);
    el('bars').append(row, bar);
  }
}

function observe(url) {
  const socket = new WebSocket(url);
  socket.onopen = () => socket.send(JSON.stringify(['REQ', 'class', { kinds: [30078], '#d': [room], limit: 2000 }]));
  socket.onmessage = ({data}) => {
    try {
      const [type, sub, event] = JSON.parse(data);
      if (sub !== 'class') return;
      if (type === 'EOSE') ready.add(url);
      if (type === 'EVENT' && event.kind === 30078 && labels.has(event.content) &&
          event.tags.some(([k,v]) => k === 'd' && v === room) && verifyEvent(event)) {
        const old = votes.get(event.pubkey);
        if (!old || event.created_at > old.created_at || (event.created_at === old.created_at && event.id < old.id)) votes.set(event.pubkey, event);
      }
      render();
    } catch {}
  };
  socket.onclose = () => { ready.delete(url); render(); setTimeout(() => observe(url), 5000); };
}

function publish(url, event) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const finish = ok => { clearTimeout(timeout); socket.onclose = null; socket.close(); ok ? resolve() : reject(new Error('Unconfirmed')); };
    const timeout = setTimeout(() => finish(false), 10000);
    socket.onopen = () => socket.send(JSON.stringify(['EVENT', event]));
    socket.onclose = () => finish(false);
    socket.onmessage = ({data}) => {
      const [type, id, accepted] = JSON.parse(data);
      if (type === 'OK' && id === event.id) finish(accepted);
    };
  });
}

function results() {
  el('ballot').hidden = true; el('results').hidden = false;
  if (receipt?.saved && !presenter) el('status').textContent = 'Your vote was recorded: ' + labels.get(receipt.event.content) + '.';
  render();
  relays.forEach(observe);
}

if (presenter || receipt?.saved) results();
else if (receipt?.event) {
  const radio = Array.from(document.querySelectorAll('input')).find(r => r.value === receipt.event.content);
  if (radio) radio.checked = true;
}

el('form').onsubmit = async e => {
  e.preventDefault();
  const form = e.currentTarget, button = form.querySelector('button');
  button.disabled = true;
  el('status').textContent = 'Submitting your vote…';
  try {
    if (!receipt) {
      const key = generateSecretKey();
      const event = finalizeEvent({ kind: 30078, created_at: Math.floor(Date.now()/1000), tags: [['d', room]], content: new FormData(form).get('choice') }, key);
      receipt = { event, saved: false };
    }
    // Retrying the same signed ballot cannot count it twice.
    localStorage.setItem(storageKey, JSON.stringify(receipt));
    await Promise.any(relays.map(url => publish(url, receipt.event)));
    receipt.saved = true;
    localStorage.setItem(storageKey, JSON.stringify(receipt));
    results();
  } catch {
    if (receipt) {
      for (const input of form.querySelectorAll('input')) { input.checked = input.value === receipt.event.content; input.disabled = true; }
    }
    el('status').textContent = 'Vote not confirmed. Allow browser storage, check your connection, and retry.';
    button.textContent = 'Retry vote'; button.disabled = false;
  }
};
