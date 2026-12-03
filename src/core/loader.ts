// SPDX-License-Identifier: GPL-3.0-or-later

import { readFileSync, statSync } from 'node:fs';
import { posix, resolve as resolvePath, sep } from 'node:path';

export interface ResolvedTemplate {
  /** Canonical name, used for caching and relative lookups. */
  name: string;
  mtime?: number;
  load(): string;
}

export interface Loader {
  resolve(name: string, from?: string): ResolvedTemplate | null;
}

/** Normalise a template path to a root-relative posix path (no leading slash). */
export function joinTemplatePath(name: string, from?: string): string[] {
  const candidates: string[] = [];
  const clean = (p: string) => posix.normalize(p).replace(/^(\.\/)+/, '').replace(/^\/+/, '');
  if (name.startsWith('/')) return [clean(name)];
  const dir = from ? posix.dirname(from) : '.';
  if (name.startsWith('./') || name.startsWith('../')) return [clean(posix.join(dir, name))];
  // Bare paths: try next to the current template first, then from the root.
  if (from) candidates.push(clean(posix.join(dir, name)));
  candidates.push(clean(name));
  return [...new Set(candidates)];
}

/** Loads templates from a directory on disk. */
export class FileSystemLoader implements Loader {
  readonly root: string;
  constructor(root: string) { this.root = resolvePath(root); }

  resolve(name: string, from?: string): ResolvedTemplate | null {
    for (const rel of joinTemplatePath(name, from)) {
      if (rel.startsWith('..')) continue;
      const abs = resolvePath(this.root, rel);
      if (abs !== this.root && !abs.startsWith(this.root + sep)) continue;
      try {
        const st = statSync(abs);
        if (!st.isFile()) continue;
        return { name: rel, mtime: st.mtimeMs, load: () => readFileSync(abs, 'utf8') };
      } catch { /* try next */ }
    }
    return null;
  }
}

/** Loads templates from an in-memory map; handy for tests. */
export class MemoryLoader implements Loader {
  readonly files: Record<string, string>;
  constructor(files: Record<string, string>) { this.files = files; }

  resolve(name: string, from?: string): ResolvedTemplate | null {
    for (const rel of joinTemplatePath(name, from)) {
      if (Object.prototype.hasOwnProperty.call(this.files, rel)) {
        const src = this.files[rel];
        return { name: rel, load: () => src };
      }
    }
    return null;
  }
}
