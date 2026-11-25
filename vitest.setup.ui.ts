// Setup for the Vitest `ui` project (jsdom): jest-dom matchers and DOM cleanup between tests.
// Globals are off, so Testing Library cannot register its own afterEach cleanup.
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});
