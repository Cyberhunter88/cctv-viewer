import { prefetchTarget, WRITING_RETRY_MS, classifyLoadIssue, conversionTooSlow, networkQuality, nextWritingStep, streamQuality, type ConnectionInfo, type NetworkQuality } from './playback-state';
import type { Tile, TileContext } from './playback-tile';
import type { Recording } from './timeline';

// Linux WebKit's GStreamer MediaSource can fail with multiple HLS audio streams.
// Fragmented MP4 avoids that backend path and still supports compressed playback.
const useProgressiveOnLinuxWebKit = navigator.platform.startsWith('Linux') && navigator.vendor === 'Apple Computer, Inc.';
// The light build omits subtitles, DRM, CMCD and alternate audio, none of which
// the server's own single-rendition streams use.
let hlsModule: Promise<typeof import('hls.js/light')> | undefined;
function loadHls() { return hlsModule ??= import('hls.js/light'); }
// Codecs the browser refused in this session; their originals are converted at full resolution.
const unsupportedCodecs = new Set<string>();
// Set once full-resolution conversion could not keep up; later loads use the balanced profile.
let fullTooSlow = false;
let slowNoted = false;
let conversionNoted = false;
let reducedNoted = false;
/** The browser's connection estimate, where it offers one (Chromium, Android WebView). */
export function connection(): (ConnectionInfo & EventTarget) | undefined {
  return (navigator as Navigator & { connection?: ConnectionInfo & EventTarget }).connection;
}
/** What "Automatisch" currently plays on this connection. */
export function currentNetworkQuality(): NetworkQuality { return networkQuality(connection()); }

/** A conversion of the next clip, started shortly before the current one ends. */
export interface PreparedStream { id: string; url: string; offset: number; factor: number; recording: string; profile: string; speed: number; transport: string; created: number }
interface StreamAnswer { id: string; url: string; offset: number; factor: number }
// The server drops a stream nobody fetched after 15 s; an older prepared stream is not used.
const PREPARED_MAX_AGE_MS = 12000;
// A prepared stream starts at the beginning of its clip and is used only for a cursor close to it
// (in seconds of playback, so faster playback may be further into the clip).
const PREPARED_MAX_OFFSET = 2;
function streamTransport(tile: Tile): string {
  return !useProgressiveOnLinuxWebKit && tile.video.canPlayType('application/vnd.apple.mpegurl') ? 'hls' : 'mp4';
}
function noteConversion(context: TileContext) {
  if (conversionNoted) return;
  conversionNoted = true;
  context.notify('Der Browser kann das Originalformat nicht abspielen. Es wird in voller Auflösung umgewandelt.');
}
/** The browser cannot decode this codec: continue with a full-resolution conversion. */
export function continueConverted(tile: Tile, record: Recording) {
  unsupportedCodecs.add(record.codec);
  noteConversion(tile.context);
  void tile.load(record, true);
}

/**
 * Counts stalls of a full-resolution conversion. When the server cannot keep up, the tile
 * switches to the balanced profile instead of restarting the same conversion again and again.
 */
export function noteStall(tile: Tile): boolean {
  const context = tile.context;
  if (tile.streamProfile !== 'full' || !tile.record || !conversionTooSlow(tile.stalls, performance.now(), tile.lastSeek)) return false;
  fullTooSlow = true;
  tile.stalls = [];
  if (!slowNoted) {
    slowNoted = true;
    context.notify('Die Umwandlung in voller Auflösung ist für diesen Server zu langsam. Es wird „Ausgewogen“ verwendet.');
  }
  void tile.load(tile.record, true);
  return true;
}

export async function loadRecording(tile: Tile, record: Recording, recovering: boolean): Promise<void> {
  const context = tile.context;
  tile.pausedTarget = undefined;
  const different = tile.record?.id !== record.id;
  // release() discards a prepared stream; this load may still want it.
  let prepared = tile.nextStream;
  tile.nextStream = undefined;
  tile.release();
  if (different && !recovering) {
    tile.attempts = 0;
    tile.recoveryStart = 0;
    tile.writingRetries = 0;
  }
  tile.record = record;
  const epoch = tile.epoch;
  tile.loading = true;
  tile.reveal();
  tile.setMessage('Aufnahme wird geladen …');
  tile.codec.textContent = record.codec === 'hevc' ? 'H.265' : record.codec.toUpperCase();
  tile.loadedSpeed = context.speed();
  if (recovering && tile.recoveryStart) {
    tile.recoveryTimer = setTimeout(
      () => tile.fail('Wiederherstellung nach 30 Sekunden beendet'),
      Math.max(1, 30000 - (performance.now() - tile.recoveryStart)),
    );
  }
  const selected = context.quality();
  const network = currentNetworkQuality();
  const quality = streamQuality(selected, record.codec, type => tile.video.canPlayType(type), unsupportedCodecs, fullTooSlow, network);
  tile.streamProfile = quality;
  tile.networkProfile = network;
  if (quality === 'full') noteConversion(context);
  const reduced = selected === 'adaptive' && (quality === 'balanced' || quality === 'fast');
  if (reduced && !reducedNoted) {
    reducedNoted = true;
    context.notify('Langsame oder mobile Verbindung: Aufnahmen werden reduziert geladen. „Original“ ist unter Qualität wählbar.');
  }
  tile.codec.textContent += quality === 'full' ? ' · umgewandelt' : reduced ? ' · reduziert' : '';
  try {
    if (quality === 'native') {
      if (prepared) {
        void context.request('/api/streams/' + prepared.id, { method: 'DELETE' }).catch(() => { });
        prepared = undefined;
      }
      // A HEAD request reveals a recording that is still being written before
      // the video element turns the HTTP error into a misleading codec error.
      // Checked on every load: the file can start growing at any time, and the
      // video element would report that as a codec error.
      tile.abort = new AbortController();
      await context.request('/api/recordings/' + record.id + '/file', { method: 'HEAD', signal: tile.abort.signal });
      if (epoch !== tile.epoch) {
        return;
      }
      tile.writingRetries = 0;
      tile.video.src = '/api/recordings/' + record.id + '/file';
      tile.offset = 0;
    }
    else {
      tile.abort = new AbortController();
      const transport = streamTransport(tile);
      const offset = Math.max(0, context.cursor() - record.start);
      const wanted = { recording: record.id, offset, profile: quality, speed: context.speed(), transport };
      const usable = prepared && prepared.recording === record.id && prepared.profile === quality && prepared.speed === wanted.speed
        && prepared.transport === transport && offset <= PREPARED_MAX_OFFSET * Math.max(1, wanted.speed) && performance.now() - prepared.created < PREPARED_MAX_AGE_MS;
      if (prepared && !usable) {
        void context.request('/api/streams/' + prepared.id, { method: 'DELETE' }).catch(() => { });
      }
      const stream: StreamAnswer = usable ? prepared! : await context.request<StreamAnswer>('/api/streams', { method: 'POST', body: JSON.stringify(wanted), signal: tile.abort.signal });
      prepared = undefined;
      if (epoch !== tile.epoch) {
        void context.request('/api/streams/' + stream.id, { method: 'DELETE' }).catch(() => { });
        return;
      }
      tile.stream = stream.id;
      tile.offset = stream.offset;
      tile.factor = stream.factor;
      if (transport === 'mp4') {
        tile.video.src = stream.url;
      }
      // A growing EVENT playlist starts at the recording origin, not the live edge.
      else if (transport === 'hls') {
        const {default:Hls}=await loadHls();
        if(epoch!==tile.epoch)return;
        if(!Hls.isSupported()){
          if(!tile.video.canPlayType('application/vnd.apple.mpegurl'))throw new Error('HLS wird nicht unterstützt');
          tile.video.src=stream.url;
        }
        else {
          tile.hls = new Hls({ startPosition: 0, maxBufferLength: 20, maxMaxBufferLength: 40, backBufferLength: 10 });
          tile.hls.on(Hls.Events.ERROR, (_event, data) => {
            if (data.fatal) {
              tile.recover('Streaming unterbrochen');
            }
          });
          tile.hls.loadSource(stream.url);
          tile.hls.attachMedia(tile.video);
        }
      }
      else {
        throw new Error('HLS wird nicht unterstützt');
      }
    }
    if (epoch !== tile.epoch) {
      return;
    }
    tile.loading = false;
    tile.align();
  }
  catch (e) {
    if (epoch !== tile.epoch) {
      return;
    }
    if ((e as Error).name === 'AbortError') {
      tile.loading = false;
      return;
    }
    const issue = classifyLoadIssue((e as { status?: number }).status, (e as Error).message);
    if (issue.kind === 'writing') {
      // The recorder still writes this file. Wait for it instead of burning recovery attempts.
      const step = nextWritingStep(tile.writingRetries);
      if (step.retry) {
        tile.writingRetries = step.attempt;
        // Stays loading while waiting, so video events cannot replace this message.
        tile.setMessage(step.message);
        tile.writingTimer = setTimeout(() => { if (epoch === tile.epoch && tile.record) { void tile.load(tile.record, true); } }, WRITING_RETRY_MS);
      }
      else {
        tile.fail(step.message);
      }
      return;
    }
    tile.loading = false;
    tile.recover(issue.message);
  }
}

// The stream ended before the recording did. If the file grew meanwhile, say
// so: the reload then waits for the reindexed recording instead of looping.
export async function restartAfterEnd(tile: Tile): Promise<void> {
  const context = tile.context;
  const id = tile.stream, epoch = tile.epoch;
  let grown = false;
  if (id) {
    try {
      grown = (await context.request<{ sourceChanged?: boolean }>('/api/playback-sessions/' + id)).sourceChanged === true;
    }
    catch { }
  }
  if (epoch !== tile.epoch) {
    return;
  }
  tile.release();
  tile.update();
  // load() has already shown its own loading text; replace it with the reason.
  if (grown && tile.loading) {
    tile.setMessage('Aufnahme wurde während der Wiedergabe erweitert …');
  }
}

// Prepares the switch at the clip boundary. For a reduced clip the server already starts
// converting the next one, so it plays without waiting for the first segment. A conversion in
// full resolution is too expensive to run twice per camera. There, and for an original, it
// reads the first bytes: this warms the file cache, and it surfaces a clip that is still being
// written (409) early, which also queues its reindexing.
export function prefetchNext(tile: Tile): void {
  const context = tile.context;
  if (!tile.record || tile.loading || tile.failed || !context.playing()) {
    return;
  }
  const next = prefetchTarget(context.playableRecordings(), tile.record, context.cursor(), context.speed());
  if (!next || tile.prefetched.has(next.id)) {
    return;
  }
  if (tile.prefetched.size > 50) {
    tile.prefetched.clear();
  }
  tile.prefetched.add(next.id);
  if (tile.stream && tile.streamProfile !== 'full') {
    void prepareStream(tile, next);
    return;
  }
  void context.request('/api/recordings/' + next.id + '/file', { headers: { Range: 'bytes=0-262143' }, keepalive: false }).catch(() => { });
}

async function prepareStream(tile: Tile, next: Recording): Promise<void> {
  const context = tile.context, epoch = tile.epoch;
  const profile = streamQuality(context.quality(), next.codec, type => tile.video.canPlayType(type), unsupportedCodecs, fullTooSlow, currentNetworkQuality());
  // An original needs no preparation, and full resolution would compete with the running pictures.
  if (profile === 'native' || profile === 'full') return;
  const wanted = { recording: next.id, offset: 0, profile, speed: context.speed(), transport: streamTransport(tile) };
  let stream: StreamAnswer;
  try {
    stream = await context.request<StreamAnswer>('/api/streams', { method: 'POST', body: JSON.stringify(wanted) });
  }
  catch {
    // Busy encoders or a clip still being written: the regular load handles it at the boundary.
    return;
  }
  if (epoch !== tile.epoch || tile.nextStream) {
    void context.request('/api/streams/' + stream.id, { method: 'DELETE' }).catch(() => { });
    return;
  }
  tile.nextStream = { ...stream, recording: next.id, profile, speed: wanted.speed, transport: wanted.transport, created: performance.now() };
}
