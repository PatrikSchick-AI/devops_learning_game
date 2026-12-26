// Malý pomocník na stavbu stránky. Text jde vždy přes textové uzly, HTML ze řetězců nevzniká nikde.
const SVG = 'http://www.w3.org/2000/svg';

function build(node, props, kids) {
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'style') for (const [name, text] of Object.entries(value)) node.style.setProperty(name, text);
    else if (['value', 'disabled', 'open', 'readOnly', 'hidden'].includes(key)) node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...kids.flat(3).filter((kid) => kid !== null && kid !== undefined && kid !== false));
  return node;
}

export const h = (tag, props, ...kids) => build(document.createElement(tag), props, kids);
export const s = (tag, props, ...kids) => build(document.createElementNS(SVG, tag), props, kids);

/** `kód` v textu se zobrazí jako <code>. */
export const rich = (text) => text.split('`').map((part, index) => (index % 2 ? h('code', {}, part) : part));

export const number = (value) => Math.round(value).toLocaleString('cs-CZ');
export const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Vymění obsah a vrátí fokus prvku se stejným data-key, aby šla hra ovládat klávesnicí i po překreslení. */
export function swap(root, ...kids) {
  const active = document.activeElement;
  const key = root.contains(active) ? active.dataset?.key : null;
  const inside = Boolean(active) && active !== root && root.contains(active);
  root.replaceChildren(...kids.flat(3).filter(Boolean));
  if (!inside) return;
  const next = (key && root.querySelector(`[data-key="${CSS.escape(key)}"]`)) || root.querySelector('[data-focus]');
  next?.focus({ preventScroll: true });
}
