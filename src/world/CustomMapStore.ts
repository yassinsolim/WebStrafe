import { openDB, type IDBPDatabase } from 'idb';
import type { CustomMapRecord } from './types';

const DB_NAME = 'webstrafe-db';
const STORE_NAME = 'custom-maps';
const DB_VERSION = 1;

async function withDb<T>(run: (db: IDBPDatabase) => Promise<T>): Promise<T> {
  const db = await openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    },
  });
  try {
    return await run(db);
  } finally {
    db.close();
  }
}

/** startup waits for this, so a browser that blocks IndexedDB gets no custom maps instead of no game */
export async function listCustomMaps(): Promise<CustomMapRecord[]> {
  try {
    return await withDb((db) => db.getAll(STORE_NAME));
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('[Maps] Custom maps are unavailable:', error);
    return [];
  }
}

export async function saveCustomMap(record: CustomMapRecord): Promise<void> {
  await withDb((db) => db.put(STORE_NAME, record));
}

export async function deleteCustomMap(id: string): Promise<void> {
  await withDb((db) => db.delete(STORE_NAME, id));
}
