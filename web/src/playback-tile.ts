import type Hls from 'hls.js/light';
import { recordingAt, clock, dayLabel, tileJumpTarget, type Recording } from './timeline';
import type { ViewState } from './view-state';
import { setControlIcon } from './control-icon';
import { element } from './dom';
import { buildTile } from './tile-controls';
import { showTileMessage, viewSuffix, type TileAction } from './tile-message';
import { recoveryOvercome } from './playback-state';
import { loadRecording, noteStall, type PreparedStream } from './tile-source';
interface PlaybackCamera {
  id: string;
  name: string;
}
export interface TileContext {
  state: ViewState;
  cursor: () => number;
  playing: () => boolean;
  speed: () => number;
  quality: () => string;
  recordings: () => Recording[];
  playableRecordings: () => Recording[];
  audioTile: () => Tile | undefined;
  setAudioTile: (tile: Tile | undefined) => void;
  selectHotspot: (id: string) => void;
  toggleFullscreen: (tile: HTMLElement) => Promise<void>;
  togglePlay: () => void;
  seekBy: (seconds: number) => void;
  seekTo: (time: number, cameraId: string) => void;
  notify: (message: string) => void;
  request: <T>(url: string, options?: RequestInit) => Promise<T>;
}
export class Tile {
  /** An optional action is offered below a non-error message, such as the jump of an empty tile. */
  setMessage(message: string, error = false, busy = true, action?: TileAction) { showTileMessage(this, message, error, busy, action); }
  audioButton = element('button', 'tile-audio');
  playButton = element('button', 'tile-play');
  flash = element('div', 'tile-flash');
  clickTimer?: ReturnType<typeof setTimeout>;
  /** Profile of the current source: native, full, balanced or fast. */
  streamProfile = 'native';
  /** What the connection allowed when the current source was loaded. */
  networkProfile = 'native';
  stalls: number[] = [];
  lastSeek = 0;
  lastCursor?: number;
  /** Position a paused picture was last moved to; reset whenever a new source loads. */
  pausedTarget?: number;
  flashTimer?: ReturnType<typeof setTimeout>;
  /** True while the tile is shown in native fullscreen or the expanded fallback overlay. */
  enlarged() { return document.fullscreenElement === this.container || this.container.classList.contains('expanded'); }
  pipButton = element('button', 'tile-pip');
  idleTimer?: ReturnType<typeof setTimeout>;
  /** Shows the controls again and hides them after 2.5 s while an enlarged tile plays. */
  wake() {
    this.container.classList.remove('idle');
    clearTimeout(this.idleTimer);
    const hides = () => this.enlarged() && this.context.playing();
    if (hides()) this.idleTimer = setTimeout(() => { if (hides()) this.container.classList.add('idle'); }, 2500);
  }
  setPlaying(playing: boolean) {
    this.wake();
    setControlIcon(this.playButton, playing ? 'pause' : 'play');
    const label = playing ? 'Pause' : 'Abspielen';
    this.playButton.setAttribute('aria-label', label);
    this.playButton.title = label;
  }
  /** Briefly shows the new playback state in the middle of the picture. */
  flashPlayback() {
    setControlIcon(this.flash, this.context.playing() ? 'play' : 'pause');
    this.flash.classList.remove('visible');
    void this.flash.offsetWidth;
    this.flash.classList.add('visible');
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => this.flash.classList.remove('visible'), 600);
  }
  frameCallback?: number;
  messageState?: string;
  messageError = false;
  playPending = false;
  video = element('video');
  container = element('div', 'camera-tile');
  message = element('div', 'tile-message');
  timestamp = element('span');
  daySecond?: number;
  codec = element('small');
  stream?: string;
  /** Conversion of the next clip, started shortly before this one ends. */
  nextStream?: PreparedStream;
  record?: Recording;
  loading = false;
  failed = false;
  epoch = 0;
  offset = 0;
  factor = 1;
  abort?: AbortController;
  hls?: Hls;
  loadedSpeed = 1;
  attempts = 0;
  recoveryStart = 0;
  /** Since when the current source has a picture without waiting for data. */
  healthySince?: number;
  recoveryTimer?: ReturnType<typeof setTimeout>;
  writingTimer?: ReturnType<typeof setTimeout>;
  writingRetries = 0;
  prefetched = new Set<string>();
  stallTimer?: ReturnType<typeof setTimeout>;
  reloadTimer?: ReturnType<typeof setTimeout>;
  progress = element('div', 'tile-progress');
  pauseTimer?: ReturnType<typeof setTimeout>;
  constructor(public camera: PlaybackCamera, public view: string | undefined, readonly context: TileContext) { buildTile(this); }
  setAudio(enabled: boolean) {
    this.video.muted = !enabled;
    setControlIcon(this.audioButton, enabled ? 'sound' : 'muted');
    this.audioButton.setAttribute('aria-pressed', String(enabled));
    const label = `${enabled ? 'Ton ausschalten' : 'Ton einschalten'} · ${this.camera.name}${viewSuffix(this.view)}`;
    this.audioButton.setAttribute('aria-label', label);
    this.audioButton.title = label;
  }
  startPlayback() {
    if (this.playPending) {
      return;
    }
    this.playPending = true;
    const epoch = this.epoch;
    void this.video.play().catch((error: Error) => {
      if (epoch !== this.epoch) {
        return;
      }
      if (error.name === 'NotAllowedError' && this.context.audioTile() === this) {
        this.context.setAudioTile(undefined);
        this.setAudio(false);
        this.context.notify('Der Browser hat die Tonwiedergabe blockiert. Bitte Ton erneut einschalten.');
      }
    }).finally(() => {
      if (epoch === this.epoch) {
        this.playPending = false;
      }
    });
  }
  applyAspect() {
    // The picture takes this shape, not the tile, so nothing beside it costs height.
    const aspect = this.context.state.aspect, video = this.video;
    const shape = aspect === 'auto' ? `${video.videoWidth || 16} / ${video.videoHeight || 9}` : aspect === 'fill' ? '16 / 9' : aspect;
    this.container.style.setProperty('--picture-aspect', shape);
    video.style.objectFit = aspect === 'fill' ? 'cover' : 'contain';
  }
  fail(message: string) {
    const record = this.record;
    this.release();
    this.record = record;
    this.failed = true;
    this.setMessage(message + ' · Bitte erneut versuchen.', true);
  }
  /** Ends a healthy phase. After a long enough one, earlier failures no longer count. */
  endHealthy() {
    if (recoveryOvercome(this.healthySince, performance.now())) {
      this.attempts = 0;
      this.recoveryStart = 0;
    }
    this.healthySince = undefined;
  }
  recover(message: string) {
    if (this.failed) {
      return;
    }
    this.endHealthy();
    if (!this.recoveryStart) {
      this.recoveryStart = performance.now();
    }
    if (this.attempts >= 3 || performance.now() - this.recoveryStart >= 30000) {
      this.fail(message);
      return;
    }
    const record = this.record;
    if (!record) {
      return;
    }
    this.attempts++;
    void this.load(record, true);
  }
  conceal() {
    if (this.frameCallback !== undefined) {
      this.video.cancelVideoFrameCallback(this.frameCallback);
    }
    this.frameCallback = undefined;
    this.container.classList.add('frame-pending');
  }
  reveal() {
    if (!this.record || this.failed || this.frameCallback !== undefined) {
      return;
    }
    const epoch = this.epoch;
    // currentTime can already reflect a seek while the compositor still holds
    // the previous frame. Reveal only after a matching frame has been decoded.
    this.frameCallback = this.video.requestVideoFrameCallback((_now, frame) => {
      this.frameCallback = undefined;
      if (epoch !== this.epoch || !this.record || this.failed) {
        return;
      }
      if (this.loading || this.video.seeking) {
        this.reveal();
        return;
      }
      const target = Math.max(0, (this.context.cursor() - this.record.start - this.offset) / this.factor);
      if (Math.abs(frame.mediaTime - target) > .65 / this.factor) {
        this.reveal();
        return;
      }
      this.container.classList.remove('frame-pending');
      this.setMessage('');
    });
  }
  release() {
    this.endHealthy();
    this.conceal();
    this.epoch++;
    clearTimeout(this.pauseTimer);
    clearTimeout(this.stallTimer);
    clearTimeout(this.recoveryTimer);
    clearTimeout(this.writingTimer);
    clearTimeout(this.reloadTimer);
    this.reloadTimer = undefined;
    this.progress.style.transform = 'scaleX(0)';
    this.abort?.abort();
    this.abort = undefined;
    this.hls?.destroy();
    this.hls = undefined;
    this.video.pause();
    this.video.removeAttribute('src');
    this.pausedTarget = undefined;
    this.video.load();
    if (this.stream) {
      const id = this.stream;
      this.stream = undefined;
      void this.context.request('/api/streams/' + id, { method: 'DELETE', keepalive: true }).catch(() => { });
    }
    if (this.nextStream) {
      const id = this.nextStream.id;
      this.nextStream = undefined;
      void this.context.request('/api/streams/' + id, { method: 'DELETE', keepalive: true }).catch(() => { });
    }
    this.loading = false;
    this.playPending = false;
    this.record = undefined;
    this.failed = false;
    this.offset = 0;
    this.factor = 1;
  }
  destroy() {
    if (this.context.audioTile() === this) {
      this.context.setAudioTile(undefined);
      this.setAudio(false);
    }
    this.release();
    this.container.remove();
  }
  load(record: Recording, recovering = false) { return loadRecording(this, record, recovering); }
  /** Whether the loaded media already holds the position. */
  buffered(target: number) {
    const ranges = this.video.buffered;
    return Array.from({ length: ranges.length }, (_, i) => [ranges.start(i), ranges.end(i)]).some(([a, b]) => target >= a && target < b);
  }
  align() {
    if (!this.record || this.loading || this.failed) {
      return;
    }
    const target = this.target(this.record);
    // A cursor jump is a seek; stalls shortly after it do not count against the conversion.
    const cursor = this.context.cursor();
    if (this.lastCursor === undefined || Math.abs(cursor - this.lastCursor) > 2) this.lastSeek = performance.now();
    this.lastCursor = cursor;
    const behind = this.stream !== undefined && this.context.playing() && target > this.video.currentTime + 3
      && this.loadedSpeed === this.context.speed() && target >= -.1;
    if (behind && this.reloadTimer === undefined && noteStall(this)) return;
    const speedChanged = this.loadedSpeed !== this.context.speed();
    if (this.stream && (target < -.1 || speedChanged || target > this.video.currentTime + 3 && this.video.readyState >= 1 && !this.buffered(target))) {
      // Scrubbing moves the cursor many times; only the last position starts an encoder.
      if (this.reloadTimer === undefined) {
        const epoch = this.epoch;
        this.reloadTimer = setTimeout(() => {
          this.reloadTimer = undefined;
          if (epoch === this.epoch && this.record && !this.failed) {
            void this.load(this.record, true);
          }
        }, 250);
      }
      return;
    }
    // While playing, small drift is corrected by the playback rate. A paused picture follows
    // every new cursor position exactly, so single-frame steps (, and .) are visible; it seeks
    // once per position, because browsers may report a time rounded to the nearest frame.
    // paused() records where the picture stopped, so the first step after pausing is seen as a move.
    const paused = !this.context.playing(), drift = Math.abs(this.video.currentTime - target) > .65 / this.factor;
    const moved = paused && this.pausedTarget !== undefined ? Math.abs(target - this.pausedTarget) > .001 : drift;
    this.pausedTarget = paused && this.video.readyState >= 1 ? target : undefined;
    if (this.video.readyState >= 1 && moved && Math.abs(this.video.currentTime - target) > .001) {
      try {
        this.conceal();
        this.reveal();
        this.video.currentTime = Math.max(0, target);
      }
      catch { }
    }
    const rate = this.context.speed() / this.factor;
    if (this.video.playbackRate !== rate) {
      this.video.playbackRate = rate;
    }
    if (this.context.playing()) {
      if (this.video.paused) {
        this.startPlayback();
      }
    }
    else if (!this.video.paused) {
      this.video.pause();
    }
  }
  updateProgress() {
    if (!this.record || !this.record.duration) {
      return;
    }
    const position = (this.offset + this.video.currentTime * this.factor) / this.record.duration;
    this.progress.style.transform = `scaleX(${Math.min(1, Math.max(0, position))})`;
  }
  current() { return recordingAt(this.context.playableRecordings(), this.camera.id, this.context.cursor(), this.view); }
  update(timestamp = clock(this.context.cursor())) {
    // The day can only change with the second; formatting it every frame would cost for nothing.
    const second = Math.floor(this.context.cursor());
    if (this.daySecond !== second) {
      this.daySecond = second;
      const day = dayLabel(second);
      if (this.timestamp.dataset.date !== day) this.timestamp.dataset.date = day;
    }
    if (this.timestamp.textContent !== timestamp) {
      this.timestamp.textContent = timestamp;
    }
    const record = this.current();
    // Without a recording the footer status and codec badge would describe nothing.
    this.container.classList.toggle('no-recording', !record);
    if (!record) {
      if (this.record) {
        this.release();
      }
      if (this.codec.textContent) this.codec.textContent = '';
      if (this.view && recordingAt(this.context.recordings(), this.camera.id, this.context.cursor(), 'unknown')) {
        this.setMessage('Kennung unklar · Erkennung in Kameraeinstellungen prüfen', false, false);
        return;
      }
      // A recording elsewhere on the day is one click away instead of a search in the timeline.
      const target = tileJumpTarget(this.context.playableRecordings(), this.camera.id, this.context.cursor(), this.view);
      this.setMessage('Keine Aufnahme zu diesem Zeitpunkt', false, false, target && {
        label: `${target.next ? 'Nächste' : 'Letzte'} Aufnahme · ${clock(target.time)}`,
        run: () => this.context.seekTo(target.time, this.camera.id),
      });
      return;
    }
    if (this.record?.id !== record.id) {
      void this.load(record);
      return;
    }
    this.align();
  }
  retry() {
    clearTimeout(this.pauseTimer);
    if (this.failed) {
      const record = this.record;
      this.attempts = 0;
      this.recoveryStart = 0;
      this.writingRetries = 0;
      this.release();
      if (record) {
        void this.load(record);
      }
    }
  }
  /** Position in the loaded media that matches the shared cursor. */
  target(record: Recording) { return (this.context.cursor() - record.start - this.offset) / this.factor; }
  paused() {
    this.video.pause();
    // The stopped picture is the starting point for frame steps (, and .) while paused.
    if (this.record && !this.loading && this.video.readyState >= 1) this.pausedTarget = this.target(this.record);
    clearTimeout(this.stallTimer);
    if (this.stream) {
      const id = this.stream;
      this.pauseTimer = setTimeout(() => {
        void this.context.request<{
          state: string;
        }>('/api/playback-sessions/' + id).then(s => {
          if (!this.context.playing() && this.stream === id && s.state !== 'complete') {
            this.release();
          }
        }).catch(() => {
          if (!this.context.playing() && this.stream === id) {
            this.release();
          }
        });
      }, 2000);
    }
  }
}
