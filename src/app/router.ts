// 画面の切り替え。URL は使わない。
export type ScreenName = 'home' | 'launch' | 'flight' | 'result' | 'settings' | 'editor' | 'viewCheck' | 'replays' | 'replay' | 'sample' | 'sampleEnd';
export interface Screen {
  readonly name: ScreenName;
  readonly element: HTMLElement;
  /** 描画のたびに呼ばれる。elapsed は前回からの秒数、now はミリ秒 */
  frame?(elapsed: number, now: number): void;
  resize?(): void;
  /** 画面が隠れた、または戻ったとき */
  pause?(): void;
  leave?(): void;
}

export class Router {
  current: Screen | null = null;
  constructor(private readonly root: HTMLElement) {}
  show(screen: Screen): void {
    this.current?.leave?.();
    this.current = screen;
    this.root.replaceChildren(screen.element);
    this.root.dataset.screen = screen.name;
  }
}
