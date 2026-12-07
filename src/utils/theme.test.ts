import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidThemeMode, resolveInitialTheme, toggleThemeMode } from './theme';

test('resolveInitialTheme honors saved preference over system preference and falls back cleanly', () => {
  assert.equal(resolveInitialTheme('dark', false), 'dark');
  assert.equal(resolveInitialTheme('light', true), 'light');
  assert.equal(resolveInitialTheme(null, true), 'dark');
  assert.equal(resolveInitialTheme(undefined, false), 'light');
  assert.equal(resolveInitialTheme('invalid-value', true), 'dark');
  assert.equal(resolveInitialTheme('', false), 'light');
});

test('toggleThemeMode and isValidThemeMode behave deterministically', () => {
  assert.equal(toggleThemeMode('light'), 'dark');
  assert.equal(toggleThemeMode('dark'), 'light');
  assert.equal(isValidThemeMode('light'), true);
  assert.equal(isValidThemeMode('dark'), true);
  assert.equal(isValidThemeMode('auto'), false);
  assert.equal(isValidThemeMode(null), false);
});
