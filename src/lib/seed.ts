import { defaultSettings, type Database } from "@/types";

/** Short random id, prefixed to keep it readable. */
export function uid(): string {
  return "h" + Math.random().toString(36).slice(2, 9);
}

/** Initial dataset for a fresh install: empty, people are added or imported by the user. */
export function seed(): Database {
  return { people: [], monthAvail: {}, plan: {}, settings: defaultSettings() };
}
