// All voices are one-shots. Nothing is downloaded or played on page load.
type Cue = "open" | "close" | "keeper" | "cloud" | "select" | "next" | "back" |
  "setup" | "key" | "success" | "return" | "error";

const storageKey = "airlock.sound";
let enabled = true;
let context: AudioContext | undefined;
let wind: AudioBuffer | undefined;
let last = -Infinity;
let quietUntil = 0;
const listeners = new Set<() => void>();

export function subscribeSound(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const soundEnabled = () => enabled;

function setEnabled(value: boolean) {
  enabled = value;
  if (!enabled) {
    void context?.close().catch(() => {});
    context = undefined;
    wind = undefined;
    quietUntil = 0;
  }
  listeners.forEach(fn => fn());
}

export function toggleSound() {
  setEnabled(!enabled);
  try { localStorage.setItem(storageKey, enabled ? "on" : "off"); } catch {}
  if (enabled) {
    last = -Infinity;
    unlock();
    sound("open");
  }
}

function unlock() {
  if (!enabled || !window.AudioContext) return;
  try {
    context ??= new AudioContext({ latencyHint: "interactive" });
    if (context.state !== "running") void context.resume().catch(() => {});
  } catch { /* Audio is optional in embedded browsers. */ }
}

export function installSound() {
  try { setEnabled(localStorage.getItem(storageKey) !== "off"); } catch {}
  const sync = (e: StorageEvent) => {
    if (e.key === storageKey) setEnabled(e.newValue !== "off");
  };
  function activate(e: MouseEvent) {
    if (!e.isTrusted || !(e.target instanceof Element) || e.target.closest(".sound-toggle")) return;
    if (e.target.closest("button, a, summary, dialog")) unlock();
  }
  function key(e: KeyboardEvent) {
    if (e.isTrusted && !e.repeat && ["ArrowRight", "ArrowLeft", "Escape", " "].includes(e.key)
        && document.querySelector(".story")) unlock();
  }
  window.addEventListener("storage", sync);
  document.addEventListener("keydown", key, true);
  document.addEventListener("click", activate, true);
  return () => {
    window.removeEventListener("storage", sync);
    document.removeEventListener("keydown", key, true);
    document.removeEventListener("click", activate, true);
  };
}

export function sound(cue: Cue) {
  if (!enabled || !context || document.hidden) return;
  const now = performance.now();
  const outcome = cue === "success" || cue === "error" || cue === "return";
  if (!outcome && cue !== "cloud" && (now < quietUntil || now - last < 42)) return;
  last = now;
  if (outcome || cue === "cloud") quietUntil = now + 380;
  if (cue === "keeper") quietUntil = now + 170;
  try { play(context, cue); } catch { /* Never interrupt a wallet action. */ }
}

function play(ctx: AudioContext, cue: Cue) {
  const t = ctx.currentTime + .004;
  function envelope(start: number, attack: number, duration: number, peak: number) {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(peak, start + attack);
    gain.gain.exponentialRampToValueAtTime(peak * .14, start + attack + (duration - attack) * .43);
    gain.gain.exponentialRampToValueAtTime(.00001, start + duration);
    gain.connect(ctx.destination);
    return gain;
  }
  function note(hz: number, end: number, duration: number, level: number, delay = 0) {
    const osc = ctx.createOscillator();
    const start = t + delay;
    osc.frequency.setValueAtTime(hz, start);
    osc.frequency.exponentialRampToValueAtTime(end, start + duration * .32);
    osc.connect(envelope(start, .009, duration, level));
    osc.start(start);
    osc.stop(start + duration);
  }
  function air(duration: number, level: number, direction = 1, high = 1450) {
    if (!wind) {
      wind = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const samples = wind.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    const source = ctx.createBufferSource();
    source.buffer = wind;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = .72;
    const peak = t + duration * .42;
    filter.frequency.setValueAtTime(280, t);
    filter.frequency.exponentialRampToValueAtTime(high, peak);
    filter.frequency.exponentialRampToValueAtTime(320, t + duration);
    const pan = ctx.createStereoPanner();
    pan.pan.setValueAtTime(-.28 * direction, t);
    pan.pan.linearRampToValueAtTime(.28 * direction, t + duration);
    source.connect(filter).connect(pan).connect(envelope(t, duration * .42, duration, level));
    source.start(t);
    source.stop(t + duration);
  }

  switch (cue) {
    case "keeper": {
      const pitch = .96 + Math.random() * .08;
      note(315 * pitch, 620 * pitch, .21, .075);
      note(710 * pitch, 830 * pitch, .22, .038, .085);
      break;
    }
    case "cloud":
      // Only wind on entry. The rising chord belongs to a confirmed action.
      air(.99, .19, 1, 1160);
      break;
    case "setup": air(.22, .095, 1, 1900); break;
    case "open": note(320, 523, .21, .049); air(.16, .055); break;
    case "close": note(440, 294, .16, .042); break;
    case "select": note(740, 659, .095, .028); break;
    case "key": note(480, 330, .064, .023); break;
    case "next": note(440, 587, .15, .035); break;
    case "back": note(523, 392, .15, .035); break;
    case "success":
      note(523, 523, .4, .055);
      note(659, 659, .42, .04, .075);
      note(784, 784, .55, .045, .15);
      break;
    case "return":
      note(659, 659, .26, .05);
      note(523, 523, .4, .048, .095);
      break;
    case "error":
      note(330, 294, .18, .055);
      note(262, 247, .25, .055, .115);
      break;
  }
}
