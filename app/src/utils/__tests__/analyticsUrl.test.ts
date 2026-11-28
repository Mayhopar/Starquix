import { describe, expect, it } from 'vitest';
import { analyticsUrl } from '../analyticsUrl';

describe('analyticsUrl', () => {
  it('counts every project as one editor page', () => {
    expect(analyticsUrl('https://demo.starquix.app/editor/browser_ac1a3639-1a27-446f-bc0f-ccefec61210e'))
      .toBe('https://demo.starquix.app/editor/:project');
  });

  it('never sends a folder path that sits in the editor route', () => {
    expect(analyticsUrl('starquix://app/editor//Users/me/site')).not.toContain('Users');
  });

  it('drops the MCP pairing code and anything else in the query, keeps utm_* and the other pages as they are', () => {
    expect(analyticsUrl('https://demo.starquix.app/?mcp=SECRET&utm_source=hn&ref=x#top'))
      .toBe('https://demo.starquix.app/?utm_source=hn');
    expect(analyticsUrl('https://demo.starquix.app/landing')).toBe('https://demo.starquix.app/landing');
  });

  it('passes through what is not a URL', () => {
    expect(analyticsUrl('not a url')).toBe('not a url');
  });
});
