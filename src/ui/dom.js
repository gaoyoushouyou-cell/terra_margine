// Tiny element builders, so panels are assembled from data without string-built HTML.
export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  apply(e, props);
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
}

const SVGNS = 'http://www.w3.org/2000/svg';

export function svg(tag, props = {}, ...kids) {
  const e = document.createElementNS(SVGNS, tag);
  apply(e, props);
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
}

function apply(e, props) {
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.setAttribute('class', v);
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
}
