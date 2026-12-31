import { vi } from 'vitest';

/** just enough DOM for the menu panels: a tree, classes, attributes, events and focus */
export class FakeElement extends EventTarget {
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  readonly dataset: Record<string, string> = {};
  readonly attributes = new Map<string, string>();
  readonly style = { setProperty: () => undefined };
  readonly classes = new Set<string>();
  readonly classList = {
    add: (...names: string[]) => names.forEach((name) => this.classes.add(name)),
    remove: (...names: string[]) => names.forEach((name) => this.classes.delete(name)),
    contains: (name: string) => this.classes.has(name),
    toggle: (name: string, on = !this.classes.has(name)) => {
      if (on) this.classes.add(name);
      else this.classes.delete(name);
      return on;
    },
  };
  hidden = false;
  disabled = false;
  value = '';
  innerHTML = '';
  /** like in a browser, set while the element has a layout box, visible or not */
  offsetParent: unknown = {};
  private text = '';

  constructor(readonly tagName: string) {
    super();
  }

  set className(value: string) {
    this.classes.clear();
    for (const name of value.split(' ').filter(Boolean)) this.classes.add(name);
  }

  get className(): string {
    return [...this.classes].join(' ');
  }

  set textContent(value: string) {
    this.replaceChildren();
    this.text = value;
  }

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join('');
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  append(...nodes: FakeElement[]): void {
    for (const node of nodes) this.appendChild(node);
  }

  prepend(node: FakeElement): void {
    this.appendChild(node);
    this.children.unshift(this.children.pop() as FakeElement);
  }

  appendChild(node: FakeElement): FakeElement {
    node.remove();
    node.parentElement = this;
    this.children.push(node);
    return node;
  }

  replaceChildren(...nodes: FakeElement[]): void {
    for (const child of [...this.children]) child.remove();
    this.append(...nodes);
  }

  remove(): void {
    if (!this.parentElement) return;
    // removing the focused element, or anything around it, drops the focus
    if (this.contains(fakeDocument.activeElement)) fakeDocument.activeElement = null;
    this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
    this.parentElement = null;
  }

  contains(other: FakeElement | null): boolean {
    for (let node = other; node; node = node.parentElement) if (node === this) return true;
    return false;
  }

  focus(): void {
    fakeDocument.activeElement = this;
  }

  click(): void {
    this.dispatchEvent(new Event('click'));
  }

  descendants(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }

  /** `.class` and `tag` selectors only */
  querySelectorAll(selector: string): FakeElement[] {
    return this.descendants().filter((node) => (
      selector.startsWith('.') ? node.classes.has(selector.slice(1)) : node.tagName === selector
    ));
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  /** the button with this label */
  button(label: string): FakeElement {
    const found = this.descendants().find((node) => node.tagName === 'button' && node.textContent === label);
    if (!found) throw new Error(`no button "${label}"`);
    return found;
  }
}

export const fakeDocument = {
  activeElement: null as FakeElement | null,
  createElement: (tag: string) => new FakeElement(tag),
  createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
};

/** undo with vi.unstubAllGlobals() */
export function stubFakeDom(): void {
  fakeDocument.activeElement = null;
  vi.stubGlobal('document', fakeDocument);
}

/** passes a fake where a panel wants a real element */
export function asElement(node: FakeElement): HTMLElement {
  return node as unknown as HTMLElement;
}
