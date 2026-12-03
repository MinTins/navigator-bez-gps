/** Дрібні помічники для роботи з DOM. */

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

/** Створює елемент з атрибутами й дочірніми вузлами/текстом. */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of children.flat()) el.append(c);
  return el;
}

/** Повідомлення в блоці `.msg` (kind: '', 'ok', 'err'). Текст завжди вставляється як текст, не як HTML. */
export function setMessage(el, kind, text) {
  el.className = 'msg' + (kind ? ' ' + kind : '');
  el.textContent = text;
}
