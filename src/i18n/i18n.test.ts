import { afterEach, describe, expect, it } from 'vitest';
import { EN, FR, NAMESPACES, ZH } from './messages';
import { currentLang, LANGS, pick, t, translate } from '.';
import { frFurnitureType } from '../lib/furnitureTypes';
import { spokenText } from '../lib/guideVoice';
import { usePrefs } from '../store/prefsStore';
import { APPLIANCES, applianceName, itemName } from '../lib/appliances';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('i18n', () => {
  afterEach(() => usePrefs.getState().setLang('en'));

  it('has the same keys in English and Chinese', () => {
    expect(Object.keys(ZH).sort()).toEqual(Object.keys(EN).sort());
    for (const [name, ns] of Object.entries(NAMESPACES)) {
      expect(Object.keys(ns.zh).sort(), name).toEqual(Object.keys(ns.en).sort());
    }
  });

  it('has every English key in French too, and nothing else', () => {
    expect(Object.keys(FR).sort()).toEqual(Object.keys(EN).sort());
    for (const [name, ns] of Object.entries(NAMESPACES)) {
      expect(Object.keys(ns.fr).sort(), name).toEqual(Object.keys(ns.en).sort());
    }
  });

  it('uses the same placeholders in French and leaves no French message empty or in Chinese', () => {
    for (const key of Object.keys(EN) as (keyof typeof EN)[]) {
      expect(FR[key].trim(), key).not.toBe('');
      expect(placeholders(FR[key]), key).toEqual(placeholders(EN[key]));
      expect(FR[key], key).not.toMatch(/[\u3400-\u9fff]/);
    }
  });

  it('offers French in the switcher and translates into it', () => {
    expect(LANGS.map((l) => l.id)).toEqual(['en', 'zh', 'fr']);
    usePrefs.getState().setLang('fr');
    expect(currentLang()).toBe('fr');
    expect(t('toolbar.render')).toBe('Rendu');
    expect(t('room.default', { n: 2 })).toBe('Pièce 2');
    expect(pick('Save', '保存', 'Enregistrer')).toBe('Enregistrer');
    // data with no French name falls back to English, never Chinese
    expect(pick('Save', '保存')).toBe('Save');
  });

  it('names furniture types and reads m² aloud in French', () => {
    expect(frFurnitureType('3-seat sofa')).toBe('canapé 3 places');
    expect(frFurnitureType('Coffee table')).toBe('table basse');
    expect(frFurnitureType('Widget')).toBeNull();
    expect(spokenText('environ 12 m².', 'fr')).toBe('environ 12 mètres carrés.');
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
    expect(itemName({ name: 'chair.glb', catalogId: '123', source: 'custom' })).toBe('chair.glb');
    usePrefs.getState().setLang('zh');
    expect(itemName(placed)).toBe('画框 (油画布)');
    usePrefs.getState().setLang('fr');
    expect(itemName(placed)).toBe('Tableau (toile)');
    for (const a of APPLIANCES) expect(a.nameFr.trim(), a.id).not.toBe('');
  });
});
