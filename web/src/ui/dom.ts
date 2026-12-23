type Child = Node | string | null | undefined | false;
type Attrs = Record<string, unknown>;

interface Live extends HTMLElement {
  _on?: Record<string, EventListener>;
  /** valor con el que se dibujó por última vez: lo que escriba la persona no se pisa */
  _value?: string;
}

function dispatch(this: Live, e: Event): void {
  this._on?.[e.type]?.call(this, e);
}

/** Crea un elemento. Los textos entran siempre como texto, nunca como HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const live = el as HTMLElement as Live;
  let value: unknown;
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') {
      const type = k.slice(2).toLowerCase();
      (live._on ??= {})[type] = v as EventListener;
      el.addEventListener(type, dispatch);
    } else if (k === 'class') el.className = String(v);
    else if (k === 'value') value = v;
    else if (k === 'checked') (el as HTMLInputElement).checked = true;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c);
  if (value !== undefined) {
    // después de los hijos: un <select> necesita sus opciones antes
    (el as HTMLInputElement).value = String(value);
    live._value = String(value);
  }
  return el;
}

export const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

const sameKind = (a: Node, b: Node): boolean =>
  a.nodeName === b.nodeName &&
  (!(a instanceof Element) ||
    (a.getAttribute('data-k') === (b as Element).getAttribute('data-k') && a.getAttribute('type') === (b as Element).getAttribute('type')));

function update(old: Live, next: Live): void {
  for (const { name } of [...old.attributes]) if (!next.hasAttribute(name)) old.removeAttribute(name);
  for (const { name, value } of [...next.attributes]) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
  for (const type of Object.keys(next._on ?? {})) if (!old._on?.[type]) old.addEventListener(type, dispatch);
  old._on = next._on;
  patch(old, [...next.childNodes]);
  if (old instanceof HTMLInputElement && (old.type === 'checkbox' || old.type === 'radio')) old.checked = (next as unknown as HTMLInputElement).checked;
  else if (next._value !== undefined && (next._value !== old._value || old instanceof HTMLSelectElement)) {
    (old as unknown as HTMLInputElement).value = next._value;
    old._value = next._value;
  }
}

function patch(host: Node, nodes: Node[]): void {
  nodes.forEach((next, i) => {
    const old = host.childNodes[i];
    if (!old) host.appendChild(next);
    else if (!sameKind(old, next)) host.replaceChild(next, old);
    else if (old.nodeType === Node.TEXT_NODE) {
      if (old.nodeValue !== next.nodeValue) old.nodeValue = next.nodeValue;
    } else update(old as Live, next as Live);
  });
  while (host.childNodes.length > nodes.length) host.lastChild!.remove();
}

/**
 * Actualiza el contenido tocando solo lo que cambió. Con la posición en seguimiento o la
 * reproducción en marcha se redibuja seguido, y reemplazar los botones haría perder toques y foco.
 */
export function mount(host: HTMLElement, ...nodes: (Child | Child[])[]): void {
  const list = nodes.flat().filter((n): n is Node | string => n !== null && n !== undefined && n !== false);
  patch(host, list.map((n) => (typeof n === 'string' ? document.createTextNode(n) : n)));
}
