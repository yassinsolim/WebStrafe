/** just enough of an element for the hud classes to build themselves in node */
export class StubElement {
  className = '';
  title = '';
  innerHTML = '';
  parent: StubElement | null = null;
  readonly children: StubElement[] = [];
  readonly dataset: Record<string, string> = {};
  readonly style: Record<string, unknown> = { setProperty: () => {}, removeProperty: () => {} };
  readonly attributes = new Map<string, string>();
  private readonly classes = new Set<string>();
  private text = '';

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

  constructor(readonly tagName: string) {}

  /** <template>: the parsed markup is a single stand-in element */
  get content(): { firstElementChild: StubElement } {
    return { firstElementChild: new StubElement('svg') };
  }

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join(' ');
  }

  set textContent(value: string) {
    this.children.length = 0;
    this.text = value;
  }

  append(...nodes: StubElement[]): void {
    for (const node of nodes) this.appendChild(node);
  }

  appendChild(node: StubElement): StubElement {
    node.remove();
    node.parent = this;
    this.children.push(node);
    return node;
  }

  remove(): void {
    const at = this.parent?.children.indexOf(this) ?? -1;
    if (at >= 0) this.parent!.children.splice(at, 1);
    this.parent = null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  addEventListener(): void {}

  /** every element below this one that matches */
  find(match: (el: StubElement) => boolean): StubElement[] {
    return this.children.flatMap((child) => [...(match(child) ? [child] : []), ...child.find(match)]);
  }
}

export const stubDocument = {
  createElement: (tag: string) => new StubElement(tag),
};
