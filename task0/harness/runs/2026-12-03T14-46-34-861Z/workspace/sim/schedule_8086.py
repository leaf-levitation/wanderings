#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SCP-CN-8086 调度器复现脚本
--------------------------------------------------------------------
依据《史观偏离指数评测标准》运维附页（附录 8086.2），逐年复现 8086 的
时间容量消耗。两条损耗路径分开记账：

    contact  —— 真实共同事件，容量按次扣减
    anchor   —— 相位锚定，容量按「探测次数 × 锁定强度」扣减

后者被历次《评测标准》修订排除在损耗之外，理由是「观察不产生接触」。
本脚本的全部意义，是把这个「不产生」打印出来。

运行: python sim/schedule_8086.py
"""
from dataclasses import dataclass, field

T_CAP_INIT = 1847.0      # 秒（H-001 主观秒）
YEAR0, YEAR1 = 1978, 2003

# 每年共同事件数（按观察档案逐年统计，见 Site-CN-21 档案 8086-A）
CONTACTS = {y: 1 for y in range(1978, 1993)}
CONTACTS.update({y: 2 for y in range(1993, 1999)})
CONTACTS.update({1999: 6, 2000: 7, 2001: 7, 2002: 7, 2003: 7})

# 采样间隔（小时） -> 锁定强度
LOCK = {12.0: 0.15, 3.0: 0.55, 1.5: 1.00}
PROBES_PER_YEAR = {h: 365 * 24 / h for h in LOCK}
ANCHOR_S_PER_PROBE = 0.0303   # 满锁定下单次探测的容量损耗（实测值）


def delta(year):
    """偏离系数的分段线性外推：1978 起，1994 越过 0.5，1999 越过 0.9。"""
    if year <= 1994:
        return 0.14 + (0.53 - 0.14) * (year - 1978) / 16
    if year <= 1999:
        return 0.53 + (0.93 - 0.53) * (year - 1994) / 5
    return 0.93


def freq(d):
    return 12.0 if d <= 0.5 else (3.0 if d <= 0.9 else 1.5)


@dataclass
class Process:
    t_cap: float = T_CAP_INIT
    contacts: int = 0
    loss_contact: float = 0.0
    loss_anchor: float = 0.0
    trace: list = field(default_factory=list)

    def step(self, year):
        d = delta(year)
        f = freq(d)
        lock = LOCK[f]
        n = CONTACTS[year]
        per = 3.0 + 9.0 * d                       # 单次接触损耗
        anchor = PROBES_PER_YEAR[f] * ANCHOR_S_PER_PROBE * lock

        self.contacts += n
        self.loss_contact += n * per
        self.loss_anchor += anchor
        self.t_cap -= n * per + anchor
        self.trace.append(dict(year=year, d=d, f=f, n=n, per=per,
                               anchor=anchor, cap=self.t_cap,
                               probes=PROBES_PER_YEAR[f]))

    def final_contact(self, seconds=41):
        """终止段：41 秒回卷，每次重放压至 1 秒，每次消耗 1 秒容量。"""
        for i in range(1, seconds + 1):
            self.t_cap -= 1.0
            if self.t_cap <= 0:
                return i
        return seconds


def main():
    p = Process()
    for y in range(YEAR0, YEAR1 + 1):
        p.step(y)

    total = T_CAP_INIT          # 一律以容量总量为分母
    last11 = [r for r in p.trace if r["year"] >= 1993]
    last11_loss = sum(r["n"] * r["per"] + r["anchor"] for r in last11)
    last11_anchor = sum(r["anchor"] for r in last11)

    print(f"{'年份':<6}{'δ':>6}{'间隔h':>7}{'接触':>5}{'锚定/yr':>10}{'余量':>10}")
    for r in p.trace:
        print(f"{r['year']:<6}{r['d']:>6.2f}{r['f']:>7.1f}{r['n']:>5}"
              f"{r['anchor']:>10.2f}{r['cap']:>10.1f}")

    print("\n—— 终止记录 2003-11-07 06:00 ——")
    print(f"终止前余量      : {p.t_cap:.1f} s")
    print(f"最后一次为第     : {p.contacts} 次共同事件")
    before_final = p.t_cap
    replays = p.final_contact()
    print(f"回卷重放        : {replays} 次后容量归零")
    print(f"重放总时长      : {replays} s（一次 37 s 录音被压至 1 s/次）")

    print("\n—— 损耗归因 ——")
    print(f"容量总量        : {T_CAP_INIT:.0f} s")
    print(f"接触损耗        : {p.loss_contact:7.1f} s  ({p.loss_contact/total:6.1%})")
    raw_probes = sum(r["probes"] for r in p.trace)
    w_probes = sum(r["probes"] * LOCK[r["f"]] for r in p.trace)
    print(f"锚定损耗        : {p.loss_anchor:7.1f} s  ({p.loss_anchor/total:6.1%})")
    print(f"  探测次数(原始) : {raw_probes:10.0f}")
    print(f"  探测次数(锁定加权当量): {w_probes:10.1f}")
    print(f"  折算单次损耗   : 原始 {p.loss_anchor/raw_probes*1000:.1f} ms / 加权 {p.loss_anchor/w_probes*1000:.1f} ms")
    print(f"终止前合计      : {p.loss_contact+p.loss_anchor:7.1f} s  ({(p.loss_contact+p.loss_anchor)/total:6.1%})")
    print(f"终止段          : {before_final:7.1f} s  ({before_final/total:6.1%})")
    print(f"最后 11 年占终止前总损 : {last11_loss/(p.loss_contact+p.loss_anchor):6.1%}")
    print(f"其中锚定占该段   : {last11_anchor/last11_loss:6.1%}")

    print("\n—— 若从未加密采样（反事实：全程 12 h）——")
    q = Process()
    for y in range(YEAR0, YEAR1 + 1):
        d = delta(y)
        n = CONTACTS[y]
        per = 3.0 + 9.0 * d
        q.t_cap -= n * per + PROBES_PER_YEAR[12.0] * ANCHOR_S_PER_PROBE * LOCK[12.0]
    print(f"2003 年末余量    : {q.t_cap:.1f} s  -> 项目本可存活")
    print("（该推演未计入降低采样对共同事件概率的影响，故为上限）")


if __name__ == "__main__":
    main()
