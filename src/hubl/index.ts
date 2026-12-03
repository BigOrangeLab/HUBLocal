// SPDX-License-Identifier: GPL-3.0-or-later
//
// The HubL layer: HubSpot-specific functions, variables and tags on top of
// the core engine. Build an environment with createHublEnvironment().

import { Environment, type EnvironmentOptions } from '../core/environment.ts';
import { FileSystemLoader } from '../core/loader.ts';
import type { Providers } from '../providers/types.ts';
import { registerHubDb } from './hubdb.ts';

export interface HublEnvironmentOptions extends EnvironmentOptions {
  /** Theme / design-manager root. Used to build a FileSystemLoader when no loader is given. */
  root?: string;
  providers?: Providers;
}

export function createHublEnvironment(opts: HublEnvironmentOptions = {}): Environment {
  const loader = opts.loader ?? (opts.root ? new FileSystemLoader(opts.root) : undefined);
  const env = new Environment({ ...opts, loader });
  registerHubDb(env, opts.providers?.hubdb);
  return env;
}

export { registerHubDb };
