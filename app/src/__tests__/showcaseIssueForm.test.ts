/**
 * The "Show your site" form is how people allow us to show their site.
 * GitHub refuses to submit it until both consent boxes are ticked, and app links fill `site-url` by id.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'js-yaml';
import { describe, it, expect } from 'vitest';

type Field = {
  type: string;
  id?: string;
  attributes: { value?: string; options?: { label: string; required?: boolean }[] };
  validations?: { required?: boolean };
};
const form = load(readFileSync(join(__dirname, '../../../.github/ISSUE_TEMPLATE/showcase.yml'), 'utf8')) as {
  labels: string[];
  body: Field[];
};

describe('Show your site issue form', () => {
  it('adds the showcase label itself', () => {
    expect(form.labels).toContain('showcase');
  });

  it('says it is public before any field', () => {
    expect(form.body[0].type).toBe('markdown');
    expect(form.body[0].attributes.value).toMatch(/public/i);
  });

  it('requires the site address under the id our links fill', () => {
    const field = form.body.find((f) => f.id === 'site-url');
    expect(field?.type).toBe('input');
    expect(field?.validations?.required).toBe(true);
  });

  it('has exactly two consent boxes, both required', () => {
    const boxes = form.body.filter((f) => f.type === 'checkboxes').flatMap((f) => f.attributes.options ?? []);
    expect(boxes).toHaveLength(2);
    expect(boxes.every((b) => b.required === true)).toBe(true);
  });
});
