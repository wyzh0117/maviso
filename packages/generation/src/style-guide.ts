import type {GenerationRequest,GenerationPlan} from '../../contracts/src/index.ts';
import type {Design,Inspection,Layout} from './renderers.ts';
import type {PageContent} from './content.ts';
import {escape} from './content.ts';
export function styleGuide(request:GenerationRequest,plan:GenerationPlan,pages:PageContent[],d:Design,inspection:Inspection,layouts:Layout[],hash:string,previews:string[],renderer:string):string{return `# ${escape(plan.title)} · 风格说明

## 对应成品与版本
- 成品：document.pptx
- PPTX SHA-256：\`${hash}\`
- 实际页数：${inspection.slides}
- 输入整理稿版本：${request.snapshot.version}
- 生成时间：${new Date().toISOString()}
- 文件经外部编辑后必须重新核对哈希；本说明只对应上述成品。

## 页面规格
- 宽 × 高：${d.width} × ${d.height} 英寸；比例 ${request.brief.aspectRatio}。
- OOXML 实际尺寸：${inspection.widthEMU} × ${inspection.heightEMU} EMU；914400 EMU = 1 英寸。

## 视觉意图与参考图
- 用户自由视觉要求：${escape(request.brief.visualDescription||'未填写')}
- 模型／用户确认的视觉意图：${escape(plan.visualDesign?.rationale||'未提供额外视觉意图；使用明确填写的要求和默认排版参数。')}
- 已选参考图：${request.brief.referenceImageIds.join(', ')||'无'}。AI 规划会发送经完整解码和源 SHA-256 核验的实际图像数据；手动计划跳过模型，不宣称新增视觉理解。
- 背景／正文／强调色来自通过校验的 visualDesign；用户显式强调色优先。以下列出最终生效并经 PPTX 检查的参数，不承诺逐像素匹配。

## 配色
- 背景 #${d.background}；正文 #${d.text}；强调 #${d.accent}；次要文字 #${d.muted}；表格边线 #${d.rule}。
- 强调色仅用于标题短线、表头与链接，不编码额外事实。未生成数据图表，因此没有额外图表色。
- ZIP 检查到的实际颜色：${inspection.colors.map(c=>'#'+c).join('、')}。
- 应用 Light / Dark 不改变这些成品参数。

## 字体
- 中文／西文：${d.font}。替代字体须先确认已安装并覆盖中文，替换后重新渲染核对。
- 标题 ${d.titleSize} pt / bold；正文 ${d.bodySize} pt / regular；块内标题 ${d.bodySize+2} pt / bold；表格 ${d.tableSize} pt；图注 ${d.captionSize} pt；来源 ${d.footerSize} pt。
- 文本行距 1.35 倍，正文框内边距 0；表格单元格内边距 0.07 英寸。
- ZIP 实际字体：${inspection.fontFaces.join('、')}；东亚文字运行实际字体：${inspection.eastAsianFontFaces.join('、')}。文本运行实际字号：${inspection.fontSizes.join('、')} pt。
- 字体未嵌入；接收电脑需要安装相同字体，缺字／替换仍需实际 PowerPoint 验证。

## 网格与间距
- 左右页边距 ${d.margin} 英寸；单栏，内容宽 ${Number((d.width-2*d.margin).toFixed(6))} 英寸。
- 标题顶边 0.45 英寸；标题后间距 0.34 英寸；内容块间距 ${d.itemGapAfter.toFixed(2)} 英寸；来源顶边 6.82 英寸。
- 图像容纳区域最大高 2.5 英寸，等比缩放并水平居中，不裁切；正文不得覆盖来源区域。

## 版式家族
${[...new Set(plan.pages.map(p=>p.layout))].map(layout=>'- `'+layout+'`：实际采用单栏标题＋按源顺序排列的可编辑内容；根据文本／表格／图像高度留白。').join('\n')}
- 这些是内部版面语义，不是命名风格预设。未使用的版式不作实际交付承诺。
- 每个来源块保留全部文本与数值。过量内容直接报错，不缩小到不可读字号、不截断、不自动增加页数。

## 图像语言
- 使用用户采用的原始图片／真实封面，不生成事实图，不重复制造素材。
- 保留原图色调和比例；无滤镜、无圆角、无阴影、无裁切。图注列出原媒体标题与实际可用状态。
- 在线／未核验视频只有真实封面（若有）、标题和链接；只有本地文件哈希匹配且有工具核验报告时才嵌入视频。
- DOCX/PDF 中音视频仅为封面／说明／链接，普通 PDF 不承诺可播放视频。

## 图表与表格
- 原表格重建为可编辑表格；表头采用 #${d.accent} 底色、#${d.headerText} 字、粗体，正文 #${d.background} 底、#${d.text} 字。
- 线宽 0.5 pt，边线 #${d.rule}；列宽按逻辑列数等分；保留合并单元格。
- 数字、单位、精度和小数尾零不重写；来源见每页页脚。未生成图表，不把表格数值重新推断成图表。
- 单元格中图片会在表格后单独保留；嵌套表格须用户拆分，生成时明确拒绝，不静默丢失。

## 文本语言
- 页标题和额外解释采用用户确认的页面规划；必留原文不改写，不改变术语、标点、数字或表格标签。
- 信息量由实际框高／行高保守估算约束，再核对文件对象边界和实际渲染页数。
- 粗体只用于页标题、块内标题与表头。没有自动更换字体、改大小或临时强调规则。

## 逐页映射
| 页码 / 稳定页面 ID | 版式 | 原文块 | 素材 | 来源 | 内容框数量 |
| --- | --- | --- | --- | --- | --- |
${plan.pages.map((page,i)=>`| ${i+1} / ${page.id} | ${page.layout} | ${page.blockIds.join(', ')||'—'} | ${[...new Set(pages[i].elements.flatMap(e=>e.kind==='media'?[e.mediaId]:[]))].join(', ')||'—'} | ${pages[i].sources.map(s=>s.id).join(', ')||'—'} | ${layouts[i].items.length} |`).join('\n')}
- 每页完整稳定 ID 与来源同时写入演讲者备注；块 ID 不是内容保留的证明，ZIP 校验还核对真实文字和表格单元格。

## 代表页
${previews.slice(0,3).map((preview,i)=>'- 第 '+(i+1)+' 页：['+plan.pages[i].title+']('+preview+')，实际 PPTX → PDF → PNG 渲染。').join('\n')}

## 续页规则
1. 核对当前 PPTX 哈希和输入版本；改过成品后先更新本说明。
2. 沿用同样页面尺寸、字体、字号、颜色、页边距、单栏网格和来源区。
3. 根据内容选择已使用的语义版式，不创建命名主题，不以工作台 Light/Dark 改成品。
4. 新增事实必须对应真实来源；表格数值和被选原文不能改写；素材必须真实存在且状态明确。
5. 内容放不下时拆分为新页并取得页数变更确认，不压缩字号或隐藏必留内容。
6. 续页后重新渲染、核对边界／字体／表格，并重写文件哈希与逐页映射。

## 可复制续页提示
> 请以 document.pptx（SHA-256：${hash}）及本风格说明为唯一成品样式依据。先观察代表页 PNG，再增加我提供的内容。沿用 ${request.brief.aspectRatio}、${d.width} × ${d.height} 英寸、${d.font}、标题 ${d.titleSize} pt、正文 ${d.bodySize} pt、背景 #${d.background}、正文 #${d.text}、强调 #${d.accent}、左右边距 ${d.margin} 英寸及来源页脚。新内容只引用我提供的真实来源与媒体，精确保留要求保留的文字、数值、表格和来源链接。若内容不合适，先提出分页修订，不截断、不编造。导出可编辑 PPTX，并以实际成品检查结果更新风格说明和 SHA-256。

## 实际验证范围
- PPTX ZIP：${inspection.editableTextRuns} 个可编辑文本运行，${inspection.editableTables} 张可编辑表格，${inspection.images} 个图片／媒体预览对象，${inspection.videoRelationships} 个视频关系。
- 文档渲染器：${renderer.replace(/[\r\n]+/g,' ')}。
- 本次提供实际 PDF 和 PNG 页面，并检查页数与文件边界；这属于 LibreOffice 兼容性验证，不等于真实 Microsoft PowerPoint 打开／播放验收。
- 用户自由视觉描述：${escape(request.brief.visualDescription||'未填写')}。实际参数以上述 ZIP 核对结果为准，描述中超出固定排版器能力的部分不能据此宣称实现。
`;}
