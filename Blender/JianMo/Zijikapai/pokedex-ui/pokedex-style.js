// 没有打包器，CSS 只能自己拼成字符串注入 <style>
export const POKEDEX_CSS = `
#pokedex-root{position:fixed;inset:0;z-index:34;pointer-events:none;
  font:14px/1.5 "Segoe UI","Microsoft YaHei","PingFang SC",sans-serif;color:#f6ecd9}
#pokedex-root *{box-sizing:border-box}
#pokedex-root canvas.pokedex-canvas{position:absolute;left:0;top:0;width:100%;height:100%;
  display:block;pointer-events:none;z-index:0}

/* 左下角图鉴模型的可点击区（只有这一块 pointer-events:auto） */
#pokedex-root .px-hit{position:absolute;left:0;top:0;width:10px;height:10px;pointer-events:none;
  cursor:pointer;border-radius:20px;transition:background .18s ease,box-shadow .18s ease;z-index:2}
#pokedex-root .px-hit.on{pointer-events:auto}
#pokedex-root .px-hit:hover{background:rgba(240,196,102,.10);
  box-shadow:0 0 0 1px rgba(240,196,102,.38) inset}

/* 收藏数量角标 */
#pokedex-root .px-badge{position:absolute;left:0;top:0;display:none;min-width:24px;height:24px;
  padding:0 7px;border-radius:12px;background:linear-gradient(#f0c466,#c98a2b);color:#3a2208;
  font:700 12px/24px "Microsoft YaHei",sans-serif;text-align:center;pointer-events:none;
  box-shadow:0 3px 9px rgba(0,0,0,.5);z-index:3}
#pokedex-root .px-badge.show{display:block}
#pokedex-root .px-badge.pop{animation:pxBadgePop .55s cubic-bezier(.3,1.6,.5,1)}
@keyframes pxBadgePop{0%{transform:scale(1)}30%{transform:scale(1.55)}100%{transform:scale(1)}}

/* 模型加载失败时的纯 DOM 兜底按钮 */
#pokedex-root .px-fallback{position:absolute;left:0;top:0;display:none;width:104px;height:104px;
  border-radius:20px;border:2px solid #d8a548;cursor:pointer;pointer-events:auto;z-index:3;
  background:linear-gradient(160deg,#d24a3d,#a93429);color:#ffeccd;
  font:700 13px/1.5 "Microsoft YaHei",sans-serif;letter-spacing:.12em;
  box-shadow:0 10px 26px rgba(0,0,0,.5),inset 0 0 0 2px rgba(255,255,255,.18);
  transition:transform .18s ease,filter .18s ease}
#pokedex-root .px-fallback.on{display:flex;align-items:center;justify-content:center;flex-direction:column}
#pokedex-root .px-fallback:hover{transform:scale(1.05);filter:brightness(1.12)}
#pokedex-root .px-fallback small{font-size:10px;opacity:.7;letter-spacing:.06em}

/* 打开时的遮罩：接住"点空白关闭"，同时挡住主场景的输入 */
#pokedex-root .px-scrim{position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;
  opacity:0;z-index:1;
  background:radial-gradient(ellipse at 30% 50%,rgba(12,7,3,.24) 0%,rgba(12,7,3,.60) 72%);
  transition:opacity .34s ease}
#pokedex-root .px-scrim.on{pointer-events:auto;opacity:1}

/* 卡牌浏览面板 */
/* 右侧留出 232px：主工程卡牌视图的"收纳卡牌"按钮占最右 ~210px，两者不打架 */
#pokedex-root .px-panel{position:absolute;right:max(4.5vw,232px);top:50%;width:min(336px,30vw);
  transform:translateY(-50%) translateX(26px);opacity:0;pointer-events:none;z-index:4;
  transition:opacity .34s ease,transform .34s ease}
#pokedex-root .px-panel.on{opacity:1;transform:translateY(-50%) translateX(0);pointer-events:auto}
#pokedex-root .px-card{position:relative;border-radius:16px;padding:14px;
  background:linear-gradient(#fffaf0,#f1dfc0);color:#4a2f18;
  border:1px solid rgba(168,118,47,.7);
  box-shadow:0 18px 44px rgba(18,9,3,.58),inset 0 1px 0 rgba(255,255,255,.85)}
#pokedex-root .px-frame{position:relative;width:100%;aspect-ratio:512/716;border-radius:12px;
  overflow:hidden;background:#2a1c12;perspective:900px;
  box-shadow:inset 0 0 0 2px rgba(216,165,72,.55)}
#pokedex-root .px-face{position:absolute;left:0;top:0;width:100%;height:100%;display:block}
#pokedex-root .px-frame.flip-next .px-face{animation:pxFlipNext .34s ease both}
#pokedex-root .px-frame.flip-prev .px-face{animation:pxFlipPrev .34s ease both}
@keyframes pxFlipNext{0%{transform:translateX(24%) rotateY(-16deg);opacity:0}100%{transform:none;opacity:1}}
@keyframes pxFlipPrev{0%{transform:translateX(-24%) rotateY(16deg);opacity:0}100%{transform:none;opacity:1}}
#pokedex-root .px-empty{position:absolute;left:0;top:0;width:100%;height:100%;display:none;
  align-items:center;justify-content:center;flex-direction:column;gap:10px;padding:20px;
  color:rgba(246,236,217,.85);font-size:14px;text-align:center;
  background:linear-gradient(160deg,#3a2415,#1d120a)}
#pokedex-root .px-empty.on{display:flex}
#pokedex-root .px-empty b{font-size:18px;color:#f6ecd9;letter-spacing:.06em}
#pokedex-root .px-empty span{opacity:.72;line-height:1.8}
#pokedex-root .px-meta{display:flex;align-items:baseline;justify-content:space-between;gap:10px;margin-top:12px}
#pokedex-root .px-name{font-size:18px;font-weight:700;color:#a93429;letter-spacing:.04em}
#pokedex-root .px-dex{font:12px Consolas,monospace;color:rgba(74,47,24,.72)}
#pokedex-root .px-count{font:12px Consolas,monospace;color:rgba(74,47,24,.72);text-align:center;margin-top:8px;letter-spacing:.08em}
#pokedex-root .px-bar{display:flex;gap:10px;margin-top:12px}
#pokedex-root .px-bar button{flex:1;padding:9px 0;border-radius:10px;cursor:pointer;font-family:inherit;
  border:1px solid rgba(168,118,47,.65);background:rgba(255,250,240,.92);color:#4a2f18;font-size:13px;
  transition:transform .15s ease,background .15s ease}
#pokedex-root .px-bar button:hover:not(:disabled){transform:translateY(-1px);background:#fff}
#pokedex-root .px-bar button:disabled{opacity:.38;cursor:default}
#pokedex-root .px-close{position:absolute;right:0;top:-46px;padding:8px 18px;border-radius:20px;
  cursor:pointer;font-family:inherit;border:1px solid rgba(216,165,72,.55);background:rgba(42,26,14,.72);
  color:#f6ecd9;font-size:13px;transition:background .15s ease}
#pokedex-root .px-close:hover{background:rgba(62,38,18,.9)}
#pokedex-root .px-tip{margin-top:10px;text-align:center;font-size:11px;letter-spacing:.12em;
  color:rgba(74,47,24,.6)}
#pokedex-root .px-src{margin-top:6px;text-align:center;font-size:10px;letter-spacing:.1em;
  color:rgba(74,47,24,.42)}

/* 窄屏：模型在上、面板在下 */
#pokedex-root.narrow .px-panel{right:auto;left:50%;top:auto;bottom:16px;width:min(400px,92vw);
  transform:translateX(-50%) translateY(26px)}
#pokedex-root.narrow .px-panel.on{transform:translateX(-50%) translateY(0)}
#pokedex-root.narrow .px-close{top:auto;bottom:calc(100% + 10px);right:0}
`;

let injected = false;
export function injectPokedexStyle() {
  if (injected || typeof document === 'undefined') return;
  injected = true;
  const s = document.createElement('style');
  s.id = 'pokedex-style';
  s.textContent = POKEDEX_CSS;
  document.head.appendChild(s);
}
