import { useEffect, useState } from 'react';

/** What is open and what is folded on a page, remembered on this device under the given name. */
export function useFolds(name: string) {
  const [folds, setFolds] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem(name) || '{}'); } catch { return {}; } });
  useEffect(() => localStorage.setItem(name, JSON.stringify(folds)), [name, folds]);
  return [folds, setFolds] as const;
}
