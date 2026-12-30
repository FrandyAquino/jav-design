import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPTURE_LIMITS } from "../../src/core/agents/toolLimits.ts";
import {
  CAPTURE_BLOCK_KINDS,
  CAPTURE_BROWSER_STATES,
  CAPTURE_DELAYS,
  CAPTURE_ERROR_CODES,
  CAPTURE_REGIONS,
  CAPTURE_STEPS,
  type CaptureBlockKind,
  type CaptureBrowserState,
  type CaptureDelay,
  type CaptureErrorCode,
  type CaptureRegionKind,
  type CaptureStep,
  LIVE_CAPTURE_LIMITS,
} from "../../src/core/editorProtocol.ts";

function closedList<T>(list: readonly T[], want: readonly T[]): void {
  assert.ok(Object.isFrozen(list), "lista congelada");
  assert.equal(new Set(list).size, list.length, "sin duplicados");
  assert.deepEqual([...list], [...want]);
}

test("listas cerradas de capture:*", () => {
  closedList<CaptureStep>(CAPTURE_STEPS, ["prepare", "snapshot", "convert", "images", "insert"]);
  closedList<CaptureRegionKind>(CAPTURE_REGIONS, ["viewport", "page", "element"]);
  // D9: al instante, 3 s y 5 s.
  closedList<CaptureDelay>(CAPTURE_DELAYS, [0, 3000, 5000]);
  closedList<CaptureBrowserState>(CAPTURE_BROWSER_STATES, ["closed", "opening", "open", "crashed"]);
  closedList<CaptureBlockKind>(CAPTURE_BLOCK_KINDS, ["jav", "other"]);
  closedList<CaptureErrorCode>(CAPTURE_ERROR_CODES, [
    "disabled", "chromeMissing", "noPage", "notHttp", "pageTooBig", "closedDuring", "busy",
    "notOwner", "otherOwner", "profileLocked", "convert", "tooComplex", "batch", "canceled", "timeout", "stale", "disconnected",
    "noEmbed",
  ]);
  assert.throws(() => (CAPTURE_DELAYS as CaptureDelay[]).push(1000 as CaptureDelay));
});

test("LIVE_CAPTURE_LIMITS: valores de la spec, congelado, y CAPTURE_LIMITS de jav_screenshot intacto", () => {
  assert.ok(Object.isFrozen(LIVE_CAPTURE_LIMITS));
  assert.deepEqual({ ...LIVE_CAPTURE_LIMITS }, {
    urlChars: 512,
    ghostMaxPx: 1280,
    ghostQuality: 70,
    ghostChars: 1.5 * 1024 * 1024,
    stateMinMs: 250,
    settingsBytes: 4096,
    eagerWaitMs: 2000,
  });
  assert.deepEqual({ ...CAPTURE_LIMITS }, { minScale: 0.25, maxScale: 3, defaultScale: 1, maxContext: 800, maxSide: 4000 });
});
