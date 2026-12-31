const STORAGE_KEY = 'webstrafe-selected-map-v1';

interface MapSelectionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function resolveSelectedMapId(
  storedMapId: string | null,
  availableMapIds: Iterable<string>,
  fallbackMapId: string,
): string {
  if (!storedMapId) return fallbackMapId;
  for (const mapId of availableMapIds) {
    if (mapId === storedMapId) return storedMapId;
  }
  return fallbackMapId;
}

export function loadSelectedMapId(
  availableMapIds: Iterable<string>,
  fallbackMapId: string,
  storage?: MapSelectionStorage,
): string {
  try {
    // reading window.localStorage itself throws when the browser blocks site data
    const stored = (storage ?? localStorage).getItem(STORAGE_KEY);
    return resolveSelectedMapId(stored, availableMapIds, fallbackMapId);
  } catch {
    return fallbackMapId;
  }
}

export function saveSelectedMapId(
  mapId: string,
  storage?: MapSelectionStorage,
): boolean {
  try {
    (storage ?? localStorage).setItem(STORAGE_KEY, mapId);
    return true;
  } catch {
    return false;
  }
}
