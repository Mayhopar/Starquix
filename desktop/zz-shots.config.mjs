// Throwaway (never committed): the screenshot harness against this branch's dev server on 3071.
import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: './e2e', workers: 1, retries: 0, timeout: 300_000, reporter: [['line']] });
