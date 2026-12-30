"use strict";

(() => {
  // Share the same three paragraphs with the chart dictionary and command palette.
  const EXECUTION_CARDS = {
    implied_spot: {
      title: "隐含现货价",
      plain: "用纳指期货从美股收盘到报价时刻的涨跌幅，结合 QQQ 前收，估算当时的 QQQ 价位。",
      origin: "假设 QQQ 收在 100，期货从同一时刻涨了 1%。",
      meaning: "按相同比例换算，QQQ 的隐含价就是 101。",
      validity: "先看报价时间。NQ 延迟时以实时 QQQ 为准，两边隐含状态不一致时暂停新开。仅有期货报价时等待 QQQ。",
    },
    futures_basis_roll: {
      title: "期货基差与换月",
      plain: "期货与现货的价差叫基差。旧合约到期前，交易会逐渐转到新的月份。",
      origin: "同一种商品，今天提货和三个月后提货的价格可能不同。",
      meaning: "换了交货日期，价签的变化未必是行情涨跌。",
      validity: "只比较同一到期月的报价。优先用美股收盘前最后一分钟，缺失时最多回看收盘前五分钟，不能用盘后价替代。",
    },
    implied_vs_weekly: {
      title: "隐含关灯与正式周检",
      plain: "隐含关灯表示按报价时刻的价格推演，下一次收盘可能不满足条件。正式周检仍按已确认的收盘计算。",
      origin: "天气预报说可能下雨，",
      meaning: "雨量表记的是实际落下的雨。",
      validity: "新开前若隐含关灯、涨至仅持有区，或周检波动率 ≥27% 且开盘涨跌幅 ≤ −1%，跳过本周，等下周五重检，不次日补买。已有融资仍按正式周检持有或结清。",
    },
    dual_anchor_premium: {
      title: "相对溢价扣减",
      plain: "盘中优先用场内成交价除以交易所实时参考净值 IOPV，再减一。缺少有效 IOPV 时使用盘中估算。",
      origin: "假设过去 60 日溢价中位数为 14%，",
      meaning: "溢价达到 18% 时，超出 17% 的部分为 1 个百分点，开仓上限扣减 3 个百分点。",
      validity: "高于中位数 3 个百分点的部分扣三倍。扣完为零时暂停新开，已有持仓仍按周检处理。",
    },
    stress_cap_limit: {
      title: "压力情景融资上限",
      plain: "先假设价格和溢价都下跌，再倒推要达到指定维持担保比例，最多能借到自有净权益的多少。",
      origin: "下坡前先估算路面变滑时的刹车距离，",
      meaning: "再看现在的速度是否留够余量。",
      validity: "对照策略档位与压力情景下的维保上限。这里假设没有其他负债，底仓不变。实际维保要看券商账户和成交情况。",
    },
  };
  const SHORT_CARDS = {
    ...EXECUTION_CARDS,
    adaptive_candles: {
      title: "自适应真 K 线",
      plain: "按图中交易日数切换蜡烛图。≤260 日看日 K，261–1350 日看自然周 K，>1350 日看自然月 K。",
      origin: "每根取期初开盘、期末收盘和期间真实最高价、最低价。",
      meaning: "即使周五收回了跌幅，周中的最低价仍留在下影线里。",
      validity: "代理期缺少真实开高低收（OHLC）时只画折线，严禁用收盘价伪造 OHLC。",
    },
    lei_candle_paint: {
      title: "LEI 趋势漆色",
      plain: "顺风看绿色，破位看深色空心轮廓，震荡看灰色。颜色描述趋势，单根涨跌要看开盘和收盘。",
      origin: "打开成交量，把量柱和同一段 K 线放在一起看。",
      meaning: "连续顺风和绿灰交替能帮你分辨趋势纯净度，再看放量发生在哪一段。",
      validity: "漆色和成交量只辅助读图，不改变周检信号。",
    },
    repair_vol_split: {
      title: "H2 修复档高波灰区（25–30%）",
      plain: "信号日波动率达到 25% 但低于 30% 时，历史 14 轮修复开仓有 6 轮跑赢底仓。",
      origin: "Round 2 复核中，单轮对数差均值为 +2.18%，中位数为 −1.66%。",
      meaning: "少数大赢拉高了均值，排在中间的一轮仍落后于底仓。",
      validity: "12 种降档方案中最优方案的 WRC p=0.61。仅作预期参照，不自动降档，不改变 75%/55% 规则。",
    },
    household_sync_dd: {
      title: "H5 家庭三账户联合抗压",
      plain: "三账户都有科技股敞口。A/B1 日收益相关性为 0.968，26 年样本中有 90.27% 的交易日三账户同时水下。",
      origin: "水下指净值低于各自前高。",
      meaning: "即使三个账户当天都反弹，也可能都还没回本。",
      validity: "Round 2 的机械再平衡 6 组均跑输独立滚存（FAIL）。历史对照不支持据此自动调仓。",
    },
  };
  const V2_GLOSSARY = Object.fromEntries(Object.entries(SHORT_CARDS).map(([key, c]) =>
    [key, [c.title, [c.plain, c.origin + c.meaning, c.validity].join("\n")]]));

  // Structured 4-part mentor knowledge base (plain meaning, origin, practical value, validity)
  const MENTOR_CARDS = {
    ...SHORT_CARDS,
    bayes_ev: {
      title: "为什么把历史平均「往回拉一点」（收缩）？",
      plain: "和今天类似的行情在历史上次数很少时，碰巧多涨一两次或少跌一次，平均值就会显得特别好看或特别难看。“收缩”就是把小样本结果往 40 年长期平均拉回一点，挤掉偶然水分。",
      origin: "按样本多少自动分配权重：样本越少，越相信 40 年长期平均；样本越多，越相信这一类行情自己的表现。期望、赔率和胜率都会一起往回拉。",
      meaning: "避免看到历史上只出现过几次且碰巧全赢的形态，就头脑发热盲目重仓；给你一个更稳、更保守的心理预期。",
      validity: "这只是防头脑发热的保守估计，不保证这一次一定赚这么多；图里的 P20 / P50 / P80 和最差 10% 均值仍按真实历史数字展示，没有拉偏。",
    },
    time_weighted_odds: {
      title: "「新开单轮」和「持仓运行 1 年」有什么区别？",
      plain: "左边「新开单轮」＝ 算“今天借钱进场，做到还钱离场”这一笔买卖的账；右边「持仓运行 1 年」＝ 算“老实照着规则开开关关干满一整年”的账。",
      origin: "单轮拿策略和纯现货的涨跌倍数折算复利超额，能把多笔直接相加（学名基于更新报酬方法）；1 年视角每周往后看满 12 个月（252 个交易日），看一年后比纯现货多赚多少。",
      meaning: "空仓准备开融资，直接看默认的「新开单轮」最贴近今天这一笔；想看整套系统干满一年值不值得跟，再切右边。「全期日历年化」算进了空仓日子，「持仓期年化」只算借钱那些天。",
      validity: "1 年窗口赚的钱里可能混进了后面重新开仓赚的钱，不能全算在今天这一笔头上；全程没借钱算平局不算赢。这里比的是“跑赢纯现货多少”，不能和另外两个账户的绝对涨幅直接比。",
    },
    omega_ratio: {
      title: "「赔率 Ω」怎么看？",
      plain: "把历史上“比纯现货多赚的部分”全加起来，除以“比纯现货跑输的部分”总和。数字越大，说明赚的时候远比亏的时候多。",
      origin: "以“打平纯现货”作为 0 界线：比如 Ω = 3.0，意思是历史累计多赚的是累计跑输的 3 倍。单轮和持仓 1 年都用各自对应的复利超额来算。",
      meaning: "它把“容不容易赢（胜率）”和“赢一次赚多少、输一次亏多少”合二为一，比单看胜率靠谱得多。",
      validity: "如果历史上跑输的次数很少（比如不到 10 次），分母很小，多来一次亏损就会让 Ω 掉一大截，别把它当成固定不变的护身符。",
    },
    tail_ratio: {
      title: "P20、P50、P80 和「最差 10% 均值」怎么看？",
      plain: "把历史结果从最差排到最好：P50 是正中间最常见的水平；P20 是排在倒数 20% 的较差结果（注意：比它更差的还有整整 20%！）；P80 是顺风前 20% 的好结果。",
      origin: "为了不让你被 P20 麻痹，旁边特意补了「最差 10% 均值」（即历史最倒霉那十分之一的平均水平，学名 CVaR10），让你一眼看清真正倒霉时会多难受。",
      meaning: "出手前先盯住最差 10% 均值和本金回撤提示，问自己能不能扛得住，能扛住再参与。",
      validity: "千万记住：两融这里算的是“比纯现货多赚或少赚”，不是本金盈亏！就算打平纯现货，遇到大熊市本金照样可能大跌（V3.2 历史最大本金回撤 −83.65%）。",
    },
    neff_conf: {
      title: "这些历史样本够不够用？",
      plain: "每周往后看 1 年，相邻两周有 51 周是重复的，所以“108 周”不等于发生过 108 次独立行情。直接看“跨过多少个年份、最多能拆出几个不重叠的 1 年”，才最真实。",
      origin: "除了数跨了几年、几个不重叠年窗，系统还会扣除前后重叠影响，估出等效的独立样本数；单轮则按真实开仓笔数分级（不到 12 轮叫极小样本，12–34 轮叫中小样本，35–59 轮叫中等样本，60 轮以上是全期基线）。",
      meaning: "提醒你对样本少的位置保持敬畏——哪怕历史成绩单很漂亮，如果实际只发生过几次，也千万别当成稳赚。",
      validity: "轮数多也不等于稳赢；像双绿修复有 28 轮，但其中只有 8 次跑输，赔率数字对下一次亏损依然很敏感。",
    },
    dist_curve: {
      title: "这张「小山峰」分布图怎么看？",
      plain: "越往左结果越差，越往右结果越好。中间虚线是 0% 分界线：左边红色代表跑输纯现货，右边绿色代表跑赢纯现货。",
      origin: "系统用偏低 P20、中位 P50、偏高 P80 三个关键点画出大概形状，帮你直观感受结果集中在左边还是右边。",
      meaning: "一眼看出这笔买卖是不是“左边坑小、右边肉厚”，提前做好心理预期。",
      validity: "它只是帮助你感受大致分布的示意图，不能拿红绿面积相除算赔率，也不代表本金会不会亏钱。",
    },
    ruler_gauge: {
      title: "价格位置和「选项 A」能决定借多少钱吗？",
      plain: "不能。它只告诉你现在市场是在低位修复、正常上涨，还是涨太猛有点偏热；真正决定借多少钱的，只有主开关周检和场内溢价门禁。",
      origin: "历史分组完全按主开关真实开仓记录来分。「选项 A 高位提醒」要同时满足：不是深跌修复、价格高出年线至少 +12%，且离近两年高点回撤不到 3%。",
      meaning: "涨太猛、刚创新高时提醒你别脑热追高——这 12 笔历史高位开仓只有 4 笔跑赢纯底仓，样本很少。",
      validity: "关于高位改开半档的历史回测目前样本太少、还没有定论，所以只做防追高提醒，绝不替代主开关。",
    },
    babe_ruth: {
      title: "这张「从低到高柱子图」说明了什么？",
      plain: "把历史每一笔从借钱开仓到还钱离场的成绩，从最差到最好排成一排，金色柱子就是赚得最多的那十几笔大行情。",
      origin: "每根柱子代表那一笔比纯现货多赚（绿/金）或少赚（红）的复利超额，可以直接加起来算总账，看利润有多依赖少数大赢家。",
      meaning: "帮你练出好心态：平时遇到一两次小止损（左边小红柱）非常正常，那是换取右边金色大主升浪必须交的小保费，别因为连亏两笔就弃用规则。",
      validity: "哪一笔会变成大赢家只能事后才知道，唯一能做的就是规则放行时守纪律、规则关灯时果断收手。",
    },
    post_vs_pre: {
      title: "为什么左表「不收缩」、右表「做贝叶斯收缩」？",
      plain: "左表按“最终拿了多少天”分组，是事后复盘（下单时不知道能拿几天），必须原汁原味展示短轮亏损真相；右表按“开仓当天价格水位”分组，下单前看得到，用来辅助判断必须挤掉小样本水分。",
      origin: "量化实证研究的「因果/事前可得性原则（Point-in-Time / Anti-Lookahead）」与经验贝叶斯去噪。",
      meaning: "开仓位置组同时列出原始与收缩后的单轮对数 EV 和 Ω。均持仓与时间加权年化使用实际轮次，避免把收缩估计当成历史记录。",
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
      title: "怎么看「期权估算波动」和「近 20 天实测波动」的差距？",
      plain: "左边看的是刚过去 20 天市场实际晃得有多猛（后视镜）；右边是用标普恐慌指数 VIX 乘 1.25 粗略推算未来 1 个月大概会晃多猛（前视镜），并非 QQQ 真实的期权波动。",
      origin: "拿未来估算减去过去实测。如果短期期权没出现恐慌倒挂，且未来估算比过去实测低了至少 8 个百分点，就说明期权市场觉得风浪可能比前阵子小一些（负 VRP）。",
      meaning: "帮你分辨“市场是还在越晃越吓人”，还是“最剧烈的暴跌阶段可能正在过去”。",
      validity: "期权看淡风浪不能保证不二次大跌，更不会提前触发周检开仓。",
    },
    ergodicity_drag: {
      title: "为什么风浪大时，借钱加杠杆反而赚得更少？",
      plain: "举个最直白的例子：100 万先跌一半剩 50 万，再涨一半只剩 75 万——白白亏掉 25%！市场晃得越剧烈、杠杆加得越高，这种“上下剧烈摇晃吃掉本金”的波动损耗就按平方暴涨。",
      origin: "测算表假设未来风浪不变，用复利公式估算“波动损耗”和“模型复利增速”，并同步换算成更容易懂的普通年复利。",
      meaning: "用直白的账算清楚：风平浪静时加杠杆能加速赚钱，暴涨暴跌时加杠杆反而可能倒亏，这就是为什么波动 ≥30% 必须空仓观望。",
      validity: "这只是假设波动不变的理想测算，还没算进隔夜跳空暴跌、追保和强平风险——真实股灾比公式更狠。",
    },
    fractional_kelly: {
      title: "半凯利压力参考与 V3.2 开仓额度",
      plain: "半凯利按假设的收益、利率和波动率，估算不同融资比例下的复利增速。参考值只用于压力测试。",
      origin: "先求模型中复利增速最高的总敞口，扣掉一倍现货，再将融资部分减半，最高显示 75%。",
      meaning: "V3.2 周检通过后，修复优先用 75%。趋势按无量纲压缩分两档，压紧 70% / 拉开 60%。双灯任一红灯，新开额度降 20 个百分点，趋势为 50% / 40%，修复为 55%。",
      validity: "场内 ETF 还要通过相对溢价护栏。灯色和压缩只影响新开，已有融资按周检持有条件处理。",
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
    module.exports = {MENTOR_CARDS, V2_GLOSSARY, makeMentorTipHtml};
  }
  if (typeof window !== "undefined") {
    Object.assign(window.V2_GLOSSARY ||= {}, V2_GLOSSARY);
    window.V2_MENTOR_CARDS = MENTOR_CARDS;
    window.makeMentorTipHtml = makeMentorTipHtml;
    window.createMentorTipEl = createMentorTipEl;
  }
  if (typeof document === "undefined" || document.getElementById("app-content")) return;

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

      const sections = Object.hasOwn(EXECUTION_CARDS, mKey) ? [
        {tag: "一句话说清", tone: "accent", text: card.plain},
        {tag: "想象一下", tone: "ok", text: card.origin + card.meaning},
        {tag: "实战怎么看", tone: "warn", text: card.validity},
      ] : Object.hasOwn(SHORT_CARDS, mKey) ? [
        {tag: "白话含义", tone: "accent", text: card.plain},
        {tag: "举个例子", tone: "ok", text: card.origin + card.meaning},
        {tag: "使用边界", tone: "warn", text: card.validity},
      ] : [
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

  window.addEventListener("wealth:close-popovers", () => hide(true));
  window.addEventListener("scroll", () => {
    if (activeEl && !pop.hidden) position(activeEl);
  }, {passive: true});

  window.addEventListener("resize", () => {
    if (activeEl && !pop.hidden) position(activeEl);
  }, {passive: true});
})();
