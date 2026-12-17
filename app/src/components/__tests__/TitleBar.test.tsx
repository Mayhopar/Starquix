// The window's title bar: dragging its empty space moves the window, its buttons stay clickable. Home's bar sits under
// every project tab (main.mjs project views), and macOS merges every page's drag areas: while a project is in front,
// Home's bar must not drag, or it swallows the clicks on the project's own title-bar buttons (Preview, Publish).
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TitleBar } from '../TitleBar';

describe('TitleBar', () => {
  it('drags around its controls by default: the bar drags, its buttons do not', () => {
    render(<TitleBar><button>Publish</button></TitleBar>);
    const bar = screen.getByTestId('title-bar');
    expect(bar.className).toContain('[-webkit-app-region:drag]');
    expect(bar.className).toContain('[&_button]:[-webkit-app-region:no-drag]');
  });
  it('a bar under another page (drag={false}) drags nowhere', () => {
    render(<TitleBar drag={false}><button>Projects</button></TitleBar>);
    const bar = screen.getByTestId('title-bar');
    expect(bar.className).not.toContain('[-webkit-app-region:drag]');
    expect(bar.className).toContain('[-webkit-app-region:no-drag]');
  });
});
