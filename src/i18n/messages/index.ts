import * as ai from './ai';
import * as app from './app';
import * as enhance from './enhance';
import * as lib from './lib';
import * as library from './library';
import * as materials from './materials';
import * as props from './props';
import * as reference from './reference';
import * as studio from './studio';
import * as ui from './ui';

/** one file per area of the app, each with an `en`, a `zh` and a `fr` dictionary */
export const NAMESPACES = { ai, app, enhance, lib, library, materials, props, reference, studio, ui };

/** every namespace's English messages, merged; the key set is the source of truth */
export const EN = {
  ...ai.en,
  ...app.en,
  ...enhance.en,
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
  ...enhance.zh,
  ...lib.zh,
  ...library.zh,
  ...materials.zh,
  ...props.zh,
  ...reference.zh,
  ...studio.zh,
  ...ui.zh,
};

export const FR: Record<keyof typeof EN, string> = {
  ...ai.fr,
  ...app.fr,
  ...enhance.fr,
  ...lib.fr,
  ...library.fr,
  ...materials.fr,
  ...props.fr,
  ...reference.fr,
  ...studio.fr,
  ...ui.fr,
};
