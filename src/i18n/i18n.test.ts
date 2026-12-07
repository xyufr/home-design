import { afterEach, describe, expect, it } from 'vitest';
import { EN, ZH } from './messages';
import * as app from './messages/app';
import * as lib from './messages/lib';
import * as library from './messages/library';
import * as props from './messages/props';
import * as ui from './messages/ui';
import { currentLang, pick, t, translate } from '.';
import { usePrefs } from '../store/prefsStore';
import { APPLIANCES, applianceName, itemName } from '../lib/appliances';

const NAMESPACES = { app, lib, library, props, ui };

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('i18n', () => {
  afterEach(() => usePrefs.getState().setLang('en'));

  it('has the same keys in English and Chinese', () => {
    expect(Object.keys(ZH).sort()).toEqual(Object.keys(EN).sort());
    for (const [name, ns] of Object.entries(NAMESPACES)) {
      expect(Object.keys(ns.zh).sort(), name).toEqual(Object.keys(ns.en).sort());
    }
  });

  it('merges every namespace without a key clash', () => {
    const total = Object.values(NAMESPACES).reduce((n, ns) => n + Object.keys(ns.en).length, 0);
    expect(Object.keys(EN)).toHaveLength(total);
  });

  it('uses the same placeholders in both languages and leaves no message empty', () => {
    for (const key of Object.keys(EN) as (keyof typeof EN)[]) {
      expect(EN[key].trim(), key).not.toBe('');
      expect(ZH[key].trim(), key).not.toBe('');
      expect(placeholders(ZH[key]), key).toEqual(placeholders(EN[key]));
    }
  });

  it('defaults to English and switches to Chinese', () => {
    expect(currentLang()).toBe('en');
    expect(t('toolbar.render')).toBe('Render');
    usePrefs.getState().setLang('zh');
    expect(t('toolbar.render')).toBe('渲染');
    expect(pick('Save', '保存')).toBe('保存');
  });

  it('fills placeholders', () => {
    expect(translate('en', 'room.default', { n: 3 })).toBe('Room 3');
    expect(translate('zh', 'room.default', { n: 3 })).toBe('房间 3');
    expect(translate('zh', 'menu.confirmDelete', { name: 'A' })).toBe('删除项目「A」？此操作无法撤销。');
  });

  it('gives every built-in item an English name and shows placed items in the UI language', () => {
    for (const a of APPLIANCES) expect(a.nameEn, a.id).toMatch(/^[\x20-\x7e]+$/);
    const frame = APPLIANCES.find((a) => a.id === 'picture-frame')!;
    expect(applianceName(frame)).toBe('Picture frame (canvas)');
    // scenes store the Chinese name, as they always have
    const placed = { name: frame.name, catalogId: `appliance:${frame.id}`, source: 'appliance' as const };
    expect(itemName(placed)).toBe('Picture frame (canvas)');
    expect(itemName({ ...placed, name: 'My art' })).toBe('My art');
    expect(itemName({ name: 'BILLY', catalogId: '123', source: 'ikea' })).toBe('BILLY');
    usePrefs.getState().setLang('zh');
    expect(itemName(placed)).toBe('画框 (油画布)');
  });
});
