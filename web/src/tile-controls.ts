import { element } from './dom';
import { setControlIcon } from './control-icon';
import { nativeErrorConverts, stallTimeoutMs } from './playback-state';
import { continueConverted, noteStall, prefetchNext, restartAfterEnd } from './tile-source';
import { viewSuffix } from './tile-message';
import type { Tile } from './playback-tile';

const androidWebView = /; wv\)/.test(navigator.userAgent);

/** Assembles picture, name, controls and media events of a new tile. */
export function buildTile(tile: Tile): void {
  const { camera, view, context } = tile;
  tile.conceal();
  tile.video.muted = true;
  tile.video.preservesPitch = true;
  tile.video.playsInline = true;
  tile.video.preload = context.state.preload as 'metadata' | 'auto';
  const header = element('div', 'tile-header'), title = element('button', 'tile-title', camera.name + viewSuffix(view));
  title.type = 'button';
  title.setAttribute('aria-label', title.textContent + ' · Als Hotspot wählen');
  title.title = title.textContent + ' · Als Hotspot wählen';
  title.onclick = () => { context.selectHotspot(camera.id); };
  // In the hotspot layout a visible marker shows that the name selects the large tile.
  const marker = element('span', 'tile-hotspot-marker');
  setControlIcon(marker, 'target');
  title.prepend(marker);
  header.append(title, tile.codec);
  const footer = element('div', 'tile-footer');
  footer.append(tile.timestamp, element('span', 'tile-status', 'AUFNAHME'));
  tile.progress.setAttribute('aria-hidden', 'true');
  tile.container.append(tile.video, header, tile.message, tile.progress, footer);
  tile.container.setAttribute('role', 'group');
  tile.container.setAttribute('aria-label', title.textContent!);
  // Controls of an enlarged tile fade out while the picture plays and nothing moves.
  for (const type of ['pointermove', 'pointerdown', 'keydown'] as const) tile.container.addEventListener(type, () => tile.wake());
  tile.container.ondblclick = () => { clearTimeout(tile.clickTimer); void context.toggleFullscreen(tile.container); };
  // In fullscreen a single click on the picture toggles playback; the delay keeps double-click for closing.
  tile.video.addEventListener('click', () => {
    if (!tile.enlarged()) return;
    clearTimeout(tile.clickTimer);
    tile.clickTimer = setTimeout(() => { context.togglePlay(); tile.flashPlayback(); }, 250);
  });
  const transport = element('div', 'tile-transport');
  transport.setAttribute('role', 'group');
  transport.setAttribute('aria-label', 'Wiedergabe');
  const back = element('button', 'tile-seek'), forward = element('button', 'tile-seek');
  for (const [button, icon, label, seconds] of [[back, 'back', '10 Sekunden zurück', -10], [forward, 'forward', '10 Sekunden vor', 10]] as const) {
    button.type = 'button';
    setControlIcon(button, icon);
    button.setAttribute('aria-label', label);
    button.title = label;
    button.onclick = () => context.seekBy(seconds);
    button.ondblclick = e => e.stopPropagation();
  }
  tile.playButton.type = 'button';
  tile.playButton.onclick = () => context.togglePlay();
  tile.playButton.ondblclick = e => e.stopPropagation();
  tile.setPlaying(context.playing());
  tile.pipButton.type = 'button';
  tile.pipButton.hidden = !document.pictureInPictureEnabled;
  setControlIcon(tile.pipButton, 'pip');
  tile.pipButton.setAttribute('aria-label', 'Bild-in-Bild · ' + camera.name);
  tile.pipButton.title = 'Bild-in-Bild';
  tile.pipButton.ondblclick = e => e.stopPropagation();
  tile.pipButton.onclick = () => {
    const request = document.pictureInPictureElement === tile.video ? document.exitPictureInPicture() : tile.video.requestPictureInPicture();
    void request.catch(() => context.notify('Bild-in-Bild ist für dieses Video nicht verfügbar.'));
  };
  const syncPip = () => tile.pipButton.setAttribute('aria-pressed', String(document.pictureInPictureElement === tile.video));
  tile.video.addEventListener('enterpictureinpicture', syncPip);
  tile.video.addEventListener('leavepictureinpicture', syncPip);
  syncPip();
  transport.append(back, tile.playButton, forward);
  tile.flash.setAttribute('aria-hidden', 'true');
  tile.container.append(tile.flash);
  footer.append(transport);
  const expand = element('button', 'tile-expand');
  setControlIcon(expand, 'expand');
  expand.type = 'button';
  expand.setAttribute('aria-label', document.fullscreenEnabled ? 'Vollbild öffnen' : 'Ansicht vergrößern');
  expand.onclick = () => void context.toggleFullscreen(tile.container);
  tile.audioButton.type = 'button';
  tile.setAudio(false);
  tile.audioButton.onclick = () => {
    const enabled = context.audioTile() !== tile;
    context.audioTile()?.setAudio(false);
    context.setAudioTile(enabled ? tile : undefined);
    tile.setAudio(enabled);
    if (enabled && context.playing()) {
      tile.startPlayback();
    }
  };
  tile.audioButton.ondblclick = e => e.stopPropagation();
  expand.ondblclick = e => e.stopPropagation();
  const actions = element('div', 'tile-actions');
  actions.append(tile.audioButton, tile.pipButton, expand);
  footer.append(actions);
  tile.video.addEventListener('error', () => {
    if (tile.record && !tile.loading) {
      const unsupported = tile.streamProfile === 'native' && !tile.stream && tile.video.error?.code === 4;
      if (unsupported && nativeErrorConverts(tile.record.codec, type => tile.video.canPlayType(type))) {
        // The browser cannot decode this codec: continue with a full-resolution conversion.
        continueConverted(tile, tile.record);
      }
      else {
        tile.recover('Video konnte nicht geladen werden');
      }
    }
  });
  tile.video.addEventListener('loadedmetadata', () => {
    tile.applyAspect();
    tile.align();
    // Android's WebView covers a video with a grey play symbol until its first seek or playback.
    if (androidWebView && !tile.video.seeking && !context.playing()) tile.video.currentTime = tile.video.currentTime;
  });
  tile.video.addEventListener('canplay', () => {
    if (!tile.failed) {
      clearTimeout(tile.stallTimer);
      clearTimeout(tile.recoveryTimer);
      tile.healthySince ??= performance.now();
      tile.align();
      tile.reveal();
    }
  });
  tile.video.addEventListener('seeked', () => tile.reveal());
  tile.video.addEventListener('seeking', () => { tile.conceal(); tile.reveal(); });
  tile.video.addEventListener('waiting', () => {
    tile.endHealthy();
    if (context.playing() && !tile.loading && noteStall(tile)) return;
    if (context.playing() && !tile.loading) {
      tile.setMessage('Wird gepuffert …');
      clearTimeout(tile.stallTimer);
      tile.stallTimer = setTimeout(() => tile.recover('Pufferung dauert zu lange'), stallTimeoutMs(context.speed()));
    }
  });
  tile.video.addEventListener('playing', () => { clearTimeout(tile.stallTimer); });
  tile.video.addEventListener('timeupdate', () => { tile.updateProgress(); prefetchNext(tile); });
  // WebKit/GStreamer may clear muted when changing playback speed.
  tile.video.addEventListener('volumechange', () => {
    if (context.audioTile() !== tile && !tile.video.muted) {
      tile.video.muted = true;
    }
  });
  tile.video.addEventListener('ended', () => {
    if (tile.record && context.cursor() < tile.record.start + tile.record.duration - 1) {
      void restartAfterEnd(tile);
    }
  });
}
