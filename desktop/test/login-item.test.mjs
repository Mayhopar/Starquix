import { expect, it } from 'vitest';
import { keepRunning, launchHidden } from '../src/login-item.mjs';

it('Open at login keeps the app running after its window closes', () => {
  expect(keepRunning({ openAtLogin: true })).toBe(true);
  expect(keepRunning({ openAtLogin: false })).toBe(false);
});

it('a launch at login opens no window: macOS answers wasOpenedAtLogin, Windows passes --hidden', () => {
  expect(launchHidden({ wasOpenedAtLogin: true, argv: [] })).toBe(true);
  expect(launchHidden({ argv: ['Starquix.exe', '--hidden'] })).toBe(true);
  expect(launchHidden({ wasOpenedAtLogin: false, argv: ['Starquix'] })).toBe(false);
});
