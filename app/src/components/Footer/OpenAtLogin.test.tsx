import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { OpenAtLogin } from './OpenAtLogin';

afterEach(() => vi.unstubAllGlobals());

it('shows the setting from the desktop app and saves a flip', async () => {
  const set = vi.fn(async (on: boolean) => on);
  vi.stubGlobal('sqDesktop', { login: { get: vi.fn(async () => false), set } });
  render(<OpenAtLogin />);
  const toggle = await screen.findByRole('switch', { name: 'Open at login' });
  expect(toggle).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(toggle);
  expect(set).toHaveBeenCalledWith(true);
  await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
});

it('renders nothing in the browser and on Linux (no login bridge)', () => {
  vi.stubGlobal('sqDesktop', { login: null });
  const { container } = render(<OpenAtLogin />);
  expect(container).toBeEmptyDOMElement();
});
