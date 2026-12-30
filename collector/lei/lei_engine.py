"""老雷交易体系的收盘研究工具。索引从零起，所有滚动窗口均含当期。"""
from __future__ import annotations

import math
import statistics
from decimal import Decimal
from typing import Any, Optional, Sequence

Bar = dict[str, Any]
Number = Optional[float]
PERIODS = (20, 60, 120)
PRESETS = ((12, 26), (20, 60), (60, 120))
CLOCKS = ('5:00–6:00 加速暴跌', '3:30–5:00 稳定下跌', '2:30–3:30 横向整理',
          '1:00–2:30 稳定上涨', '12:00–1:00 加速上涨')
STEPS = ('等待方向', '① 站上短线', '② 双线向上', '③ 金叉区', '④ 多头排列', '⑤ 极端正乖离或加速',
         '⑤ 极端负乖离或急跌', '④ 空头排列', '③ 死叉区', '② 双线向下', '① 跌破短线')


def sma(values: Sequence[float], n: int) -> list[Number]:
    """完整窗口的算术平均数，预热期间返回空值。"""
    if n < 1:
        raise ValueError('周期须为正整数')
    return [math.fsum(values[i-n:i])/n if i >= n else None for i in range(1, len(values)+1)]


def ema(values: Sequence[Number], n: int) -> list[Number]:
    """收齐连续的前 N 个有效样本才用均值初始化。断点后重新预热。"""
    if n < 1:
        raise ValueError('周期须为正整数')
    out: list[Number] = []
    seed: list[float] = []
    prev = None
    alpha = 2 / (n + 1)
    for x in values:
        if x is None:
            seed.clear()
            prev = None
        elif prev is None:
            seed.append(x)
            if len(seed) == n:
                prev = math.fsum(seed)/n
        else:
            prev += alpha*(x-prev)
        out.append(prev)
    return out


def macd_percent(prices: Sequence[float], fast: int = 20, slow: int = 60, signal: int = 9) -> list[Bar]:
    """均线相对距离、信号和柱值均以百分点计，柱色不定义反转。"""
    if fast >= slow:
        raise ValueError('快线须短于慢线')
    diff = [(a-b)/b*100 if a is not None and b else None
            for a, b in zip(ema(prices, fast), ema(prices, slow))]
    return [dict(diff=d, signal=s, hist=d-s if s is not None else None)
            for d, s in zip(diff, ema(diff, signal))]


def deduction(prices: Sequence[float], t: int, n: int, window: int = 10) -> Bar:
    """第 k 期门槛为收盘序列 t−N+k。限制窗口以防索引越过当前时点。"""
    if not 1 <= window <= n or not 0 <= t < len(prices):
        raise ValueError('抵扣窗口或时点越界')
    seq = list(prices[t-n+1:t-n+1+window]) if t >= n-1 else []
    slope = None
    if seq:
        slope = '爬坡' if seq[-1] > seq[0] else '下坠' if seq[-1] < seq[0] else '走平'
    return dict(today=prices[t-n] if t >= n else None, future=seq, box_high=max(seq, default=None),
                box_low=min(seq, default=None), deduction_slope=slope)


def bandwidth(lines: Sequence[Number]) -> Number:
    """计算六线的最大跨度相对最低线的百分比。"""
    if len(lines) != 6 or None in lines or min(lines) <= 0:
        return None
    return (max(lines)-min(lines))/min(lines)*100


def clock(prices: Sequence[float], length: int, annual: int = 252) -> Optional[Bar]:
    """回归对数收盘。以年化对数增长率的绝对值标定，涨五成对应四十五度。"""
    if length < 2 or annual < 1:
        raise ValueError('时钟周期不足')
    if len(prices) < length:
        return None
    center = (length-1)/2
    cov = math.fsum((i-center)*math.log(c) for i,c in enumerate(prices[-length:]))
    slope = annual * cov * 12 / (length*(length*length-1))
    # 此幂使年涨百分之十五约为十五度，年涨百分之一百二十约为六十六度。
    theta = math.degrees(math.atan((abs(slope)/math.log(1.5))**1.24))
    angle = math.copysign(theta, slope)
    bucket = 4 if angle > 60 else 3 if angle >= 15 else 0 if angle < -60 else 1 if angle <= -15 else 2
    return dict(angle=angle, slope=slope, bucket=bucket, label=CLOCKS[bucket])


def structures(bars: Sequence[Bar]) -> list[Bar]:
    """保留每侧最近确认的构造，失效与假突破分别记账，禁止事后改写旧行。"""
    result: list[Bar] = []
    effective: list[int] = []
    active: dict[str, Optional[Bar]] = dict(top=None, bottom=None)
    pending: dict[str, Optional[Bar]] = dict(top=None, bottom=None)
    for i, b in enumerate(bars):
        prev = bars[effective[-1]] if effective else None
        inside = bool(prev and b['high'] <= prev['high'] and b['low'] >= prev['low'])
        state = dict(inside=inside)
        for side, extreme, other, sign in [('top','high','low',1), ('bottom','low','high',-1)]:
            state[side] = state[side+'_2b'] = state['invalid_'+side] = None
            # 反转窗口使用自然 K 线，包含线只在三根构造判定中剔除。
            p = pending[side]
            if p:
                age = i-p['break_idx']
                if age > 5:
                    pending[side] = None
                elif sign*(b['close']-p['price']) < 0:
                    state[side+'_2b'] = dict(p, confirmed_idx=i)
                    pending[side] = None
            a = active[side]
            if a and sign*(b[extreme]-a['price']) > 0:
                state['invalid_'+side] = a
                # 确认构造本身已包含反向推动，首次越界开始计时。
                pending[side] = dict(a, break_idx=i, structure_idx=a['confirmed_idx'])
                active[side] = None
            if not inside and len(effective) == 2:
                j = effective[0]
                first = bars[j]
                if (sign*(prev[extreme]-first[extreme]) < 0 and
                        sign*(b[other]-prev[other]) < 0 and sign*(b[other]-first[other]) < 0 and
                        sign*(b[extreme]-first[extreme]) <= 0):
                    active[side] = dict(pivot_idx=j, confirmed_idx=i, price=first[extreme],
                                        pivot_date=first['date'])
                    state[side] = active[side]
            state['active_'+side] = active[side]
        if not inside:
            effective = effective[-1:] + [i]
        result.append(state)
    return result


def _phase(price: float, lines: Bar, directions: dict[int, int], bias: Number,
           local: Optional[Bar]) -> tuple[int, int]:
    """按当前短线方向和已满足的连续条件分级，组间交叉要求整组越过。"""
    sign = 1 if price > lines['ema20'] else -1 if price < lines['ema20'] else 0
    def above(a: int, b: int, s: int) -> bool:
        """比较两组均线的外边界。"""
        if lines['ma'+str(b)] is None:
            return False
        return min(s*lines[k+str(a)] for k in ('ma','ema')) > max(
            s*lines[k+str(b)] for k in ('ma','ema'))
    group = 1 if above(20,60,1) else -1 if above(20,60,-1) else 0
    if not sign or directions[20] != sign:
        return sign, group
    if group != sign:
        return 2*sign, group
    if not above(60,120,sign) or not all(d == sign for d in directions.values()):
        return 3*sign, group
    extreme = (bias > 30 if sign == 1 else bias < -25) or (local and sign*local['angle'] > 60)
    return (5 if extreme else 4)*sign, group


def analyze(bars: Sequence[Bar], symbol: str = '', monitor: int = 20, window: int = 10,
            weekly: bool = False, with_profile: bool = False) -> list[Bar]:
    """顺序计算收盘状态。周线不冒充日均成交额，可选逐时点构建筹码分布。"""
    if monitor not in PERIODS or not 1 <= window <= 20:
        raise ValueError('监控周期须为 20、60 或 120，预演期数须在 1 至 20 之间')
    for i,b in enumerate(bars):
        if (not all(math.isfinite(b[k]) and b[k] > 0 for k in ('open','high','low','close','volume'))
                or not b['low'] <= min(b['open'], b['close']) <= max(b['open'], b['close']) <= b['high']
                or (i and b['date'] <= bars[i-1]['date'])):
            raise ValueError('行情必须有效、为正且日期严格升序')
    prices = [b['close'] for b in bars]
    volumes = [b['volume'] for b in bars]
    vol20 = sma(volumes,20)
    amplitude = sma([(b['high']-b['low'])/b['close'] for b in bars],20)
    turnover = sma([p*v for p,v in zip(prices,volumes)],63)
    ma = {n:sma(prices,n) for n in (*PERIODS,200)}
    exp = {n:ema(prices,n) for n in PERIODS}
    macds = {f'{a}/{b}':macd_percent(prices,a,b) for a,b in PRESETS}
    forms = structures(bars)
    year, scale = (260,52) if weekly else (252,252)
    rows: list[Bar] = []
    streak = 0
    launch = None
    for i,b in enumerate(bars):
        price = prices[i]
        lines: Bar = {}
        dirs: dict[int, int] = {}
        for n in PERIODS:
            lines['ma'+str(n)], lines['ema'+str(n)] = ma[n][i], exp[n][i]
            dirs[n] = 0
            if i >= n:
                # 消项判向可避免窗口浮点求和使平盘误染色。
                if price > prices[i-n] and price > exp[n][i-1] and price >= exp[n][i]:
                    dirs[n] = 1
                elif price < prices[i-n] and price < exp[n][i-1] and price <= exp[n][i]:
                    dirs[n] = -1
        bw = bandwidth(list(lines.values()))
        dense = bw is not None and bw < 2
        streak = streak+1 if dense else 0
        span = None
        if i >= 119:
            chunk = bars[i-119:i+1]
            lo = min(x['low'] for x in chunk)
            span = (max(x['high'] for x in chunk)-lo)/lo*100
        bias = (price-exp[120][i])/exp[120][i]*100 if exp[120][i] else None
        ma_bias = (price-ma[120][i])/ma[120][i]*100 if ma[120][i] else None
        fixed = clock(prices[max(0,i-year+1):i+1],year,scale)
        local = fixed if weekly else clock(prices[max(0,i-59):i+1],60)
        step, group = _phase(price, lines, dirs, bias, local) if i >= 19 else (0,0)
        color = {1:'绿',-1:'黑',0:'灰'}[dirs[monitor]]
        event = i > 0 and rows[-1]['color'] != '灰' and rows[-1]['color'] != color
        ratio = volumes[i]/vol20[i] if vol20[i] else None
        spike = dict(high=b['high'], low=b['low'], date=b['date']) if ratio and ratio >= 2 else None
        avg = None if weekly else turnover[i]
        liquid = None if symbol.startswith('^') or avg is None else avg >= 50000000
        if b['close'] > b['open'] and dirs[20] == 1 and (not rows or rows[-1]['dir20'] != 1 or launch is None):
            launch = b['low']
        if dirs[20] != 1:
            launch = None
        row = dict(b, idx=i, **lines, ma200=ma[200][i], dir20=dirs[20], color=color,
                   is_key_fluctuation_event=event, bw=bw, dense=dense, dense_days=streak,
                   range120=span, compressed=streak>=20 and span is not None and span<=15,
                   bias120=bias, ma_bias120=ma_bias, step=step, phase=STEPS[step], group=group,
                   cross=group if i and rows[-1]['group'] != group else 0, clock=fixed, local=local,
                   volume_ratio=ratio, spike=spike, avg_turnover63=avg, liquid=liquid, launch=launch,
                   avg_daily_vol_pct=None if weekly else amplitude[i], structure=forms[i],
                   deductions={str(n):deduction(prices,i,n,window) for n in PERIODS},
                   macd={key:series[i] for key,series in macds.items()})
        if with_profile:
            row['profile'] = vrvp(bars[max(0,i-year+1):i+1],year)
        rows.append(row)
    return rows


def vrvp(bars: Sequence[Bar], window: int = 252, bins: int = 48) -> Optional[Bar]:
    """按价格区间重叠长度分量，从主峰向相邻量大的一侧扩张至七成。"""
    if bins < 2 or window < 1:
        raise ValueError('筹码箱至少两个，观察窗口须为正数')
    if not bars:
        return None
    data = bars[-window:]
    low = min(b['low'] for b in data)
    high = max(b['high'] for b in data)
    price = data[-1]['close']
    width = (high-low)/bins
    if width == 0:
        bins = 1
    mass = [0.0]*bins

    def index(x: float) -> int:
        """右端点归入末箱。"""
        return min(bins-1, max(0,int((x-low)/width))) if width else 0

    for b in data:
        a, z, v = b['low'], b['high'], b['volume']
        left, right = index(a), index(z)
        if left == right:
            mass[left] += v
        else:
            for j in range(left,right+1):
                overlap = min(z,low+(j+1)*width)-max(a,low+j*width)
                mass[j] += v*max(0,overlap)/(z-a)
    total = math.fsum(mass)
    if total <= 0:
        return None
    peak = max(range(bins),key=mass.__getitem__)
    left = right = peak
    acc = mass[peak]
    while acc < .7*total and (left > 0 or right < bins-1):
        if right == bins-1 or (left and mass[left-1] >= mass[right+1]):
            left -= 1
            acc += mass[left]
        else:
            right += 1
            acc += mass[right]

    def center(j: int) -> float:
        """返回价格箱中心。"""
        return low+width*(j+.5)

    peaks = [center(j) for j,v in enumerate(mass) if v >= .3*mass[peak]
             and (not j or v > mass[j-1]) and (j == bins-1 or v >= mass[j+1])]
    i = index(price)
    fraction = min(1,max(0,(price-low-i*width)/width)) if width else .5
    below = min(100,100*(math.fsum(mass[:i])+mass[i]*fraction)/total)
    valleys = [j for j in range(max(0,i-1),min(i+2,bins)) if mass[j] < .2*mass[peak]]
    return dict(low=low, high=high, width=width, volumes=mass, poc=center(peak), peaks=peaks,
                val=low+width*left, vah=low+width*(right+1), value_pct=acc/total*100,
                below_pct=below, above_pct=100-below, mode='下山' if below >= 50 else '爬山',
                valleys=[center(j) for j in valleys], count=len(data))


def lrs(bars: Sequence[Bar], lag: int = 1) -> Bar:
    """按当日或前日收盘位置对当日简单收益分组。只统计传入前缀，绝不外推。"""
    if lag not in (0,1):
        raise ValueError('分组滞后仅可取零或一')
    close = [b['close'] for b in bars]
    returns = [0.0]+[close[i]/close[i-1]-1 for i in range(1,len(close))]
    report = dict(lag=lag, count=len(close), start=bars[0]['date'] if bars else None,
                  end=bars[-1]['date'] if bars else None)
    # 尾部比例使用同一批双均线都已预热的下跌日，按日期稳定打破并列。
    eligible = range(199+lag,len(close))
    worst = sorted((i for i in eligible if returns[i] < 0),key=returns.__getitem__)[:math.ceil(len(eligible)*.01)]
    report['worst_count'] = len(worst)
    for period in (20,200):
        line = sma(close,period)
        for group,sign in [('above',1),('below',-1)]:
            indices = [i for i in range(period-1+lag,len(close)) if sign*(close[i-lag]-line[i-lag]) > 0]
            values = [returns[i] for i in indices]
            # 两个连续交易日都上涨，不把同组中日期不相邻的两行拼接为连涨。
            pairs = [returns[i] > 0 and returns[i+1] > 0 for i in indices if i+1 < len(close)]
            report[group+str(period)] = dict(
                count=len(values), mean=100*statistics.fmean(values) if values else None,
                vol=100*statistics.stdev(values)*math.sqrt(252) if len(values)>1 else None,
                two_up=100*sum(pairs)/len(pairs) if pairs else None)
        report['worst_below'+str(period)] = (100*sum(close[i-lag] < line[i-lag] for i in worst)/len(worst)
                                             if worst else None)
    return report


def trade_plan(entry: float, stop: float, target: float, max_risk_usd: float = 1000,
               avg_daily_vol_pct: float = .02) -> Bar:
    """多头计划。平均日波幅传入小数，用十进制避免整股数在边界少算一股。"""
    fields = (entry,stop,target,max_risk_usd,avg_daily_vol_pct)
    if not all(math.isfinite(x) for x in fields) or not (0 < stop < entry < target and
                                                          max_risk_usd > 0 and avg_daily_vol_pct >= 0):
        raise ValueError('需满足目标价高于入场价、入场价高于正止损价，风险预算为正、波幅非负')
    buy,loss,goal,risk,amp = map(lambda v:Decimal(str(v)),fields)
    ratio = (goal-buy)/(buy-loss)
    shares = int(risk//(buy-loss))
    return dict(rr=float(ratio), grade='禁止参与' if ratio < 3 else '及格' if ratio < 5 else '战略优选',
                shares=shares, capital=float(shares*buy), protect15=float(buy*115/100),
                protect20=float(buy*120/100), protect_vol=float(buy*(1+5*amp)),
                take50=float(buy*15/10), take100=float(buy*2))


EDGE_LABELS = {
    'green_pullback': '绿灯贴近均线',
    'green_trend': '绿灯多头顺风',
    'grey_watch': '灰灯转折观察',
    'overheated': '加速过热偏离',
    'bear_weak': '逆风空头弱势',
}


def edge_bucket(row: Bar) -> str:
    """仅用截至当根已收盘指标归类状态桶，不引入任何未来信息。"""
    if row['color'] == '黑' or row['step'] < 0:
        return 'bear_weak'
    if row['color'] == '灰':
        return 'grey_watch'
    if row['step'] == 5 or (row.get('bias120') is not None and row['bias120'] > 30):
        return 'overheated'
    ema20 = row.get('ema20')
    dist = (row['close'] - ema20) / ema20 if ema20 else 0.0
    return 'green_pullback' if dist <= 0.025 else 'green_trend'


def signal_edge(bars: Sequence[Bar], rows: Optional[Sequence[Bar]] = None,
                monitor: int = 20, window: int = 10) -> Optional[Bar]:
    """基于本地历史日线做严格无未来泄漏（次日开盘入场、保本下日生效、非重叠）的同类信号胜率/赔率/期望统计。"""
    if not bars:
        return None
    if rows is None:
        rows = analyze(bars, monitor=monitor, window=window, weekly=False)
    n = len(rows)
    if n == 0:
        return None
    cur_bucket = edge_bucket(rows[-1])
    warmup = 200
    trades: list[tuple[float, float, int]] = []
    if n > warmup + 2:
        i = warmup
        while i < n - 2:
            r = rows[i]
            if edge_bucket(r) != cur_bucket:
                i += 1
                continue
            amp = r.get('avg_daily_vol_pct') or 0.015
            entry = bars[i + 1]['open']
            lo20 = min(bars[k]['low'] for k in range(max(0, i - 19), i + 1))
            cands = [v for v in (r.get('ema20'), r.get('ma20'), r.get('launch'),
                                 r['deductions']['20'].get('today'), lo20)
                     if v is not None and v < entry]
            stop = None
            for v in cands:
                dist = (entry - v) / entry
                if 1.2 * amp <= dist <= 5.5 * amp:
                    stop = v
                    break
            if stop is None and cands:
                wider = [v for v in cands if (entry - v) / entry >= 1.2 * amp]
                stop = max(wider) if wider else min(cands)
            if stop is None or stop >= entry:
                i += 1
                continue
            risk = entry - stop
            cur_stop = stop
            protected = False
            pending_protect = False
            exit_price = None
            exit_idx = None
            horizon_end = min(n - 1, i + 120)
            for j in range(i + 1, horizon_end + 1):
                if pending_protect:
                    cur_stop = max(cur_stop, entry)
                    protected = True
                    pending_protect = False
                b = bars[j]
                if b['low'] <= cur_stop:
                    exit_price = min(b['open'], cur_stop)
                    exit_idx = j
                    break
                # 盈利保护于次日生效，彻底消除日内高低先后顺序歧义。
                if not protected and b['high'] >= min(entry * 1.15, entry * (1.0 + 5.0 * amp)):
                    pending_protect = True
                if j > i + 3 and rows[j]['color'] == '黑' and j + 1 <= horizon_end:
                    exit_price = bars[j + 1]['open']
                    exit_idx = j + 1
                    break
            if exit_price is None:
                if i + 120 < n:
                    exit_idx = i + 120
                    exit_price = bars[exit_idx]['close']
                else:
                    # 临近最新交易日尚未平仓的活跃单不混入已结算样本。
                    break
            r_mult = (exit_price - entry) / risk
            ret_pct = (exit_price - entry) / entry * 100.0
            trades.append((ret_pct, r_mult, max(1, exit_idx - (i + 1))))
            i = exit_idx + 1

    def forward(h: int) -> Bar:
        rets = [(bars[k + h]['close'] / bars[k + 1]['open'] - 1.0) * 100.0
                for k in range(warmup, n - h) if edge_bucket(rows[k]) == cur_bucket]
        if not rets:
            return dict(count=0, win_rate=None, median_pct=None)
        return dict(count=len(rets),
                    win_rate=round(sum(x > 0 for x in rets) / len(rets) * 100.0, 2),
                    median_pct=round(statistics.median(rets), 2))

    wins = [x[1] for x in trades if x[1] > 0.05]
    evens = [x[1] for x in trades if -0.05 <= x[1] <= 0.05]
    losses = [x[1] for x in trades if x[1] < -0.05]
    total = len(trades)
    avg_win_r = statistics.fmean(wins) if wins else None
    avg_loss_r = abs(statistics.fmean(losses)) if losses else None
    payoff = (avg_win_r / avg_loss_r) if (avg_win_r is not None and avg_loss_r and avg_loss_r > 0) else None
    return dict(
        bucket=cur_bucket,
        label=EDGE_LABELS[cur_bucket],
        start=bars[0]['date'],
        end=bars[-1]['date'],
        bars=n,
        trades=total,
        wins=len(wins),
        evens=len(evens),
        losses=len(losses),
        win_rate=round(len(wins) / total * 100.0, 2) if total else None,
        no_loss_rate=round((len(wins) + len(evens)) / total * 100.0, 2) if total else None,
        avg_win_r=round(avg_win_r, 3) if avg_win_r is not None else None,
        avg_loss_r=round(avg_loss_r, 3) if avg_loss_r is not None else None,
        payoff=round(payoff, 3) if payoff is not None else None,
        expectancy_r=round(statistics.fmean(x[1] for x in trades), 3) if total else None,
        avg_return_pct=round(statistics.fmean(x[0] for x in trades), 2) if total else None,
        avg_hold_days=round(statistics.fmean(x[2] for x in trades), 1) if total else None,
        fwd20=forward(20),
        fwd60=forward(60),
    )
