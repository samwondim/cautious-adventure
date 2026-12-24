import { describe, expect, it } from 'vitest';
import { isMacPlatform, isTextEntry, searchShortcut, type ShortcutEvent } from '../../src/lib/search-shortcut';

const press = (extra: Partial<ShortcutEvent>): ShortcutEvent => ({ key: 'k', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, ...extra });
const mac = { mac: true, typing: false };
const pc = { mac: false, typing: false };

describe('the search shortcut', () => {
  it.each([
    ['Cmd+K on a Mac', press({ metaKey: true }), mac],
    ['Ctrl+K on a Mac outside a text field', press({ ctrlKey: true }), mac],
    ['Cmd+K on a Mac while typing', press({ metaKey: true }), { mac: true, typing: true }],
    ['Ctrl+K on a PC', press({ ctrlKey: true }), pc],
    ['Ctrl+K on a PC while typing', press({ ctrlKey: true }), { mac: false, typing: true }],
    ['with caps lock on', press({ ctrlKey: true, key: 'K' }), pc],
  ])('toggles for %s', (_name, event, context) => expect(searchShortcut(event, context)).toBe('toggle'));

  it('leaves Ctrl+K to a Mac user who is typing: it deletes to the end of the line', () => {
    expect(searchShortcut(press({ ctrlKey: true }), { mac: true, typing: true })).toBeNull();
  });

  it.each([
    ['K alone', press({})],
    ['with Alt', press({ ctrlKey: true, altKey: true })],
    ['with Shift', press({ ctrlKey: true, shiftKey: true, key: 'K' })],
    ['another letter', press({ ctrlKey: true, key: 'j' })],
  ])('ignores %s', (_name, event) => expect(searchShortcut(event, pc)).toBeNull());

  it('swallows a held key, so it neither toggles again nor reaches the browser', () => {
    expect(searchShortcut(press({ ctrlKey: true, repeat: true }), pc)).toBe('swallow');
  });

  it('knows the Apple platforms', () => {
    for (const p of ['MacIntel', 'iPad', 'iPhone']) expect(isMacPlatform(p), p).toBe(true);
    for (const p of ['Win32', 'Linux x86_64', 'Android', '']) expect(isMacPlatform(p), p).toBe(false);
  });

  it('knows which elements take typed text', () => {
    const el = (value: object) => value as unknown as EventTarget;
    for (const t of [{ tagName: 'INPUT', type: 'text' }, { tagName: 'INPUT', type: 'number' }, { tagName: 'TEXTAREA' }, { tagName: 'DIV', isContentEditable: true }]) expect(isTextEntry(el(t))).toBe(true);
    for (const t of [{ tagName: 'INPUT', type: 'checkbox' }, { tagName: 'BUTTON' }, { tagName: 'BODY' }]) expect(isTextEntry(el(t))).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });
});
