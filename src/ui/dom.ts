// DOM を組み立てる小さな補助。文字は textContent に入れ、HTML として解釈しない。
type Child = Node | string | null | undefined | false;
interface Props { class?: string; testid?: string; onclick?: () => void; [attr: string]: unknown }

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') node.className = String(v);
    else if (k === 'testid') node.dataset.testid = String(v);
    else if (k === 'onclick') node.addEventListener('click', v as () => void);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  node.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return node;
};
export const button = (text: string, testid: string, onclick: () => void, kind = ''): HTMLButtonElement =>
  el('button', { type: 'button', class: `button ${kind}`.trim(), testid, onclick }, text);
export const meters = (d: number): string => `${d.toFixed(1)} m`;
