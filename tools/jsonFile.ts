import { readFile } from 'node:fs/promises';

/**
 * a json object about to be updated in place, {} when the file isn't there yet. anything else
 * (unreadable, conflict markers) throws: writing on from {} would drop every other entry
 */
export async function readJsonFile<T extends object>(filePath: string): Promise<Partial<T>> {
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    throw new Error(`${filePath} is not valid JSON, fix or delete it first: ${(error as Error).message}`);
  }
}
