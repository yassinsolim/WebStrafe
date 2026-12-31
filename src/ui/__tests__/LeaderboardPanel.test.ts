import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunBoardRow, SurfBoards } from '../../surf/SurfBoards';
import { BOARD_POLL_MS, LeaderboardPanel } from '../surf/LeaderboardPanel';
import { FakeElement, asElement, fakeDocument, stubFakeDom } from './fakeDom';

const MAP = { id: 'surf_lumen', name: 'Lumen', stageCount: 3 };
const ROW: RunBoardRow = { name: 'ana', timeMs: 61_000, pvp: false } as RunBoardRow;

let hostChanged: () => void;
let observing: boolean;

function setup(latencyMs: number) {
  const fetchMapBoard = vi.fn(
    () => new Promise<RunBoardRow[]>((resolve) => { setTimeout(() => resolve([ROW]), latencyMs); }),
  );
  const boards = {
    available: true,
    fetchMapBoard,
    fetchStageBoard: async () => [],
    fetchKills: async () => [],
  } as unknown as SurfBoards;
  const host = new FakeElement('section');
  host.classList.add('is-active');
  const panel = new LeaderboardPanel(asElement(host), boards, [], () => 'me');
  return { panel, host, fetchMapBoard };
}

beforeEach(() => {
  vi.useFakeTimers();
  stubFakeDom();
  observing = false;
  vi.stubGlobal('MutationObserver', class {
    constructor(callback: () => void) { hostChanged = callback; }
    observe() { observing = true; }
    disconnect() { observing = false; }
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('LeaderboardPanel', () => {
  it('shows the rows of a request that takes longer than the poll', async () => {
    // away from t = 0, where the panel still counts as freshly loaded
    await vi.advanceTimersByTimeAsync(BOARD_POLL_MS * 2);
    const { panel, host, fetchMapBoard } = setup(5000);
    panel.setMap(MAP);
    hostChanged();
    await vi.advanceTimersByTimeAsync(5500);
    expect(host.textContent).toContain('ana');
    expect(fetchMapBoard).toHaveBeenCalledTimes(1);
    panel.dispose();
  });

  it('polls only while its menu section is the active one', async () => {
    const { panel, host, fetchMapBoard } = setup(10);
    panel.setMap(MAP);
    await vi.advanceTimersByTimeAsync(1000);
    host.classList.remove('is-active');
    await vi.advanceTimersByTimeAsync(BOARD_POLL_MS * 3);
    expect(fetchMapBoard).toHaveBeenCalledTimes(1);

    host.classList.add('is-active');
    hostChanged();
    expect(fetchMapBoard).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(BOARD_POLL_MS + 2000);
    expect(fetchMapBoard).toHaveBeenCalledTimes(3);
    panel.dispose();
  });

  it('keeps the keyboard focus on the stage that was picked and announces it', () => {
    const { panel, host } = setup(10);
    panel.setMap(MAP);
    host.button('Stages').click();
    const stage = host.button('Stage 2');
    stage.focus();
    stage.click();
    expect(fakeDocument.activeElement).toBe(stage);
    expect(host.contains(stage)).toBe(true);
    expect(host.button('Stage 2').getAttribute('aria-pressed')).toBe('true');
    expect(host.button('Stage 1').getAttribute('aria-pressed')).toBe('false');
    panel.dispose();
  });

  it('drops the stages the next map does not have', () => {
    const { panel, host } = setup(10);
    panel.setMap(MAP);
    host.button('Stages').click();
    host.button('Stage 3').click();
    panel.setMap({ ...MAP, stageCount: 2 });
    expect(() => host.button('Stage 3')).toThrow();
    expect(host.button('Stage 1').getAttribute('aria-pressed')).toBe('true');
    panel.dispose();
  });

  it('stops watching the menu once disposed', () => {
    const { panel } = setup(10);
    expect(observing).toBe(true);
    panel.dispose();
    expect(observing).toBe(false);
  });
});
