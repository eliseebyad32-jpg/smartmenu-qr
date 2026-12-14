import { RestaurantOrder } from '../types/menu';

let sharedAudioContext: AudioContext | null = null;

function getAudioContextCtor(): (typeof AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext || w.webkitAudioContext || null;
}

function getOrCreateAudioContext(): AudioContext | null {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  if (!sharedAudioContext || sharedAudioContext.state === 'closed') {
    sharedAudioContext = new Ctor();
  }
  return sharedAudioContext;
}

export async function unlockOrderAudio(): Promise<'ready' | 'blocked' | 'unsupported'> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return 'unsupported';
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    return ctx.state === 'running' ? 'ready' : 'blocked';
  } catch {
    return 'blocked';
  }
}

export async function playNewOrderChime(): Promise<'played' | 'blocked' | 'unsupported'> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return 'unsupported';

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
  } catch {
    return 'blocked';
  }

  if (ctx.state !== 'running') {
    return 'blocked';
  }

  try {
    const now = ctx.currentTime;
    const notes = [
      { freq: 880, start: 0, duration: 0.22 },
      { freq: 1174.66, start: 0.16, duration: 0.34 },
      { freq: 1318.51, start: 0.34, duration: 0.42 },
    ];

    for (const note of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(note.freq, now + note.start);

      gain.gain.setValueAtTime(0.0001, now + note.start);
      gain.gain.exponentialRampToValueAtTime(0.18, now + note.start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + note.start + note.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.start);
      osc.stop(now + note.start + note.duration + 0.02);
    }

    return 'played';
  } catch {
    return 'blocked';
  }
}

export type BrowserNotifStatus = NotificationPermission | 'unsupported';

export function getBrowserNotificationPermission(): BrowserNotifStatus {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotifStatus> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'unsupported';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function showBrowserOrderNotification(
  restaurantName: string,
  order: RestaurantOrder,
  totalFormatted: string,
  language: 'fr' | 'en'
): boolean {
  if (
    typeof window === 'undefined' ||
    typeof Notification === 'undefined' ||
    Notification.permission !== 'granted'
  ) {
    return false;
  }

  try {
    const itemsPreview = order.items
      .slice(0, 3)
      .map((line) => `${line.quantity} × ${language === 'en' ? line.name.en || line.name.fr : line.name.fr}`)
      .join(', ');
    const more = order.items.length > 3 ? ` (+${order.items.length - 3})` : '';
    const title =
      language === 'en'
        ? `${restaurantName} — TABLE ${order.tableNumber}`
        : `${restaurantName} — COMMANDE TABLE ${order.tableNumber}`;
    const body = `${itemsPreview}${more} · TOTAL : ${totalFormatted}`;

    const notif = new Notification(title, {
      body,
      tag: `smartmenu-order-${order.id}`,
    });
    notif.onclick = () => {
      window.focus();
      notif.close();
    };
    return true;
  } catch {
    return false;
  }
}
