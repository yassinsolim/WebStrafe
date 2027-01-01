import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Scoreboard, type ScoreboardView } from './Scoreboard';
import type { ScoreboardRow } from './ScoreboardTally';

/** a stub element tree, enough for the scoreboard's append/toggle/replace usage */
class El {
  className = '';
  textContent = '';
  innerHTML = '';
  colSpan = 0;
  readonly children: El[] = [];
  readonly classes = new Set<string>();
  dataset: Record<string, string> = {};
  private attrs = new Map<string, string>();

  append(...nodes: El[]): void { this.children.push(...nodes); }
  appendChild(node: El): void { this.children.push(node); }
  replaceChildren(): void { this.children.length = 0; }
  setAttribute(name: string, value: string): void { this.attrs.set(name, value); }
  getAttribute(name: string): string | null { return this.attrs.get(name) ?? null; }
  insertAdjacentHTML(position: string, markup: string): void {
    const el = new El();
    el.innerHTML = `${position}:${markup}`;
    this.children.push(el);
  }
  classList = {
    toggle: (name: string, force?: boolean) => {
      const on = force ?? !this.classes.has(name);
      if (on) this.classes.add(name); else this.classes.delete(name);
      return on;
    },
  };
}

const byClass = (root: El, name: string): El[] => {
  const found: El[] = [];
  const walk = (el: El) => {
    if (el.className.split(/\s+/).includes(name)) found.push(el);
    (el.children ?? []).forEach(walk);
  };
  walk(root);
  return found;
};

const one = (root: El, name: string): El => byClass(root, name)[0];

/** the rows are built by hand here: the tally that makes them has its own tests */
const view = (rows: ScoreboardRow[], combat = true): ScoreboardView => ({
  mapName: 'surf_utopia',
  mapType: 'surf',
  combat,
  rows,
  localPingMs: 12,
});

const row = (over: Partial<ScoreboardRow> = {}): ScoreboardRow => ({
  id: 'p1', name: 'Player One', kills: 3, deaths: 1,
  isLocal: false, isBot: false, alive: true, pingMs: 40,
  ...over,
});

describe('Scoreboard', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      createElement: (tag: string) => {
        if (tag === 'template') {
          const holder = { content: { firstElementChild: new El() } };
          return {
            set innerHTML(markup: string) { holder.content.firstElementChild = { markup, className: '' } as unknown as El; },
            get content() { return holder.content; },
          } as unknown as El;
        }
        return new El();
      },
    });
    vi.stubGlobal('location', { href: '' });
  });
  afterEach(() => vi.unstubAllGlobals());

  const make = () => {
    const parent = new El();
    const board = new Scoreboard(parent as unknown as HTMLElement);
    return { board, root: (board as unknown as { root: El }).root };
  };

  it('opens as an aria dialog and swaps aria-hidden with the open state', () => {
    const { board, root } = make();
    expect(root.getAttribute('role')).toBe('dialog');
    expect(root.getAttribute('aria-hidden')).toBe('true');
    board.setOpen(true);
    expect(board.isOpen()).toBe(true);
    expect(root.getAttribute('aria-hidden')).toBe('false');
    board.setOpen(false);
    expect(board.isOpen()).toBe(false);
    expect(root.getAttribute('aria-hidden')).toBe('true');
  });

  it('renders header, counts every player including the local one not yet listed', () => {
    const { board, root } = make();
    board.render(view([row({ name: 'Other' })]));
    expect(one(root, 'hud-sb-title').textContent).toBe('surf_utopia');
    // combat map: type plus free-for-all tag
    expect(one(root, 'hud-sb-mode').textContent).toBe('surf · Free for all');
    const countEl = (board as unknown as { count: El }).count;
    expect(countEl.textContent).toBe('2'); // one listed + you
    board.render(view([row({ name: 'Other' }), row({ id: 'me', name: 'Me', isLocal: true })]));
    expect(countEl.textContent).toBe('2'); // you are listed now
    board.render(view([row({ name: 'Other' })], false));
    expect(one(root, 'hud-sb-mode').textContent).toBe('surf'); // movement map: no ffa suffix
  });

  it('shows the empty state instead of rows when nobody is listed yet', () => {
    const { board, root } = make();
    board.render(view([]));
    const empty = byClass(root, 'hud-sb-empty');
    expect(empty).toHaveLength(1);
    expect(empty[0].textContent).toBe('Nobody else here yet');
    expect(empty[0].colSpan).toBe(5);
  });

  it('ranks rows, sharing places on equal kills, and flags the local/dead/first states', () => {
    const { board, root } = make();
    board.render(view([
      row({ id: 'a', name: 'A', kills: 5, deaths: 0 }),
      row({ id: 'b', name: 'B', kills: 5, deaths: 2 }),
      row({ id: 'c', name: 'C', kills: 1, deaths: 9, alive: false }),
      row({ id: 'd', name: 'D', kills: 0, deaths: 0, isLocal: true }),
    ]));
    const body = one(root, 'hud-sb-table').children[1];
    const trs = body.children;
    expect(trs).toHaveLength(4);
    expect(trs[0].classes.has('is-first')).toBe(true); // leader with kills
    expect(trs[1].classes.has('is-first')).toBe(true); // tied on kills, shared place 1
    expect(trs[2].classes.has('is-dead')).toBe(true);
    expect(trs[3].classes.has('is-local')).toBe(true);
    const places = trs.map((tr) => tr.children[0].textContent);
    expect(places).toEqual(['1', '1', '3', '4']); // shared first, then sequential
    // the you/bot tags ride along the name cell, set through insertAdjacentHTML
    const nameCell = trs[3].children[1];
    expect(nameCell.children.some((t) => t.innerHTML.includes('is-you'))).toBe(true);
  });

  it('labels bots, keeps their ping unmeasured, and buckets human pings', () => {
    const { board, root } = make();
    board.render(view([
      row({ id: 'b1', name: 'Bot', isBot: true, pingMs: null }),
      row({ id: 'h1', name: 'Fast', pingMs: 20 }),
      row({ id: 'h2', name: 'Slow', pingMs: 200 }),
    ]));
    const pings = byClass(root, 'hud-sb-num').filter((el) => el.className === 'hud-sb-num hud-sb-ping');
    expect(pings.map((p) => p.textContent)).toEqual(['BOT', '20', '200']);
    expect(pings.map((p) => p.dataset.level)).toEqual(['none', 'good', 'bad']);
    const nameCell = one(root, 'hud-sb-table').children[1].children[0].children[1];
    expect(nameCell.children.some((t) => t.innerHTML.includes('Bot'))).toBe(true);
  });

  it('writes your ping to the footer, or explains it is not measured', () => {
    const { board, root } = make();
    board.render({ ...view([]), localPingMs: null });
    expect(one(root, 'hud-sb-footer').children[0].textContent).toBe('Your ping: not measured on this connection');
    board.render(view([]));
    expect(one(root, 'hud-sb-footer').children[0].textContent).toBe('Your ping: 12 ms');
  });

  it('skips identical renders, re-renders when the view changes', () => {
    const { board, root } = make();
    const v = view([row()]);
    board.render(v);
    const title = one(root, 'hud-sb-title');
    board.render({ ...v }); // same content: JSON equal
    expect(title.textContent).toBe('surf_utopia');
    board.render({ ...v, mapName: 'surf_other' });
    expect(one(root, 'hud-sb-title').textContent).toBe('surf_other');
  });
});
