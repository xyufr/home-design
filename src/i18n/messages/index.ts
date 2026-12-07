import * as app from './app';
import * as lib from './lib';
import * as materials from './materials';
import * as props from './props';
import * as studio from './studio';
import * as library from './library';
import * as ui from './ui';

/** every namespace's English messages, merged; the key set is the source of truth */
export const EN = {
  ...app.en,
  ...lib.en,
  ...materials.en,
  ...props.en,
  ...studio.en,
  ...library.en,
  ...ui.en,
};

export const ZH: Record<keyof typeof EN, string> = {
  ...app.zh,
  ...lib.zh,
  ...materials.zh,
  ...props.zh,
  ...studio.zh,
  ...library.zh,
  ...ui.zh,
};
