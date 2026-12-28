// @vitest-environment node
import { expect, it } from 'vitest';
import { failureSummary } from '../e2e/support/failure';

it('reports a strict locator count without printing the selector or matched elements', () => {
  const message = [
    'Error: expect(locator).toContainText(expected) failed',
    '',
    'Locator: getByText("private")',
    'Error: strict mode violation: getByText("private") resolved to 2 elements:',
    '    1) <li>private</li>',
  ].join('\n');
  expect(failureSummary(message)).toBe('strict mode, elements 2');
});

it('keeps element counts separate from values in the page', () => {
  expect(failureSummary('TimeoutError: locator.click: Timeout 30000ms exceeded.')).toBe('timeout');
  expect(
    failureSummary('Error: expect(locator).toBeVisible() failed\nError: element(s) not found'),
  ).toBe('mismatch, elements 0');
  expect(failureSummary('Error: expect(locator).toHaveCount(expected) failed\nReceived: 3')).toBe(
    'mismatch, elements 3',
  );
  expect(
    failureSummary(
      'Error: expect(locator).toContainText(expected) failed\nReceived string: "private"',
    ),
  ).toBe('mismatch');
  expect(failureSummary('Error: expect(received).toBe(expected)\nReceived: 12345')).toBe(
    'mismatch',
  );
  expect(failureSummary('private resolved to 12345 elements:')).toBe('other');
  expect(failureSummary(undefined)).toBe('other');
});

it('classifies a mismatch even when a private assertion label comes first', () => {
  expect(
    failureSummary('Error: private\n\nexpect(received).toEqual(expected)\nReceived: private'),
  ).toBe('mismatch');
});
