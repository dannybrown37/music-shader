import { vi } from "vitest";

/** An in-memory localStorage for Node tests; `failWrites` simulates a full or blocked store. */
export function stubLocalStorage(initial: Record<string, string> = {}, failWrites = false): Map<string, string> {
  const data = new Map(Object.entries(initial));
  const storage: Pick<Storage, "getItem" | "setItem" | "removeItem" | "clear"> = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      if (failWrites) throw new DOMException("quota", "QuotaExceededError");
      data.set(key, String(value));
    },
    removeItem: (key) => void data.delete(key),
    clear: () => data.clear(),
  };
  vi.stubGlobal("localStorage", storage);
  return data;
}
