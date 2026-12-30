/**
 * The marks this app carries, and the only way they are registered.
 *
 * It is the offline half of Iconify: the full one asks its public API for every
 * name it does not know, and brings the code for that into the first load. This
 * half cannot say what it knows, so the names are kept here.
 */
import type { IconifyJSON } from '@iconify/types';
import { addCollection as add } from '@iconify/vue/offline';

const known = new Set<string>();

export function addCollection(collection: IconifyJSON): void {
  add(collection);
  for (const name of Object.keys({ ...collection.icons, ...collection.aliases }))
    known.add(`${collection.prefix}:${name}`);
}

/** A lookup, not a signal: a mark that waits for the country flags reads `countryFlagsReady`. */
export const iconLoaded = (name: string): boolean => known.has(name);
