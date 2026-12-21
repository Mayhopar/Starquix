import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { EditabilityBoundary } from '../EditabilityBoundary';
it('disables only its field and describes the concrete reason', () => {
  render(<><EditabilityBoundary capability={{ writable: false, code: 'dynamic-expression', reason: 'src is dynamic' }}><input aria-label="Source" /></EditabilityBoundary>
    <EditabilityBoundary capability={{ writable: true, writer: 'literal', spans: [], grammar: 'media-literal' }}><input aria-label="Alt" /></EditabilityBoundary></>);
  expect(screen.getByLabelText('Source')).toBeDisabled();
  expect(screen.getByLabelText('Alt')).not.toBeDisabled();
  const fieldset = screen.getByLabelText('Source').closest('fieldset')!;
  expect(document.getElementById(fieldset.getAttribute('aria-describedby')!)?.textContent).toBe('src is dynamic');
});
