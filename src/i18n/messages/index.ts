import * as app from './app';
import * as lib from './lib';
import * as props from './props';
import * as library from './library';
import * as ui from './ui';

/** every namespace's English messages, merged; the key set is the source of truth */
export const EN = {
  ...app.en,
  ...lib.en,
  ...props.en,
  ...library.en,
  ...ui.en,
};

export const ZH: Record<keyof typeof EN, string> = {
  ...app.zh,
  ...lib.zh,
  ...props.zh,
  ...library.zh,
  ...ui.zh,
};
