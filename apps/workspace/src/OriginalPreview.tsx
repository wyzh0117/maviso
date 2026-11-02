import { useState } from 'react';
import { assetURL } from './state.ts';
import { Icon } from './ui.tsx';

/** Read-only, page-preserving view of a native-rendered PDF or office original. */
export function OriginalPreview({ previewRef, pageCount, pathLabel, onClose }: {
  previewRef: string;
  pageCount: number;
  pathLabel: string;
  onClose: () => void;
}) {
  const [page, setPage] = useState(1);
  const source = assetURL(previewRef, `pages/page-${page}.png`);
  return <section className="original-preview" aria-label="原件版式预览">
    <div className="original-preview-toolbar">
      <div><strong>原件预览</strong><small title={pathLabel}>{pathLabel} · 只读</small></div>
      <div className="original-preview-controls">
        <button className="button" aria-label="上一页" disabled={page <= 1} onClick={() => setPage(current => Math.max(1, current - 1))}>上一页</button>
        <span aria-live="polite">第 {page} / {pageCount} 页</span>
        <button className="button" aria-label="下一页" disabled={page >= pageCount} onClick={() => setPage(current => Math.min(pageCount, current + 1))}>下一页</button>
        <button className="button" onClick={onClose}><Icon name="close"/>关闭预览</button>
      </div>
    </div>
    {source ? <div className="original-preview-page"><img src={source} alt={`${pathLabel} · 第 ${page} 页`} /></div> : <p role="alert">预览页面引用无效。</p>}
    <p className="original-preview-note">这是只读版式预览。Office 原件经本地转换后分页可能变化；原文件未被修改。</p>
  </section>;
}
