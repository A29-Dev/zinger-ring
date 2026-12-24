import type { Cue, CueItem, ShowEvent } from '@zinger/shared';

/**
 * Everything the host plays: music beds (crossfaded per screen), ambience, UI sounds,
 * and the MC's cues, which duck the music while he talks.
 * Baked files ship in public/audio; generated ones come from the game server's /tts/.
 */
const BAKED = './audio/';
const VOL_KEY = 'zr.volume';

export type Caption =
  | { kind: 'line'; speaker: string; text: string; mc: boolean; cue: Cue['kind'] }
  | { kind: 'scene'; title: string; cast: { name: string; blurb: string }[]; lines: { speaker: string; text: string }[]; at: number; event?: ShowEvent }
  | { kind: 'sfx'; label: string };

type Volumes = { master: number; music: number; voice: number; sfx: number };

class AudioEngine {
  vol: Volumes = { master: 0.9, music: 0.45, voice: 1, sfx: 0.7, ...JSON.parse(localStorage.getItem(VOL_KEY) ?? '{}') };
  private musicEl: HTMLAudioElement | null = null;
  private musicName: string | null = null;
  private ambienceEl: HTMLAudioElement | null = null;
  private ducked = false;
  private queue: { cue: Cue; base: string }[] = [];
  private playing = false;
  private current: HTMLAudioElement | null = null;
  /** Bumped by clear() so a cue that is mid-way stops at its next item. */
  private gen = 0;
  onCaption: (c: Caption | null) => void = () => {};
  onCueDone: (id: string) => void = () => {};

  setVolumes(v: Partial<Volumes>) {
    this.vol = { ...this.vol, ...v };
    localStorage.setItem(VOL_KEY, JSON.stringify(this.vol));
    this.applyMusicVolume();
    if (this.ambienceEl) this.ambienceEl.volume = this.vol.master * this.vol.sfx * 0.25;
  }

  private musicTarget() {
    return this.vol.master * this.vol.music * (this.ducked ? 0.28 : 1);
  }

  private applyMusicVolume() {
    if (this.musicEl) fade(this.musicEl, this.musicTarget(), 350);
  }

  /** Crossfade to a looping bed (null for silence). */
  music(name: string | null) {
    if (name === this.musicName) return;
    this.musicName = name;
    const old = this.musicEl;
    if (old) fade(old, 0, 900).then(() => old.pause());
    if (!name) {
      this.musicEl = null;
      return;
    }
    const el = new Audio(`${BAKED}music_${name}.mp3`);
    el.loop = true;
    el.volume = 0;
    el.play().catch(() => {});
    fade(el, this.musicTarget(), 900);
    this.musicEl = el;
  }

  ambience(name: string | null) {
    this.ambienceEl?.pause();
    this.ambienceEl = null;
    if (!name) return;
    const el = new Audio(`${BAKED}${name}.mp3`);
    el.loop = true;
    el.volume = this.vol.master * this.vol.sfx * 0.25;
    el.play().catch(() => {});
    this.ambienceEl = el;
  }

  /** Fire-and-forget UI sound. */
  sfx(name: string, gain = 1) {
    const el = new Audio(`${BAKED}${name}.mp3`);
    el.volume = Math.min(1, this.vol.master * this.vol.sfx * gain);
    el.play().catch(() => {});
  }

  /** Queue an MC cue; it plays after the ones before it, then reports done. */
  enqueue(cue: Cue, serverUrl: string) {
    this.queue.push({ cue, base: serverUrl });
    if (!this.playing) void this.drain();
  }

  /** Play a baked MC line through the cue queue (so it never talks over the live MC). */
  local(name: string) {
    this.enqueue({ id: `local-${name}-${Date.now()}`, kind: 'open', items: [{ type: 'baked', name }] }, '');
  }

  /** Drop everything queued (e.g. leaving a room). */
  clear() {
    this.gen++;
    this.queue = [];
    const el = this.current;
    if (el) {
      el.pause();
      el.dispatchEvent(new Event('ended'));
    }
  }

  private async drain() {
    this.playing = true;
    while (this.queue.length) {
      const { cue, base } = this.queue.shift()!;
      const gen = this.gen;
      for (const item of cue.items) {
        if (gen !== this.gen) break;
        await this.playItem(item, base, cue.kind);
      }
      this.onCaption(null);
      if (!cue.id.startsWith('local-')) this.onCueDone(cue.id);
    }
    this.setDuck(false);
    this.playing = false;
  }

  private setDuck(on: boolean) {
    if (this.ducked === on) return;
    this.ducked = on;
    this.applyMusicVolume();
  }

  private async playItem(item: CueItem, base: string, cueKind: Cue['kind']) {
    switch (item.type) {
      case 'baked': {
        const voice = item.name.startsWith('vo_');
        this.setDuck(voice || item.name.startsWith('stinger'));
        return this.playFile(`${BAKED}${item.name}.mp3`, voice ? this.vol.voice : this.vol.sfx);
      }
      case 'voice':
        this.setDuck(true);
        // Read-outs say what is already on screen, so they get no caption.
        this.onCaption(cueKind === 'read' ? null : { kind: 'line', speaker: item.speaker, text: item.text, mc: item.mc, cue: cueKind });
        return this.playFile(base + item.url, this.vol.voice);
      case 'sfx':
        this.onCaption({ kind: 'sfx', label: item.label });
        return this.playFile(base + item.url, this.vol.sfx);
      case 'scene': {
        this.setDuck(true);
        const prev = this.musicName;
        this.music('improv');
        const el = this.load(base + item.url, this.vol.voice);
        const show = () => this.onCaption({ kind: 'scene', title: item.title, cast: item.cast, lines: item.lines, at: el.currentTime / (el.duration || 1), event: item.event });
        const tick = setInterval(show, 250);
        show();
        await this.waitEnd(el);
        clearInterval(tick);
        this.music(prev);
        return;
      }
    }
  }

  private load(src: string, gain: number) {
    const el = new Audio(src);
    el.volume = Math.min(1, this.vol.master * gain);
    return el;
  }

  private playFile(src: string, gain: number) {
    return this.waitEnd(this.load(src, gain));
  }

  /** Play to the end; give up on errors, or if it stops moving. A clip that is still playing is never cut off. */
  private waitEnd(el: HTMLAudioElement): Promise<void> {
    this.current = el;
    return new Promise((resolve) => {
      let last = -1;
      let t: ReturnType<typeof setTimeout>;
      const check = () => {
        // Still playing and moving forward: keep waiting (long improv scenes, slow loads).
        if (!el.paused && !el.ended && el.currentTime > last) {
          last = el.currentTime;
          t = setTimeout(check, 5000);
        } else done();
      };
      function done() {
        clearTimeout(t);
        el.onended = el.onerror = null;
        resolve();
      }
      t = setTimeout(check, 45_000);
      el.onended = done;
      el.onerror = done;
      el.addEventListener('ended', done, { once: true });
      el.onloadedmetadata = () => {
        if (isFinite(el.duration)) {
          clearTimeout(t);
          t = setTimeout(check, el.duration * 1000 + 1500);
        }
      };
      el.play().catch(done);
    });
  }
}

function fade(el: HTMLAudioElement, to: number, ms: number): Promise<void> {
  const from = el.volume;
  const start = performance.now();
  return new Promise((resolve) => {
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / ms);
      el.volume = Math.max(0, Math.min(1, from + (to - from) * k));
      if (k < 1) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });
}

export const audio = new AudioEngine();
