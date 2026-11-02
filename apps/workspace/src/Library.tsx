import { useState, type ReactNode } from 'react';
import type { DocumentSnapshot, FileEntry, MediaAsset, MediaCaptureState } from '../../../packages/contracts/src/index.ts';
import { assetURL, mediaUseCount } from './state.ts';
import { request, messageOf } from './bridge.ts';
import { Empty, Icon, IconButton } from './ui.tsx';

export const captureLabels: Record<MediaCaptureState, string> = {
  link_only: '仅链接', resolving: '准备获取', downloading: '获取中', verifying: '校验中', verified: '已验证文件',
  unverified: '待核验', failed: '获取失败', cancelled: '已取消',
};

interface Directory { directoryRef: string; pathLabel: string; entries: FileEntry[]; parentRef?: string }
type OpenFile = (entry: FileEntry) => void | boolean | Promise<void | boolean>;

const EDITABLE_EXTENSIONS = new Set(['doc', 'docx', 'md', 'markdown', 'txt', 'html', 'htm']);
const PREVIEW_EXTENSIONS = new Set(['pdf', 'pptx']);
const DOCUMENT_TYPES_NOTE = '可在工作区打开的文档：DOC、DOCX、Markdown（.md/.markdown）、TXT、HTML（.html/.htm）；可预览的文档：PDF、PPTX。其他类型（包括 XLS/XLSX）仅显示，不能编辑或预览。';

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function directoryId(ref: string): string {
  return `file-group-${Array.from(ref, character => character.codePointAt(0)!.toString(16)).join('_')}`;
}

export function Library({ doc, documentRef, insert, importMedia, capture, openURL, report, openFile, previewFile, beforeFolderChange }: {
  doc?: DocumentSnapshot;
  documentRef?: string;
  insert: (id: string) => void;
  importMedia: () => void;
  capture: (asset: MediaAsset) => void;
  openURL: (url: string) => void;
  report: (message: string) => void;
  /** Open an editable file in the center workbench. Native import and document state are owned by the caller. */
  openFile?: OpenFile;
  /** Preview a supported PDF or PPTX in the center workbench. */
  previewFile?: OpenFile;
  /** Ask the caller to commit or veto a change to the authorized root folder. */
  beforeFolderChange?: (nextPathLabel: string) => boolean | Promise<boolean>;
}) {
  const [tab, setTab] = useState<'media' | 'files'>('media');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [rootRef, setRootRef] = useState<string>();
  const [directories, setDirectories] = useState<Record<string, Directory>>({});
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(() => new Set());
  const [choosing, setChoosing] = useState(false);
  const [selectedFile, setSelectedFile] = useState<{ ref: string; name: string }>();

  async function listDirectory(ref: string, expand = true): Promise<Directory | undefined> {
    setLoadingDirs(previous => new Set(previous).add(ref));
    try {
      const directory = await request<Directory>('files.list', { directoryRef: ref });
      setDirectories(previous => ({ ...previous, [directory.directoryRef || ref]: directory }));
      if (expand) setExpanded(previous => new Set(previous).add(ref));
      return directory;
    } catch (error) {
      report(messageOf(error));
      return undefined;
    } finally {
      setLoadingDirs(previous => { const next = new Set(previous); next.delete(ref); return next; });
    }
  }

  async function chooseDirectory() {
    setChoosing(true);
    try {
      const result = await request<{ directoryRef?: string; pathLabel?: string }>('files.chooseDirectory', { documentRef });
      if (result?.directoryRef) {
        const ref = result.directoryRef;
        if (rootRef !== undefined && ref !== rootRef) {
          const allowed = await beforeFolderChange?.(result.pathLabel?.trim() ? result.pathLabel : ref);
          if (allowed === false) return;
        }
        if (ref !== rootRef) {
          setRootRef(ref);
          setDirectories({});
          setExpanded(new Set());
          setSelectedFile(undefined);
        }
        await listDirectory(ref);
      }
    } catch (error) {
      report(messageOf(error));
    } finally {
      setChoosing(false);
    }
  }

  async function goUp() {
    const parentRef = rootRef ? directories[rootRef]?.parentRef : undefined;
    if (!parentRef) return;
    setRootRef(parentRef);
    if (!directories[parentRef]) await listDirectory(parentRef);
    else setExpanded(previous => new Set(previous).add(parentRef));
  }

  async function toggleDirectory(entry: FileEntry) {
    if (expanded.has(entry.ref)) {
      setExpanded(previous => { const next = new Set(previous); next.delete(entry.ref); return next; });
      return;
    }
    if (directories[entry.ref]) setExpanded(previous => new Set(previous).add(entry.ref));
    else await listDirectory(entry.ref);
  }

  async function openDocument(entry: FileEntry) {
    if (!openFile) {
      report('工作区文档打开功能尚未连接。');
      return;
    }
    try {
      if (await openFile(entry) === false) return;
      setSelectedFile({ ref: entry.ref, name: entry.name });
    } catch (error) {
      report(messageOf(error));
    }
  }

  async function previewDocument(entry: FileEntry) {
    if (!previewFile) {
      report('工作区文档预览功能尚未连接。');
      return;
    }
    try {
      if (await previewFile(entry) === false) return;
      setSelectedFile({ ref: entry.ref, name: entry.name });
    } catch (error) {
      report(messageOf(error));
    }
  }

  function renderDirectory(ref: string): ReactNode {
    const directory = directories[ref];
    if (!directory) return null;
    return directory.entries.map(entry => {
      if (entry.isDirectory) {
        const isExpanded = expanded.has(entry.ref);
        const isLoading = loadingDirs.has(entry.ref);
        return <li className="file-tree-item directory-item" key={entry.ref}>
          <div className="file-row directory-row">
            <Icon name="folder" />
            <button type="button" className="file-name directory-name" aria-expanded={isExpanded} aria-controls={directoryId(entry.ref)} aria-label={`${isExpanded ? '折叠' : '展开'}文件夹 ${entry.name}`} disabled={isLoading} onClick={() => void toggleDirectory(entry)} title={entry.name}>{entry.name}</button>
            <small>{isLoading ? '加载中…' : '文件夹'}</small>
          </div>
          <ul id={directoryId(entry.ref)} className="file-tree-children" role="group" hidden={!isExpanded} aria-label={`${entry.name}中的内容`}>
            {isLoading ? <li className="file-tree-loading" role="status">正在读取文件夹…</li> : directories[entry.ref]
              ? renderDirectory(entry.ref) ?? <li className="file-tree-empty">这个文件夹是空的</li>
              : null}
          </ul>
        </li>;
      }

      const extension = extensionOf(entry.name);
      const isDocument = entry.supported && EDITABLE_EXTENSIONS.has(extension);
      const isPreviewable = entry.supported && PREVIEW_EXTENSIONS.has(extension);
      const isSelected = selectedFile?.ref === entry.ref;
      const unsupportedLabel = '不支持作为文档打开';
      const isOpenable = isDocument || isPreviewable;
      return <li className={`file-tree-item file-item ${isOpenable ? 'supported' : 'unsupported'}${isSelected ? ' selected' : ''}`} key={entry.ref}>
        <div className="file-row">
          <Icon name="file" />
          {isDocument
            ? <button type="button" className="file-name document-name" title={entry.name} aria-label={`打开文档 ${entry.name}`} aria-current={isSelected ? 'page' : undefined} onClick={() => void openDocument(entry)}>{entry.name}</button>
            : isPreviewable
              ? <button type="button" className="file-name preview-name" title={`预览 ${entry.name}`} aria-label={`预览文件 ${entry.name}`} aria-current={isSelected ? 'page' : undefined} onClick={() => void previewDocument(entry)}>{entry.name}</button>
              : <button type="button" className="file-name unsupported-name" title={`${unsupportedLabel}。${DOCUMENT_TYPES_NOTE}`} aria-label={`${entry.name}，${unsupportedLabel}`} disabled>{entry.name}</button>}
          <small className="file-kind-label">{isDocument ? '文档' : isPreviewable ? '预览' : unsupportedLabel}</small>
          <IconButton label={`在系统中打开 ${entry.name}`} icon="right" onClick={() => request('files.open', { ref: entry.ref }).catch(error => report(messageOf(error)))} />
        </div>
      </li>;
    });
  }

  const media = doc?.media.filter(item => (filter === 'all' || item.kind === filter) && `${item.title} ${item.url ?? ''}`.toLowerCase().includes(query.toLowerCase())) ?? [];
  const rootDirectory = rootRef ? directories[rootRef] : undefined;
  const rootLoading = rootRef ? loadingDirs.has(rootRef) : false;

  return <>
    <div className="left-tabs" role="tablist" aria-label="素材与文件">
      <button type="button" role="tab" aria-selected={tab === 'media'} onClick={() => setTab('media')}><Icon name="image" />媒体库 <span>{doc?.media.length ?? 0}</span></button>
      <button type="button" role="tab" aria-selected={tab === 'files'} onClick={() => setTab('files')}><Icon name="folder" />文件</button>
    </div>
    <div className="library-pane" hidden={tab !== 'media'}>
      <div className="sidebar-pad">
        <div className="search-field"><Icon name="search" /><input aria-label="搜索媒体" placeholder="搜索当前文档的媒体" value={query} onChange={event => setQuery(event.target.value)} /></div>
        <div className="filter-row" role="group" aria-label="媒体类型筛选">{[['all', '全部'], ['image', '图片'], ['video', '视频'], ['audio', '音频'], ['web', '网页']].map(([id, label]) => <button type="button" key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}</div>
      </div>
      <div className="media-list">{media.length ? media.map(item => {
        const used = doc ? mediaUseCount(doc, item.id) : 0;
        const thumb = assetURL(documentRef, item.kind === 'image' ? item.relativePath : item.posterPath);
        return <article className="library-card" key={item.id}>
          <div className="library-card-main">{thumb ? <img className="media-thumb" src={thumb} alt="" /> : <div className="media-thumb placeholder"><Icon name={item.kind} /></div>}<div><h3 title={item.title}>{item.title}</h3><p>{captureLabels[item.state]}{item.kind === 'video' && ` · ${item.duration === undefined ? '时长未知' : Math.round(item.duration) + ' 秒'}`}</p><small>{used ? `已编入 ${used} 处` : '已收藏 · 未编入'}</small></div></div>
          {item.summary && <p className="media-summary">{item.summary}</p>}{item.error && <p className="inline-warning">{item.error}</p>}
          <div className="card-actions"><button type="button" onClick={() => insert(item.id)}>插入本节</button>{item.url && <button type="button" onClick={() => openURL(item.url!)}>来源</button>}{item.url && !item.relativePath && <button type="button" onClick={() => capture(item)}>获取文件</button>}</div>
          {item.verification && <details className="verification"><summary>校验依据</summary><p>{item.verification.decoded ? '全文件解码通过' : '未通过全文件解码'}</p>{item.verification.reasons.map((reason, index) => <p key={index}>{reason}</p>)}<small>{item.verification.checkedAt}</small></details>}
        </article>;
      }) : <Empty icon="image" title={query ? '没有匹配的媒体' : '把资料放在一起'}>从本地导入，或在「发现资料」中收藏。收藏不会自动编入正文。</Empty>}</div>
      <div className="sidebar-footer"><button type="button" className="button full" disabled={!doc} onClick={importMedia}><Icon name="import" />导入本地媒体</button></div>
    </div>
    <div className="files-pane" hidden={tab !== 'files'}>
      <div className="directory-toolbar"><IconButton label="上一级文件夹" icon="up" disabled={!rootDirectory?.parentRef || rootLoading || choosing} onClick={() => void goUp()} /><span title={rootDirectory?.pathLabel}>{rootDirectory?.pathLabel ?? '未授权目录'}</span><IconButton label="选择文件夹" icon="folder" onClick={() => void chooseDirectory()} disabled={choosing} /></div>
      {rootDirectory ? <>
        <div className="file-list" aria-busy={rootLoading}>
          {rootLoading ? <div className="file-tree-loading" role="status">正在读取文件夹…</div> : rootDirectory.entries.length
            ? <ul className="file-tree" aria-label="文件夹层级">{renderDirectory(rootDirectory.directoryRef)}</ul>
            : <Empty icon="folder" title="这个文件夹是空的" />}
        </div>
        {selectedFile && <div className="file-selection-status" role="status">已在工作区打开：{selectedFile.name}</div>}
        <div className="sidebar-footer file-types-footer"><small aria-label="文档编辑与预览支持类型">{DOCUMENT_TYPES_NOTE}</small></div>
      </> : <Empty icon="folder" title="浏览文件夹">单个文档授权不会自动开放父目录。<button type="button" className="button" disabled={choosing} onClick={() => void chooseDirectory()}>选择父文件夹</button></Empty>}
    </div>
  </>;
}
