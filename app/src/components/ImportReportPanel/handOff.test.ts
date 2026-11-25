import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const { driver, localFetch } = vi.hoisted(() => ({
  driver: { terminal: { attach: vi.fn(async () => ''), idle: vi.fn(async () => true), input: vi.fn(async () => {}) } },
  localFetch: vi.fn(async () => new Response('{}')),
}));
vi.mock('@/services/desktopDriver', () => ({ desktopDriver: driver }));
vi.mock('@/utils/sqLocalBase', () => ({ localFetch }));
import { handOff, TASK_LINE } from './handOff';

const events: string[] = [];
const listen = (e: Event) => events.push(e.type);
let clipboard = '';
beforeEach(() => {
  vi.clearAllMocks();
  events.length = 0; clipboard = '';
  ['sq:ai-prompt', 'sq:open-terminal'].forEach((t) => window.addEventListener(t, listen));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async (t: string) => { clipboard = t; }) } });
});
afterEach(() => { ['sq:ai-prompt', 'sq:open-terminal'].forEach((t) => window.removeEventListener(t, listen)); vi.useRealTimers(); });

describe('handOff', () => {
  it('Starquix AI: the task goes to the composer; nothing is written or typed', async () => {
    expect(await handOff('starquix', '# Task', 'p1')).toBe('composer');
    expect(events).toEqual(['sq:ai-prompt']);
    expect(localFetch).not.toHaveBeenCalled();
    expect(driver.terminal.input).not.toHaveBeenCalled();
  });

  it('Claude Code: the task is saved in the project, the Terminal opens, the agent starts on it at the prompt', async () => {
    expect(await handOff('claude', '# Task', 'p1')).toBe('started');
    const [route, init] = localFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(route).toBe('/__sq/local/import-report');
    expect(JSON.parse(String(init.body))).toEqual({ path: 'wc://p1', name: 'ai-task.md', text: '# Task' });
    expect(events).toEqual(['sq:open-terminal']);
    expect(driver.terminal.attach).toHaveBeenCalledWith('p1');
    expect(driver.terminal.input).toHaveBeenCalledWith('p1', `\u0015claude "${TASK_LINE}"\r`);
  });

  it('a busy Terminal (an agent may be waiting on a permission): nothing is typed, the line is copied', async () => {
    vi.useFakeTimers();
    driver.terminal.idle.mockResolvedValue(false);
    const done = handOff('codex', '# Task', 'p1');
    await vi.advanceTimersByTimeAsync(3500);
    expect(await done).toBe('copied');
    expect(driver.terminal.input).not.toHaveBeenCalled();
    expect(clipboard).toBe(TASK_LINE);
    driver.terminal.idle.mockResolvedValue(true);
  });

  it('a task that can’t be saved is not handed over', async () => {
    localFetch.mockResolvedValueOnce(new Response('{}', { status: 400 }));
    await expect(handOff('claude', '# Task', 'p1')).rejects.toThrow(/couldn’t be saved/);
    expect(events).toEqual([]);
    expect(driver.terminal.input).not.toHaveBeenCalled();
  });
});
