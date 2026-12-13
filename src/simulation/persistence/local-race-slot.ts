export const RACE_SLOT_KEY = "pitwall.race-save.v1";
export interface SaveStorage { getItem(key: string): string | null; setItem(key: string, value: string): void }
/** Caller obtains window.localStorage inside a try/catch. No storage access at import time. */
export function readRaceSlot(storage: SaveStorage): string | null { return storage.getItem(RACE_SLOT_KEY); }
export function writeRaceSlot(storage: SaveStorage, json: string, expectedPrevious: string | null): void {
  // Compare-and-set also detects another tab changing the slot after confirmation.
  if (storage.getItem(RACE_SLOT_KEY) !== expectedPrevious) throw new Error("Local save changed. Review it again before overwriting.");
  storage.setItem(RACE_SLOT_KEY, json); // Web Storage setItem is atomic on quota failure.
}
