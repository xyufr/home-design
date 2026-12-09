import * as ai from './ai';
import * as app from './app';
import * as lib from './lib';
import * as library from './library';
import * as materials from './materials';
import * as props from './props';
import * as reference from './reference';
import * as studio from './studio';
import * as ui from './ui';

/** one file per area of the app, each with an `en` and a `zh` dictionary */
export const NAMESPACES = { ai, app, lib, library, materials, props, reference, studio, ui };

/** every namespace's English messages, merged; the key set is the source of truth */
export const EN = {
  ...ai.en,
  ...app.en,
  ...lib.en,
  ...library.en,
  ...materials.en,
  ...props.en,
  ...reference.en,
  ...studio.en,
  ...ui.en,
};

export const ZH: Record<keyof typeof EN, string> = {
  ...ai.zh,
  ...app.zh,
  ...lib.zh,
  ...library.zh,
  ...materials.zh,
  ...props.zh,
  ...reference.zh,
  ...studio.zh,
  ...ui.zh,
};
