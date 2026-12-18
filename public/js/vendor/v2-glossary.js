"use strict";

(() => {
  // Structured 4-part mentor knowledge base (plain meaning, origin, practical value, validity)
  const MENTOR_CARDS = {
    bayes_ev: {
      title: "什么是「贝叶斯收缩 EV」？（给小样本挤水分）",
      plain: "把当前环境的小样本平均收益，按样本厚度往几十年长期平均拉回一点，得出更靠谱的真实期望。",
      origin: "统计学 James-Stein 收缩定理（1961）与高盛 Black-Litterman 模型（1990），是华尔街买方防止过度自信的标配。",
      meaning: "避免看到历史上仅出现过 5–6 次的形态全赢，就误以为稳赚而重仓盲冲；小样本越少，拉回越狠。",
      validity: "在金融这种高噪音领域极其有效，能显著减少样本外翻车；代价是在罕见结构大拐点初期会略显保守。",
    },
    omega_ratio: {
      title: "什么是「Omega 欧米伽比率 Ω(0)」？",
      plain: "把下方分布图的「右侧绿面积（盈利总和）」除以「左侧红面积（亏损总和）」。大于 1 才正期望，大于 3 属于非常舒服的亏小赚大好赔率。",
      origin: "由金融学者 Keating & Shadwick（2002）提出，顶级对冲基金用它取代只看正态波动的夏普比率和容易失真的简单盈亏比。",
      meaning: "简单赔率比在极小亏损时会虚高到几十倍；经收缩后的 Ω 永远稳健有限，且能把你三个不同账户拉到同一把尺子横向对比。",
      validity: "能同时捕捉胜率、幅度与暴涨暴跌肥尾，极适合趋势与周期资产；但它仍基于历史分布，宏观剧变期需搭配基本面看。",
    },
    tail_ratio: {
      title: "什么是「Tail Ratio（尾部分位比 P80/|P20|）」？",
      plain: "拿“前 20% 顺风时赚多少（P80）”除以“最倒霉 20% 会亏多少（|P20|）”。超过 2x 说明涨起来空间远大于跌下去的坑。",
      origin: "量化风控常用非参数不对称尺（AQR / 机构组合归因体系），用来检验收益是否真正“左短右长”。",
      meaning: "平均数容易被一两次超级大牛市拉高，Tail Ratio 用分位数说话，诚实衡量你最关心的顺风回报 vs 逆风回撤。",
      validity: "抗极值干扰极强；但无法涵盖比 20% 更罕见的百年黑天鹅，极端情景需同步看 CVaR10（最差 10% 均值）。",
    },
    neff_conf: {
      title: "什么是「有效独立样本 Neff」与 4 格信号条？",
      plain: "剔除时间窗口重叠后，历史上真正算得上独立发生过的次数。信号格越满越扎实，1 格代表小样本，切忌迷信。",
      origin: "计量经济学 Hansen-Hodrick（1980）与 Newey-West（1987）重叠窗口自相关修正——每周滚动算 1 年收益，相邻两周有 51 周是重复的。",
      meaning: "拆穿“上千周历史回测很稳”的统计假象：1,405 周其实只相当于约 27 个独立年份，提醒你对小象限保持敬畏。",
      validity: "几乎 100% 必要的防坑排雷针，能过滤掉绝大多数伪量化回测的虚假高置信度。",
    },
    dist_curve: {
      title: "怎么看懂「概率密度小山峰」与顶部「○ → ●」？",
      plain: "小山峰越高代表越常发生：0% 左边红面积是亏钱风险，右边绿面积是赚钱空间；顶上空心圈 ○ 是原始小样本均值，实心圆 ● 是挤完水分后的稳健期望。",
      origin: "融合 Vanguard VCMM 概率分布模拟与橡树资本 Howard Marks《周期》“用分布平移代替算命式点预测”的理念。",
      meaning: "鼠标滑到任意红点/白菱形/绿点/面积上，都能立刻看到它的精确数值和白话含义，提前做好心理防线。",
      validity: "极适合建立概率直觉与心态建设；曲线由 P20/P50/P80 平滑拟合而成，用于直观理解分布偏度，非精确期权定价模型。",
    },
    ruler_gauge: {
      title: "底部「策略水位尺」有什么用？",
      plain: "一把实时体温计，标出今天价格踩在过去几十年哪一块“高赔率肥肉区”还是“低赔率过热区”，发光圆点就是今天的实时位置。",
      origin: "AQR（Antti Ilmanen《Expected Returns》与 Sin a Little 原则）：估值与价格水位决定赔率倾斜方向，但只做克制参考。",
      meaning: "V3.2 提醒高位 ≥+12% 新开别冲动满格；V3.3 解释为何深跌仍坚持慢买；SMH 提醒主升段拿住别白交 20% 税。",
      validity: "在极端深跌与极端过热两端辨别力最强，中间区域噪音较大，因此只做辅助护栏与定力锚，绝不拿来做高频择时。",
    },
    babe_ruth: {
      title: "为什么看「71 轮 Babe Ruth 右尾瀑布图」？",
      plain: "把 40 年 71 次融资从最惨到最牛排成一队：左边 29 根细短红柱是小亏止损，右边 10 根金绿大柱吃掉了 84% 的净超额收益。",
      origin: "摩根士丹利 Counterpoint Global 的 Michael Mauboussin 提出《Babe Ruth 效应》：全垒打之王同时也是三振王，赚钱靠赔率不靠高胜率。",
      meaning: "治好“连亏两三轮短线就怀疑策略失效”的心病——左侧小亏本质上是留在场上接住右侧大牛市的“期权保费”。鼠标放每根柱子上能看具体那一年的实战详情。",
      validity: "百年趋势跟踪领域最稳固的收益结构；核心前提是牛市来了绝不能因恐高提前下车砍断右尾。",
    },
    post_vs_pre: {
      title: "为什么左表「不收缩」、右表「做贝叶斯收缩」？",
      plain: "左表按“最终拿了多少天”分组，是事后复盘（下单时不知道能拿几天），必须原汁原味展示短轮亏损真相；右表按“开仓当天价格水位”分组，下单前看得到，用来辅助判断必须挤掉小样本水分。",
      origin: "量化实证研究的「因果/事前可得性原则（Point-in-Time / Anti-Lookahead）」与经验贝叶斯去噪。",
      meaning: "既让你诚实看见短轮试错确实平均亏 −0.72 pp，又防止因为均线下仅 5 次小亏把原始 Ω 吹到 34.9 倍而产生盲目狂热。",
      validity: "严格区分“事后归因”与“事前预测”是专业投研和事后诸葛亮的根本分水岭。",
    },
    analogs_dots: {
      title: "怎么看懂「Top 6 样本点阵」与 40 年基准率？",
      plain: "上排每颗圆点代表一个和今天走势、波动、利率最像的历史年代（圆越大越像，悬停看年份）；下排箭头把这 6 例均值向 40 年纳指长期平均拉回。",
      origin: "结合 Mauboussin 外部基准率（Outside View）与 State Street（Mark Kritzman）历史类比相关性研究。",
      meaning: "哪怕最像的 6 个历史年份全涨了，看清每个点的分布和 38% 的有限权重后，依然知道必须防备中途二次探底、绝不盲目满仓。",
      validity: "极擅长提供宏观语境与二次探底预警；但历史上不存在完全一样的复制品（N=6 样本极小），仅作语境参考，不改主开关。",
    },
    cio_brief: {
      title: "「首席参谋本周总判」是怎么得出来的？",
      plain: "把你三个账户的实时技术水位、前瞻估值、期权风浪预期和去噪后的历史动态期望综合起来，用人话告诉你现在在周期哪一层、最该防什么情绪坑。",
      origin: "模仿机构每周投委会（IC）的“宏观坐标定性 + 预期差 + 行为纠偏”主观备忘录机制。",
      meaning: "数字是冷的，实战决策需要全局叙事。参谋意见帮你看清矛盾点（比如“估值便宜、期权看退潮，但眼下风浪还没落完”），让你心态稳、动作准。",
      validity: "所有参谋判断严格服从经过 40 年验证的主开关纪律——目的是帮你拿得住、忍得住，绝不鼓励靠情绪破坏机械规则。",
    },
    forward_lens: {
      title: "为什么除了历史雷达，还要装「市场前视镜」？",
      plain: "下方三账户卡片看的是“后视镜”（过去 40 年类似形态平均赚多少），前视镜看的是“市场今天真金白银已经定价了什么”（估值贵不贵 + 期权怕不怕）。",
      origin: "桥水（Bridgewater）核心铁律“What is Priced In（市场已经定价了什么）”与 AQR《Expected Returns》动态预期框架。",
      meaning: "同样跌破年线 −6%，在 40 倍泡沫估值和 17 倍低估估值下的未来胜算完全不同；把前后视镜拼在一起，才算完整的机构决策视野。",
      validity: "前视镜极擅长捕捉估值安全垫与恐慌拐点，但短期仍会被情绪和利率裹挟，因此用来增强格局判断、不替代机械风控开关。",
    },
    grinold_kroner: {
      title: "什么是「Grinold-Kroner 供给侧估值锚」与 ERP？",
      plain: "不靠猜走势，而是把股市未来 5 年赚钱拆成 3 块实在积木：① 分红回购现金；② 企业盈利成长；③ 估值从现在向历史合理中枢回归的顺风/逆风，再对照 10 年美债利率看划算程度。",
      origin: "由巴克莱全球投资（BGI）Richard Grinold & Kenneth Kroner（2002）提出，是 AQR、GMO、高盛和摩根士丹利构建中长期资本市场假设的标准底座。",
      meaning: "一眼算清“现在的价格到底是透支未来、还是打折送钱”，并且诚实纳入高美债利率（如 5%）对估值的压制。",
      validity: "对 3–7 年中长期年化收益具备很强的方向性解释力；但在 3–6 个月短线几乎无效（便宜可以更便宜，贵也能继续泡沫）。",
    },
    option_vrp: {
      title: "什么是「期权曲面（VIX/VIX3M）」与「波动剪刀差（VRP）」？",
      plain: "拿“过去 20 天刚摔完的实际波动（后视镜）”对比“期权大资金真金白银定出的未来 1–3 个月波动（前视镜）”，看看市场是在吓破胆抢保险，还是已在押注风浪退潮。",
      origin: "衍生品定价 Breeden-Litzenberger（1978）隐含分布理论，以及对冲基金/做市商跟踪风险中性分布（ℚ）vs 现实世界（ℙ）背离的方差风险溢价（VRP）框架。",
      meaning: "当近期暴跌把实测波动打到 45%，但期权市场不倒挂（VIX < VIX3M）且把未来波动定在 25% 附近时，往往暗示恐慌高潮已过、离策略波动解锁线越来越近。",
      validity: "对未来 1–3 个月波动率走向与恐慌极值非常敏锐；但它无法预测突发黑天鹅新闻，期权平静不代表 100% 不再二次探底。",
    },
    ergodicity_drag: {
      title: "什么是「几何复利增长 g(L)」与「杠杆方差税」？",
      plain: "股票先跌 50% 再涨 50%，算术平均是 0%，但你的真钱其实亏了 25%！波动越猛、杠杆越高，这种隐形复利损耗（½L²σ²）按平方暴涨，能把看涨资产活活拖成亏钱。",
      origin: "信息论与量化先驱 Ed Thorp、物理学家 Ole Peters 遍历性经济学（Ergodicity Economics），以及顶级 CTA 机构 Man AHL 波动率目标管理的核心数学基石。",
      meaning: "用硬核数学解答“既然我看好纳指长期涨，为什么高波期必须 0% 空仓融资”——在 44% 高波下加杠杆是在倒贴高额方差税，绝不是错过机会。",
      validity: "复利数学恒等式级别规律，跨百年市场始终成立；但注意连续公式尚未计入隔夜跳空与强平吸收壁，极端股灾下真实风险比曲线更陡峭。",
    },
    fractional_kelly: {
      title: "什么是「贝叶斯分数凯利（半凯利安全带）」？",
      plain: "全凯利是理论复利最快的满油门档位，但只要对未来收益或波动估错一点点，满油门就会惨遭腰斩甚至强平；华尔街老手只踩一半油门（半凯利），保留约 75–85% 复利，却把回撤直接砍半！",
      origin: "John Kelly（1956）与 Ed Thorp 提出，现代量化机构叠加参数估计误差惩罚（Bayesian Shrinkage Kelly）后成为杠杆风控通用准绳。",
      meaning: "核心用途是当好「高波禁开护身符」：在 Vol ≥ 30%（如 44%）的大风浪里用数学铁证告诉你加杠杆必亏、安心空仓 0%；切勿用它去周周微调或突破 V3.2 的 65%/75%。",
      validity: "40 年两融实证（2026-12-18 预注册回测，WRC p=1.000）已严正证伪“按半凯利动态调仓”：公式假设收益 μ 恒定，会在 25–30% 大跌修复黄金区（后 60 日均涨 +8.88%）误砍仓位至 45%，又在 <15% 慢牛前夜（后 60 日仅涨 +2.59%）推高杠杆至 100%+ 砸穿 200% 担保线（最低 165%、折腾 382 次）。结论：仅守 ≥30% 禁开闸门，<30% 解锁后死守固定 65%/75%！",
    },
    mahalanobis_rbp: {
      title: "什么是「State Street 马氏距离连续核（RBP）」？",
      plain: "过去挑历史相似阶段像“只找 6 个长相最像的熟人问意见”，很容易被碰巧全涨或全跌的 6 个点忽悠；马氏距离连续核把 40 年全部历史都请进陪审团，按去共线后的真实相似度连续给权重，越像权重越高，不再受第 6/7 名跳变干扰！",
      origin: "源自道富环球（State Street Associates）Mark Kritzman 等人的马氏距离与相关性预测框架（Relevance-Based Prediction, 2020–2023），用协方差逆矩阵自动消除“均线偏离与回撤重复计分”的共线偏差。",
      meaning: "治好 Top-6 小样本虚高幻觉（例如把 NDX 原始 100% 胜率冷静纠偏回 75%），同时把火力集中在它真正最擅长的「预测未来 120 日最大回撤与暴跌概率」上。",
      validity: "经本工作台 30 年 NDX + 23 年 SMH 零泄露滚动盲测（2026-12-18）：全 6 组周期 100% 显著碾压现行 Top-6（p=0.001~0.035）；预测未来 120 日最大回撤显著打赢历史均值（NDX p=0.020、SMH p=0.001）；但短中期涨幅点预测仍接近基准率，严禁当精确报点水晶球。",
    },
    mahal_reliability: {
      title: "什么是「马氏先例可靠度与动荡度（Turbulence）」？",
      plain: "动荡度用来衡量“今天这个市场组合在历史上有多罕见”——就像体检仪先告诉你“这次拍片清不清楚、历史病例多不多”。如果动荡度飙到历史 90% 以上，说明今天处于史无前例盲区，历史拟合只能打折参考！",
      origin: "Kritzman & Li（2010, Financial Analysts Journal）经典金融动荡度指标（Financial Turbulence），用多维状态偏离历史常态的标准化马氏距离平方衡量（常态均值 = 1.0）。",
      meaning: "帮你一眼分清“今天历史上同类先例密集（绿灯可靠）”还是“今天属于极端罕见高噪期（红/橙灯盲区，如 90%+ 波动的芯片行情）”，避免在盲区里盲信历史规律。",
      validity: "30 年 NDX 滚动样本外分层检验显示：高可靠 25% 月份的预测误差仅 11.9%，而落入低可靠 25% 盲区月份的误差高达 25.3%–28.6%（相差 2.1–2.4 倍），警报区分度极强。",
    },
    decision_journal: {
      title: "为什么要建「实盘周度决策日志与纪律账本」？",
      plain: "人的记忆会自动美化自己：“我当时早就看出要跌了！”——把每周当时看到的信号、自己的心态和真实执行白纸黑字存下来，等 20/60/120 天后让真实行情自动算账，才能看清自己手动偏离系统到底是赚了还是亏了！",
      origin: "源自桥水基金（Ray Dalio《原则》决策日志）、扑克冠军与决策学者 Annie Duke《对赌》（剥离决策质量与短期运气）及橡树资本投资备忘录复盘体系。",
      meaning: "对成熟策略而言，抓住「自己手痒违背纪律那几次的真实盈亏差」，往往比死抠 0.01 夏普的参数优化值钱 10 倍，是彻底戒掉追涨杀跌的终极解药。",
      validity: "行为金融学公认最有效的个人投资者进化工具；注意至少攒满 6–10 条跨越不同牛熊阶段的真实记录后，统计结论才具足够代表性（前期可先用真实历史示范账本熟悉判读）。",
    },
    brier_calibration: {
      title: "什么是「Brier Score 概率校准打分」？",
      plain: "用来给“预测上涨把握度”打分的误差尺：如果你喊 90% 必涨结果跌了，会被狠狠扣分；如果实事求是估 65% 左右，长期分数就漂亮。分数越接近 0 越神准，0.25 相当于蒙眼抛硬币，超过 0.25 还不如乱猜！",
      origin: "气象学家 Glenn Brier（1950）提出，后由宾夕法尼亚大学教授 Philip Tetlock 在《超预测》（Good Judgment Project）中推广为全球顶级预测者的黄金打分标准：BS = (预测概率 − 真实结果0或1)² 的平均值。",
      meaning: "让你的「个人主观判断」与「马氏连续核」和「40 年历史基准率」同台打擂：长期跑下来如果主观 Brier 分数持续差于模型，就是提醒自己收起直觉、老实跟机械纪律。",
      validity: "统计学严格“适当评分规则（Proper Scoring Rule）”，只有诚实报出真实概率才能拿最低分；单次受运气影响大，需结合长期累计条数综合评估。",
    },
  };

  const escAttr = s => String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

  function makeMentorTipHtml(key, customTitle) {
    const c = MENTOR_CARDS[key];
    if (!c) return "";
    const title = customTitle || c.title;
    return `<button type="button" class="help-tip is-mentor" data-mentor-key="${escAttr(key)}" data-tip-title="${escAttr(title)}" data-tip="${escAttr(c.plain)}" aria-label="${escAttr(title)}">?</button>`;
  }

  function createMentorTipEl(key, customTitle) {
    if (typeof document === "undefined") return null;
    const c = MENTOR_CARDS[key];
    if (!c) return null;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "help-tip is-mentor";
    btn.textContent = "?";
    btn.dataset.mentorKey = key;
    btn.dataset.tipTitle = customTitle || c.title;
    btn.dataset.tip = c.plain;
    btn.setAttribute("aria-label", customTitle || c.title);
    return btn;
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {MENTOR_CARDS, makeMentorTipHtml};
  }
  if (typeof window !== "undefined") {
    window.V2_MENTOR_CARDS = MENTOR_CARDS;
    window.makeMentorTipHtml = makeMentorTipHtml;
    window.createMentorTipEl = createMentorTipEl;
  }
  if (typeof document === "undefined") return;

  const pop = document.createElement("div");
  pop.className = "wg-tooltip-popover";
  pop.id = "wg-tooltip-popover";
  pop.setAttribute("role", "tooltip");
  pop.hidden = true;
  document.body.appendChild(pop);

  let activeEl = null;
  let pinned = false;
  let hideTimer = null;

  function findInteractiveTarget(target) {
    if (!target || typeof target.closest !== "function") return null;
    return target.closest(".help-tip[data-tip], .help-tip[data-mentor-key], .wg-inspectable[data-inspect-title]");
  }

  function buildHeader(title, badge, tone, showClose) {
    const head = document.createElement("div");
    head.className = "wg-tip-head";
    const left = document.createElement("div");
    left.className = "wg-tip-head-left";
    if (badge) {
      const b = document.createElement("span");
      b.className = `wg-tip-badge tone-${tone || "accent"}`;
      b.textContent = badge;
      left.appendChild(b);
    }
    if (title) {
      const strong = document.createElement("strong");
      strong.className = "wg-tip-title";
      strong.textContent = title;
      left.appendChild(strong);
    }
    head.appendChild(left);
    if (showClose) {
      const x = document.createElement("button");
      x.type = "button";
      x.className = "wg-tip-close";
      x.textContent = "×";
      x.setAttribute("aria-label", "关闭卡片");
      x.addEventListener("click", e => {
        e.stopPropagation();
        hide(true);
      });
      head.appendChild(x);
    }
    return head;
  }

  function renderContent(el) {
    pop.replaceChildren();
    pop.classList.remove("is-mentor-card", "is-inspect-card", "tone-ok", "tone-warn", "tone-danger", "tone-accent", "tone-neutral");

    // Mode 1: 4-part structured Mentor Card (? button with mentorKey)
    const mKey = el.dataset?.mentorKey;
    if (mKey && MENTOR_CARDS[mKey]) {
      const card = MENTOR_CARDS[mKey];
      pop.classList.add("is-mentor-card");
      pop.appendChild(buildHeader(el.dataset.tipTitle || card.title, "投研小课堂", "accent", pinned));

      const sections = [
        {tag: "白话含义", tone: "accent", text: card.plain},
        {tag: "理论来源", tone: "neutral", text: card.origin},
        {tag: "对你意义", tone: "ok", text: card.meaning},
        {tag: "有效性边界", tone: "warn", text: card.validity},
      ];
      const list = document.createElement("div");
      list.className = "wg-mentor-list";
      for (const s of sections) {
        const row = document.createElement("div");
        row.className = "wg-mentor-row";
        const tag = document.createElement("span");
        tag.className = `wg-mentor-tag tone-${s.tone}`;
        tag.textContent = s.tag;
        const p = document.createElement("p");
        p.textContent = s.text;
        row.append(tag, p);
        list.appendChild(row);
      }
      pop.appendChild(list);
      const hint = document.createElement("div");
      hint.className = "wg-tip-foot-hint";
      hint.textContent = pinned ? "已固定卡片 · 点空白处或按 Esc 关闭" : "点击 ? 可固定本卡片细读";
      pop.appendChild(hint);
      return;
    }

    // Mode 2: 0-delay Interactive SVG / Element Inspector
    if (el.classList?.contains("wg-inspectable") && el.dataset?.inspectTitle) {
      const tone = el.dataset.inspectTone || "accent";
      pop.classList.add("is-inspect-card", `tone-${tone}`);
      pop.appendChild(buildHeader(el.dataset.inspectTitle, el.dataset.inspectBadge || "图元解读", tone, pinned));

      if (el.dataset.inspectValue) {
        const valRow = document.createElement("div");
        valRow.className = `wg-inspect-val tone-${tone}`;
        valRow.textContent = el.dataset.inspectValue;
        pop.appendChild(valRow);
      }
      if (el.dataset.inspectBody) {
        const body = document.createElement("p");
        body.className = "wg-inspect-body";
        body.textContent = el.dataset.inspectBody;
        pop.appendChild(body);
      }
      if (el.dataset.inspectNote) {
        const note = document.createElement("div");
        note.className = "wg-inspect-note";
        note.textContent = el.dataset.inspectNote;
        pop.appendChild(note);
      }
      const hint = document.createElement("div");
      hint.className = "wg-tip-foot-hint";
      hint.textContent = pinned ? "已锁定该点位 · 点空白处或按 Esc 关闭" : "点击该点位可锁定卡片";
      pop.appendChild(hint);
      return;
    }

    // Mode 3: Legacy simple help-tip (100% backward compatible)
    const title = el.dataset?.tipTitle || "";
    const text = el.dataset?.tip || "";
    if (title) {
      const strong = document.createElement("strong");
      strong.className = "wg-tip-title";
      strong.textContent = title;
      pop.appendChild(strong);
    }
    const body = document.createElement("span");
    body.className = "wg-tip-body";
    body.textContent = text;
    pop.appendChild(body);
  }

  function position(el) {
    const rect = el.getBoundingClientRect();
    const margin = 12;
    const gap = 10;
    pop.hidden = false;
    const popRect = pop.getBoundingClientRect();

    let left = rect.left + rect.width / 2 - popRect.width / 2;
    left = Math.max(margin, Math.min(window.innerWidth - popRect.width - margin, left));

    let top = rect.top - popRect.height - gap;
    if (top < margin) {
      top = rect.bottom + gap;
    }
    if (top + popRect.height > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - popRect.height - margin);
    }

    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function clearActiveVisual() {
    if (!activeEl) return;
    if (activeEl.classList?.contains("help-tip")) {
      activeEl.setAttribute("aria-expanded", "false");
    }
    activeEl.classList?.remove("is-inspecting");
  }

  function show(el, pin = false) {
    clearTimeout(hideTimer);
    if (activeEl && activeEl !== el) {
      clearActiveVisual();
    }
    activeEl = el;
    pinned = pin;
    if (el.classList?.contains("help-tip")) {
      el.setAttribute("aria-expanded", "true");
    }
    if (el.classList?.contains("wg-inspectable")) {
      el.classList.add("is-inspecting");
    }
    renderContent(el);
    position(el);
  }

  function hide(immediate = false) {
    clearTimeout(hideTimer);
    const close = () => {
      clearActiveVisual();
      activeEl = null;
      pinned = false;
      pop.hidden = true;
    };
    if (immediate) close();
    else hideTimer = setTimeout(close, 110);
  }

  document.addEventListener("mouseover", evt => {
    const el = findInteractiveTarget(evt.target);
    if (el) {
      if (!pinned || activeEl === el) show(el, pinned);
    } else if (activeEl && !pinned && !evt.target.closest?.("#wg-tooltip-popover")) {
      hide(false);
    }
  });

  pop.addEventListener("mouseenter", () => clearTimeout(hideTimer));
  pop.addEventListener("mouseleave", () => {
    if (!pinned) hide(false);
  });

  document.addEventListener("click", evt => {
    const el = findInteractiveTarget(evt.target);
    if (el) {
      evt.preventDefault();
      evt.stopPropagation();
      if (activeEl === el && pinned) hide(true);
      else show(el, true);
      return;
    }
    if (activeEl && !evt.target.closest?.("#wg-tooltip-popover")) {
      hide(true);
    }
  });

  document.addEventListener("focusin", evt => {
    const el = findInteractiveTarget(evt.target);
    if (el && !pinned) show(el, false);
  });

  document.addEventListener("focusout", evt => {
    if (findInteractiveTarget(evt.target) && !pinned) {
      hide(false);
    }
  });

  document.addEventListener("keydown", evt => {
    if (evt.key === "Escape" && activeEl) hide(true);
  });

  window.addEventListener("scroll", () => {
    if (activeEl && !pop.hidden) position(activeEl);
  }, {passive: true});

  window.addEventListener("resize", () => {
    if (activeEl && !pop.hidden) position(activeEl);
  }, {passive: true});
})();
