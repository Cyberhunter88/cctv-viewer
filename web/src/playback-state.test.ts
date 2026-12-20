import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifyLoadIssue, conversionTooSlow, nativeErrorConverts, networkQuality, networkSwitched, nextWritingStep, recoveryOvercome, stallTimeoutMs, streamQuality, WRITING_MAX_RETRIES} from './playback-state.ts';

test('classifies HTTP statuses of failed loads', () => {
  assert.equal(classifyLoadIssue(409, 'x').kind, 'writing');
  assert.equal(classifyLoadIssue(429, 'x').kind, 'busy');
  assert.equal(classifyLoadIssue(503, 'x').kind, 'busy');
  assert.equal(classifyLoadIssue(504, 'x').kind, 'timeout');
  assert.deepEqual(classifyLoadIssue(500, 'Fehler'), {kind: 'generic', message: 'Fehler'});
  assert.equal(classifyLoadIssue(undefined, 'Fehler').message, 'Fehler');
});

test('waits for a growing file until the retry limit', () => {
  const first = nextWritingStep(0);
  assert.equal(first.retry, true);
  assert.equal(first.attempt, 1);
  assert.match(first.message, /1\/24/);
  assert.equal(nextWritingStep(WRITING_MAX_RETRIES - 1).retry, true);
  const last = nextWritingStep(WRITING_MAX_RETRIES);
  assert.equal(last.retry, false);
  assert.match(last.message, /nicht fertig/);
});

test('stall tolerance grows with speed and stays bounded', () => {
  assert.equal(stallTimeoutMs(1), 10000);
  assert.ok(stallTimeoutMs(8) > stallTimeoutMs(2));
  assert.equal(stallTimeoutMs(1000), 30000);
});

import {prefetchTarget} from './playback-state.ts';
const clip = (id: string, start: number, extra = {}) => ({id, cameraId: 'a', start, duration: 60, ...extra});
test('prefetch picks the adjacent clip only near the end', () => {
  const list = [clip('one', 0), clip('two', 60), clip('other', 60, {cameraId: 'b'}), clip('later', 400)];
  assert.equal(prefetchTarget(list, list[0], 30, 1), undefined);
  assert.equal(prefetchTarget(list, list[0], 55, 1)?.id, 'two');
  assert.equal(prefetchTarget(list, list[0], 30, 8)?.id, 'two');
  assert.equal(prefetchTarget(list, list[1], 118, 1), undefined);
  assert.equal(prefetchTarget([clip('x', 0, {view: 'wide'}), clip('y', 60, {view: 'zoom'})], clip('x', 0, {view: 'wide'}), 58, 1), undefined);
});

test('original quality converts at full resolution only when the browser cannot decode it', () => {
  const none = () => '', h264 = (type: string) => type.includes('avc1') ? 'probably' : '', both = (type: string) => /avc1|hvc1/.test(type) ? 'probably' : '';
  assert.equal(streamQuality('native', 'h264', h264, new Set()), 'native');
  assert.equal(streamQuality('native', 'hevc', both, new Set()), 'native');
  assert.equal(streamQuality('native', 'hevc', h264, new Set()), 'full');
  assert.equal(streamQuality('native', 'h264', h264, new Set(['h264'])), 'full');
  assert.equal(streamQuality('balanced', 'hevc', none, new Set()), 'balanced');
  assert.equal(streamQuality('fast', 'h264', none, new Set(['h264'])), 'fast');
});

test('a native load error converts only codecs the browser does not claim to decode', () => {
  const h264Only = (type: string) => type.includes('avc1') ? 'probably' : '';
  // An aborted request for a playable H.264 file is retried as original, not converted for the session.
  assert.equal(nativeErrorConverts('h264', h264Only), false);
  assert.equal(nativeErrorConverts('hevc', h264Only), true);
  assert.equal(nativeErrorConverts('h264', () => ''), true);
  assert.equal(nativeErrorConverts('mjpeg', h264Only), true);
  assert.equal(streamQuality('native', 'h264', () => '', new Set()), 'full');
  assert.equal(streamQuality('native', 'mjpeg', h264Only, new Set()), 'native');
});

test('full conversion falls back to balanced after three separate stalls within 30 seconds', () => {
  const stalls: number[] = [];
  assert.equal(conversionTooSlow(stalls, 10000, 0), false);
  assert.equal(conversionTooSlow(stalls, 10500, 0), false, 'events of one stall count once');
  assert.equal(conversionTooSlow(stalls, 14000, 13000), false, 'a stall right after a seek is expected');
  assert.equal(conversionTooSlow(stalls, 15000, 0), false);
  assert.equal(conversionTooSlow(stalls, 45000, 0), false, 'old stalls leave the window');
  assert.equal(conversionTooSlow(stalls, 50000, 0), false);
  assert.equal(conversionTooSlow(stalls, 55000, 0), true);
  const h264 = (type: string) => type.includes('avc1') ? 'probably' : '';
  assert.equal(streamQuality('native', 'hevc', h264, new Set(), true), 'balanced');
  assert.equal(streamQuality('native', 'h264', h264, new Set(), true), 'native');
  assert.equal(streamQuality('fast', 'hevc', h264, new Set(), true), 'fast');
});

test('automatic quality reduces only on mobile data, slow unclear links or data saving', () => {
  assert.equal(networkQuality(undefined), 'native');
  assert.equal(networkQuality({}), 'native');
  assert.equal(networkQuality({ type: 'wifi', effectiveType: '4g', downlink: 10 }), 'native');
  // Chromium reports 0 when it has no estimate yet.
  assert.equal(networkQuality({ type: 'wifi', downlink: 0 }), 'native');
  assert.equal(networkQuality({ type: 'cellular', effectiveType: '4g', downlink: 10 }), 'balanced');
  // WLAN and cable keep the original even with a low estimate; the estimate is noisy.
  assert.equal(networkQuality({ type: 'wifi', effectiveType: '3g', downlink: 1 }), 'native');
  assert.equal(networkQuality({ type: 'ethernet', downlink: 1 }), 'native');
  // An unclear type, as behind a VPN on Android, falls back to the estimate.
  assert.equal(networkQuality({ type: 'other', effectiveType: '4g', downlink: 2.5 }), 'balanced');
  assert.equal(networkQuality({ type: 'unknown', effectiveType: '4g', downlink: 10 }), 'native');
  assert.equal(networkQuality({ type: 'wifi', effectiveType: '2g', downlink: .1 }), 'native');
  assert.equal(networkQuality({ type: 'ethernet', effectiveType: 'slow-2g' }), 'native');
  // Desktop browsers report no type: the estimate alone never reduces.
  assert.equal(networkQuality({ effectiveType: '4g', downlink: 2.5 }), 'native');
  assert.equal(networkQuality({ effectiveType: '3g', downlink: 1 }), 'native');
  assert.equal(networkQuality({ effectiveType: '2g' }), 'native');
  assert.equal(networkQuality({ saveData: true }), 'fast');
  assert.equal(networkQuality({ type: 'cellular', effectiveType: '2g' }), 'fast');
  assert.equal(networkQuality({ type: 'other', effectiveType: 'slow-2g' }), 'fast');
  assert.equal(networkQuality({ type: 'wifi', saveData: true }), 'fast');
});

test('a failure counts as overcome only after the picture stayed loaded for a while', () => {
  assert.equal(recoveryOvercome(undefined, 100000), false);
  assert.equal(recoveryOvercome(1000, 5999), false);
  assert.equal(recoveryOvercome(1000, 6000), true);
});

test('only another network or data saving counts as a switch, not a new estimate', () => {
  assert.equal(networkSwitched({ type: 'other', effectiveType: '4g', downlink: 10 }, { type: 'other', effectiveType: '3g', downlink: 1 }), false);
  assert.equal(networkSwitched({ downlink: 10 }, { downlink: 1, saveData: false }), false);
  assert.equal(networkSwitched({ type: 'wifi' }, { type: 'cellular' }), true);
  assert.equal(networkSwitched({ type: 'wifi' }, { type: 'wifi', saveData: true }), true);
});

test('automatic quality follows the connection and then the original rules', () => {
  const h264 = (type: string) => type.includes('avc1') ? 'probably' : '';
  assert.equal(streamQuality('adaptive', 'h264', h264, new Set()), 'native');
  assert.equal(streamQuality('adaptive', 'h264', h264, new Set(), false, 'native'), 'native');
  assert.equal(streamQuality('adaptive', 'hevc', h264, new Set(), false, 'native'), 'full');
  assert.equal(streamQuality('adaptive', 'hevc', h264, new Set(), true, 'native'), 'balanced');
  assert.equal(streamQuality('adaptive', 'hevc', h264, new Set(), false, 'balanced'), 'balanced');
  assert.equal(streamQuality('adaptive', 'h264', h264, new Set(), false, 'fast'), 'fast');
  // A fixed choice ignores the connection.
  assert.equal(streamQuality('native', 'h264', h264, new Set(), false, 'fast'), 'native');
});
