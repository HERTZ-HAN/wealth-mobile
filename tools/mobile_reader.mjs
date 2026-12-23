// Keep generated reports and the shipping mobile pages on the same navigation layer.
const files = {
  "SMH半导体信号灯深度回测研报.html": "smh-lighthouse.html",
  "V3.2五大前沿量化课题实证研报.html": "v32-frontier.html",
  "V3.2深层因果架构与全局定位研报.html": "v32-causal-architecture.html",
  "V3.2超额收益规律与后市展望.html": "v32-excess-outlook.html",
  "投行股市预测准确率回测与QQQ半导体2027展望.html": "ib-2027-accuracy.html",
  "QQQM现货正股买点量化与机器学习建模研报.html": "qqqm-model.html",
};

function linkSources(html) {
  const sources = new Map();
  for (const row of html.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) {
    const local = row[0].match(/href="((?:\.\/)?pdfs\/[^"]+)"/);
    const web = row[0].match(/class="pill pill-web" href="(https:\/\/[^"]+)"/);
    if (local && web) sources.set(local[1], web[1]);
  }
  return html.replace(/<a class="pill pill-local"[^>]*>[^<]*<\/a>\s*/g, "")
    .replace(/href="((?:\.\/)?pdfs\/[^"]+)" target="_blank"/g, (_, pdf) => {
      if (!sources.has(pdf)) throw new Error("Missing source in the institution directory");
      return `href="${sources.get(pdf)}" target="_blank" rel="noopener noreferrer"`;
    })
    .replace(/<p class="meta-note">本地资料库状态[^\n]*<\/p>/, '<p class="meta-note">文末<a href="#directory">机构索引</a>可按类别和关键词筛选，原文在发布机构网站打开。</p>')
    .replace("观点全览与本地PDF原文库", "观点全览与机构原文")
    .replace(/点击绿色标签可直接打开已下载至本地 [^\n]*?文件。/, "点击原文链接可访问机构网站。")
    .replace("报告原文与本地PDF", "机构原文")
    .replace("17家机构与PDF库", "17 家机构与原文")
    .replace("已下载本地PDF (13)", "PDF 来源 (13)")
    .replaceAll("在线原链", "查看原文");
}

export function addChartResize(html) {
  if (html.includes("wm-resize-chart")) return html;
  return html.replace("    window.addEventListener('hashchange', route);",
    "$&\n    window.addEventListener('wm-resize-chart', () => VIEWS[currentView()]());")
    .replace("  let lastW = document.body.clientWidth, t;",
      "  window.addEventListener('wm-resize-chart', drawAll);\n$&");
}

export function injectMobileBackBar(html, backHref, titleLabel) {
  const prefix = backHref.replace(/index\.html.*$/, "");
  const calc = prefix === "../";
  const kind = calc ? "calculator" : html.includes('class="sitenav"') ? "review" : "report";
  let out = html.replace(/<style id="wm-(?:subpage-bar-style|report-mobile-v3)">[\s\S]*?<\/style>\s*/g, "")
    .replace(/<script id="wm-report-mobile-v3-js">[\s\S]*?<\/script>\s*/g, "")
    .replace(/<div class="wm-back-bar">.*?<\/div>/g, "")
    .replace(/<meta\s+name="viewport"[^>]*>/i, '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">')
    .replace('href="../投行股市预测准确率回测与QQQ半导体2027展望.html"', 'href="../reports/ib-2027-accuracy.html"')
    .replaceAll("家庭真实组合对比", "模拟组合对比")
    .replaceAll("返回财富研究", "返回 Easy赚")
    .replaceAll("「财富研究工作台」", "「Easy赚」")
    .replace("当下港股 20% 实盘分叉生死线", "港股账户互抵情景测算")
    .replace(/请立刻打开\s*<a [^>]+>[^<]*半导体信号灯[^<]*<\/a>[^<]*自动判定分支！/, '可在<a href="../../index.html#tab-more-semi">半导体信号灯</a>调整测算参数。');
  for (const [legacy, slug] of Object.entries(files)) {
    out = out.replaceAll(`href="${legacy}"`, `href="${slug}"`);
  }
  if (out.includes('id="directory"')) out = linkSources(out);
  if (calc && out.includes("</head><body>")) {
    out = out.replace(/<\/head><body>\s*(<title>[\s\S]*?)(?=<div class="wrap">)/, "$1</head>\n<body>\n");
  }
  out = addChartResize(out);
  const bar = `<div class="wm-back-bar"><a class="wm-back-btn" href="${backHref}" aria-label="返回研究"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>研究</a><span class="wm-back-title">${titleLabel}</span><button class="wm-contents" type="button" aria-haspopup="dialog">目录</button></div>`;
  const assets = `<link rel="icon" type="image/png" href="${prefix}icons/icon-192.png?v=20261223-v4.3.2">
<link rel="stylesheet" href="${prefix}css/reader.css?v=20261223-v4.3.2">
<script src="${prefix}js/reader.js?v=20261223-v4.3.2"></script>`;
  return out.replace(/<\/head>/i, `${assets}\n</head>`)
    .replace(/<body([^>]*)>/i, `<body$1 data-reader="${kind}">\n${bar}`);
}
