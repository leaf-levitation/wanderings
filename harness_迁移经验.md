# 哪些经验能迁移到新的 harness：面向发散型、开放式任务

> 来源：飞书群「纯搜索」中的讨论（2026-11-21）。本文是对话第 6 轮回答的整理版。
> 引用规则：
> - `[Qn]` 表示对话第 n 轮，各轮的问题和结论摘要见文末**附录 A**；
> - 外部文献带编号 `[S##]`，完整条目和链接见**附录 B**。
>
> 每条外部引用都注明核实程度：
> - **已读原文**：读过原文的相关段落；
> - **摘要**：只读了摘要或搜索结果摘录；
> - **二手**：来自第三方转述。

---

## 0. 问题

> 什么经验能迁移到一个新 harness 的制作中，且有望解决如今的 harness 无法良好应对的问题？（"经验"包括前几个问题中搜到的经验。）

背景是 [Q4] 和 [Q5] 里的借喻框架：每个贡献者（人或 agent）同时有两种身份。

- **象征身份**：从全体产物中挑选参照，做出新东西，在不破坏数据结构的前提下并入整体；
- **现实身份**：在自己经手的模块、课题或作品上，依托参照，尽量把功能做得非平凡。

今天写代码用的 harness 已经能维护大型软件项目，但还做不好"发散地搜索"这类开放任务 [Q5]。

---

## 1. 先统一诊断：趋同是结构性的，靠提示修不好

| 证据 | 内容 | 出处 |
|---|---|---|
| 典型性偏好 | 偏好数据里的标注者系统性地偏爱"熟悉"的文本，后训练把这种偏好放大成模式坍缩 | Verbalized Sampling [S20]，[Q2]，摘要 |
| 提示里禁止重复也没用 | 研究想法生成 agent 已在提示中附上所有已生成想法的标题并要求不重复；用 MiniLM 嵌入、余弦相似度 0.8 去重后，只剩约 5% 不重复；规模放大也不带来多样性，LLM 自评不可靠 | Si, Yang, Hashimoto [S50]，[Q5]，已读原文 |
| 故事趋同 | LLM 写的故事之间比人类写的更相似，规模越大、后训练越多越向"平均叙事"收敛；负面提示和调温度都基本无效 | [S17]，[Q2]，摘要 |
| 跨模型的情节回声 | GPT-4 生成的情节元素，LLaMA-3 也反复生成；人类写的情节很少被模型撞上 | [S18]，[Q2]，摘要 |
| 反面证据：冷启动 | 给一点上下文，可测的同质化就基本消失（发表处未核实，与上两条结论冲突） | [S19]，[Q2]，摘要 |
| 认出名作就套答案 | VLM 一认出"这是那张著名的错觉图"就给教科书答案；把错觉改成没有错觉之后，仍然被判为错觉 | Ullman [S09]；IllusionBench [S08]，[Q1]，摘要 |
| 资源有限时必然有偏差 | 预训练网络把表征资源多分给常见的取值，读出时出现与人类相同的朝向偏差和几何错觉；作者认为这是资源有限的最优系统的普遍现象 | Benjamin 等 [S06]，[Q1]，已读摘要和引言 |

对 harness 设计的两点含义：

1. **判断必须移到模型外面。** 这与代码 harness 的经验一致，见 §2。
2. **问题 1 的额外提醒**：让模型当裁判判断"新不新"时，它可能只是在识别"这像某个有名的东西"，而没有真正在比较。
   - 把 Benjamin 等的结论推到生成上（"模型把表征资源分给常见的东西，生成时自然偏向众数"）是**我的类比，不是原文结论**。

---

## 2. 代码 harness 做对了什么（[Q5]）

依据 Anthropic 关于长时运行 agent 的文章 [S48]（已读原文）：

| 模型的失败 | harness 的对策 |
|---|---|
| 每个新会话都不记得上个会话做了什么 | `claude-progress.txt` 进度文件加上 git 历史 |
| 想一次写完整个应用 | 一次只做一个功能 |
| 看到已有进展就宣布完成 | 初始化 agent 先写一份完整的功能清单，逐项标记状态 |
| 没做端到端测试就标记完成 | 强制测试 |
| 留下一堆乱摊子 | 每次会话结束时必须是可以合并到主分支的"干净状态" |

共同点：**不指望模型自己更自觉，而是把判断移到模型外部那份持久的、可检查的状态上。**

开放任务里有直接对应的失败：上表"提示里禁止重复"那条 [S50]，等于在提示里要求"别写 bug"。

---

## 3. 新 harness 的各个部件，以及支撑它们的经验

### 3.1 存档的数据结构

**节点要小、要能组合**
- Voyager 的技能库存的是可执行代码，复杂技能由简单技能组合而成 [S24]，[Q2]；
- Lean blueprint 把主结果拆成许多中间命题，画成依赖图，每个节点把前面的结果当黑箱用 [S39]，[Q4]；
- Alexander 的模式语言：253 个模式彼此相连 [S42]，[Q4]。

**边要分类型**

| 边 | 含义 | 来源 |
|---|---|---|
| `derived_from` | 谱系：从哪个节点分叉 | Picbreeder 的分叉谱系 [S21]；DGM 的存档树 [S27]，[Q2] |
| `completes` | 为完成哪个更大的结构而做 | Alexander：每个模式帮助完成上面的大模式，又被下面的小模式完成 [S42]，[Q4] |
| `synonym_of` | 重复内容挂到已有节点上，作为入口 | AO3 的同义标签 [S34]、[S35]，[Q3]；Stack Overflow 的"路标" [S40]，[Q4] |
| `delta` | 和父节点差在哪里 | [Q2] 中我提出的设计：仿照论文"相关工作 + 本文贡献"的结构 |

**不按内容大纲预先组织**
- Luhmann 用固定编号，可以在任意位置插入分支（57/12 → 57/12a → 57/12a1）；
- 他说按内容组织会把人绑在一个几十年不变的结构上 [S36]，[Q3]，已读原文。

### 3.2 入库（象征身份）

- **入库是一次相对于现有结构的重写，不是原样存档。** Luhmann 读书时做的笔记不直接放进卡片盒，而是晚上按卡片盒的编排方式重写成新卡片；他读书时一直在想"这本书怎么接进我的系统" [S45]，[Q4]，已读原文。
- **门槛分层：先自由放进来，再归并、再升格。** AO3 的用户可以随便打标签，志愿者把同义标签归并到规范标签下；一个概念被 3 个不同用户用过，才可能升格为新的规范标签 [S34]，[Q3]，已读原文。
- **门槛不能太陡。** SCP wiki 曾经一跌到 -5 分就删除，作者拿不到反馈，后来改成 24 小时缓冲期并由多名管理员确认 [S33]，[Q3]。这条只从搜索摘要里看到，正文没能完整抽取。
- **让犯错很便宜。** Ward Cunningham 说 wiki 通过消除犯错的成本来处理分歧，一切都可以反复重构 [S32]，[Q3]，已读原文。
- **能用机器验证的约束就硬性检查。**
  - Lean 编译器自动验证每一份贡献，参与者之间不需要事先建立信任 [S39]，[Q4]，已读原文；
  - Voyager 的技能必须真的执行成功才能入库 [S24]，[Q2]。
- **重复内容不拒绝，挂成同义词入口** [S40]，[Q4]。

### 3.3 选参照、选下一步（search in loop）

- **沿引用图展开**：PaSa 的 Crawler 读论文，挑出值得展开的引用加入队列，迭代沿引用网络走；Selector 判断相关性。recall@20 比"Google + GPT-4o 改写查询"高 37.78% [S51]，[Q5]，已读原文。
  - **注意方向**：PaSa 优化的是相对于一个查询的召回率，是收敛的；我们要的是相对于存档的发散。
- **回到有潜力的已发现状态，从那里继续探索**：Intelligent Go-Explore 用基础模型判断哪些状态"有意思"，能抓住设计者事先没想到的发现 [S52]，[Q5]，摘要。
- **按小生境抽父代，不按全局评分**：QDAIF 和 MAP-Elites，每个格子只保留最好的一个 [S26]，[Q2]。
- **保留分数低的祖先**：在 DGM 里，一些比父代还差的节点后来成了突破的来源；去掉存档、只做爬山，效果明显变差 [S27]，[Q2]。
- **按"要完成什么"挑参照，不按相似度** [S42]，[Q4]。
- **反枢纽选择**：
  - [Q3] 到 [Q5] 中我自己的搜索被引用结构带向枢纽节点（自省，见 §6）；
  - 反面例子是 Slashdot：从阅读频率处于"中间段"的老用户里轮流抽审核者，优化的是共识 [S29]，[Q3]，已读原文。
- **冷启动时给多样化的上下文**：给一点上下文，同质化就基本消失 [S19]，[Q2]，摘要。
- **生成层面的小技巧**：让模型列出若干候选及其概率，并要求从分布尾部采样（每个概率小于 0.10）[S20]，[Q2]。

### 3.4 把发散写成规则

**连歌（renga）**，[Q3]：
- 每句只接上一句，必须远离上上句（付合与转じ，link and shift）[S31a]、[S31c]；
- 规则（式目）把意象分类，规定每类最多连续出现几句、隔几句才能再出现；研究者明说，没有这些规则，一群诗人很容易一直困在冬天的意象里 [S31b]，已读原文摘录；
- 月和花只能出现在规定的位置，免得它们占满全篇 [S31b]；
- 多人参加时由宗匠从候选句中挑一句 [S31a]。

这几乎就是现成的选择规则：**按类别的反重复约束，加上一个挑选者。**

**Oblique Strategies**（Eno 与 Schmidt）：在录音棚的紧张气氛里，人很快会忘记还有其他工作方式；卡片的作用是提醒"别忘了还可以这样"。可以在卡住时抽一张，作为一种扰动操作 [S37]，[Q3]，已读原文。

### 3.5 检查现实身份的非平凡性

- **两个层级**：Kate Compton 区分了"感知上可区分"（和上一个不完全一样）与"感知上独特"（有自己的性格），并称后者缺失为"一万碗燕麦粥"问题 [S43]、[S44]，[Q4]。
  - embedding 距离只能测前者；"华强买瓜换背景"也能通过。
- **问题 1 的方法论可以直接用在裁判身上**：
  - **陷阱样本**：拿"长得像经典、实际不同"的东西测裁判，看它是在比较还是在识别名作 [S08]、[S09]，[Q1]；
  - **多次独立运行都成立才算数**：PredNet 看到旋转蛇错觉的结果，同样数据重训 10 次只有 4 次转对方向 [S02]，[Q1]，已读摘录。对应到 harness，就是多次独立生成、多个裁判。
- **批评者只指出问题、没有决定权**：皮克斯 Braintrust 没有任何权力，导演不必采纳任何具体建议 [S30]，[Q3]。

### 3.6 节奏和资源

- **小步推进**：
  - Anthropic 的 harness 一次只做一个功能 [S48]，[Q5]；
  - Picbreeder 里单个用户每次演化平均 26.23 代（中位数 15），而每张图累计平均 154.11 代、来自约 6 个祖先，靠很多人接力 [S21]，[Q2]，已读原文。
- **不要过早开采**：Tao 回顾方程理论项目时说，有个蕴含难住他们很久，逼他们发明了构造无穷反例的新方法，后来定理证明器发现其实有很小的有限反例；如果先找到小反例，就不会有那个更有意思的方法。他认为开放问题正被当作不可再生资源开采，应对方法是"勘探"新的问题源 [S46]，[Q4]，已读原文。
- **人的介入点要少**：
  - Shirky：规模本身会杀死对话 [S28]，[Q3]，已读原文；
  - MetaFilter 的高接触式人工审核难以规模化 [S38]，[Q3]。

### 3.7 至多一个人：放在哪里

| 位置 | 来源 |
|---|---|
| 写"宪法"，不逐条审内容 | Shirky：把定义价值、守护价值的责任交给群体，核心群体在某些情形下压过个人 [S28]；MetaFilter 的分级规则和 MetaTalk 版块 [S38]，[Q3] |
| 维护分类和配额，挑选候选 | 连歌的宗匠和式目 [S31a]、[S31b]，[Q3] |
| 写系统目前还做不出的样例 | Dwarf Fortress：兄弟俩在笔记本上轮流写希望在游戏里发生的故事，再挑容易实现的部分去实现 [S47a]、[S47b]，[Q4] |
| 勘探新的问题源 | Tao [S46]，[Q4] |
| 提供和模型不同的比较标准 | Luhmann：比较标准不同的两方才能真正让对方惊讶 [S36]，[Q3] |
| **反例：逐条打分** | Slashdot 式的审核会把内容拉回共识 [S29]，[Q3] |

---

## 4. 这些经验之间的冲突

1. **门槛硬还是软。** Voyager 和 Lean 要求硬门槛 [S24]、[S39]，SCP 说明门槛太陡存档就长不起来 [S33]。
   - 折中：可以机器验证的约束硬性检查；新颖性判断放软、往后延（缓冲期，先作为同义词挂上，之后再升格）。
2. **效率和非平凡性。** 代码 harness 的经验几乎都在提效率 [S48]；Tao 的反思是效率本身会消耗非平凡的机会 [S46]。两组经验方向相反。
3. **社区经验大多是在维护规范，也就是促成趋同。** 只有连歌、Picbreeder、Eno 的卡片以发散为目标 [S31b]、[S21]、[S37]。所以论坛的经验只能迁移到"结构不坏、能长起来"这一层，不能迁移到"新"这一层。
4. **群体定义价值和作者主权。** Shirky 主张由核心群体定义价值 [S28]，Braintrust 主张保护导演的主权 [S30]。放到单人环里可以解读为：人定规则，agent 在规则内有主权。这是我的解读。

---

## 5. 仍然没有先例覆盖的

1. **自动判断"感知上独特"** [S43]：一个能用的方法都没找到，这里最依赖那一个人。
2. **什么时候故意不展开**：Tao 提出了问题 [S46]，没给机制。
3. **以发散为目标的引用图搜索**：PaSa 的边 [S51] 加上 Go-Explore 的选择规则 [S52]，这种组合我没搜到有人做过。我只搜了一轮，不能排除已有工作。

---

## 6. 自省：这次对话中我自己的搜索

这次对话里我的搜索本身就是一份关于趋同的数据：

- **[Q2]**：按相关度搜索，先例几乎都来自 Stanley 和 Clune 一系（novelty search、Picbreeder、QDAIF、OMNI-EPIC、DGM）。
- **[Q3]**：先列出领域类别再分别搜，结果散开了；但仍集中在英文互联网被反复引用的"经典篇目"上，中文社区的材料一条也没有。
- **[Q4]**：按"职能"分类去搜，覆盖面又宽了一点。

我做的改变不是"更努力地发散"，而是临时给自己加了一条选择规则。这条规则只存在于当轮的上下文里，下一轮就没了。把它写进 harness，就是 §3.3 的反枢纽选择和 §3.4 的类别配额。

---

## 7. 最小可行版本

如果只做五件事：

1. 四种类型的边：`derived_from` / `completes` / `synonym_of` / `delta`（§3.1）；
2. **前沿清单**：所有发现了但还没展开的边，每条注明来源；agent 不能自己宣布完成（对应功能清单，§2）；
3. **反枢纽选择**，加上连歌式的类别配额（§3.3、§3.4）；
4. **差异检查**：说不出和最近邻差在哪里，就挂成同义词，不新建节点（§3.2）；
5. **人只维护分类和配额**（相当于式目），外加一组陷阱样本，定期检查裁判是不是在"识别名作"（§3.5、§3.7）。

**建议的实验**：
- 用同一个种子问题（比如 [Q1]），对比"PaSa 式按相关度展开"和"上面这套规则"，比较结果在领域分布上的熵和人工评价的新颖度；
- 引用数据可以考虑用 Semantic Scholar Graph API [S53]，沙箱能否访问还没测；
- LLM 调用量预计几百次，开始前先给出准确的成本估计。

---

## 附录 A：对话各轮摘要

### [Q1] 有没有识别能力接近人类、但也会被人类视错觉干扰的视觉模型？

- **专门的视觉网络**：
  - PredNet 在静止的旋转蛇图上预测出与人类方向一致的转动 [S01]，但复现时灰度版无效，重训 10 次只有 4 次转对方向 [S02]；
  - 前馈 CNN 看不出主观轮廓 [S03]，加上预测编码式的反馈回路后出现 [S04]；
  - 为基础视觉任务训练的 CNN 会被亮度、颜色错觉骗 [S05]；
  - Benjamin 等从效率编码角度解释了"为什么会共享错觉"[S06]。
- **VLM**：
  - 模型越大越接近人类、也越容易被错觉骗 [S07]；
  - 碰到"长得像经典错觉"的陷阱图就翻车 [S08]；
  - 在没有错觉的地方"看到"错觉 [S09]。
- **结论**：要区分知觉层面的错觉和知识层面的错觉（记住了名作）；验证时要用参数化的新刺激、探针和多个随机种子。

### [Q2] 如何把科研引用这种去中心化的组织方式用到内容创作上，避免模型输出趋同、又避免参照过强？

- **诊断**：同质化证据 [S17]–[S19]；典型性偏好 [S20]。
- **先例**：
  - Picbreeder 的分叉机制 [S21]、[S22]；
  - novelty search 的"垫脚石"思想 [S23]；
  - Voyager [S24]、OMNI-EPIC [S25]、QDAIF [S26]、DGM [S27]。
- **观点**：
  - 向量库长不起来，是因为缺了入库门槛、有向且带理由的边、可组合性；
  - "给参考、要求做出类似的东西"不算硬测试；
  - 只靠 agent 自评可能退化，人在环中可能是关键。

### [Q3] 找更多不同领域的先例，说明人类在环中如何起显著作用（例如早期论坛编辑的心路历程）

- **先例**：
  - Shirky [S28]、Slashdot [S29]、皮克斯 Braintrust [S30]、连歌 [S31a]–[S31c]；
  - AO3 标签整理 [S34]、[S35]、SCP [S33]、Ward Cunningham [S32]；
  - Luhmann [S36]、Oblique Strategies [S37]、MetaFilter [S38]；
  - HN 版主（只有二手材料）[S54]。
- **规律**：人的介入频率越低、杠杆越高，作用越显著；逐条打分会把典型性偏好放回来。

### [Q4] 借喻框架（科研/软工/内容社区；象征身份与现实身份）下，能否只靠一个巨大高效的数据结构加至多一个人在环来实现？

- **先例**：
  - Lean blueprint [S39]、Stack Overflow 路标 [S40]、维基百科机器人 [S41]；
  - Alexander 的模式语言 [S42]、第一个 wiki [S42b]；
  - Kate Compton [S43]、[S44]；
  - Tao 对 ETP 的反思 [S46]；
  - Luhmann 卡片盒的研究 [S45]；
  - Dwarf Fortress [S47a]、[S47b]。
- **结论**：象征身份几乎可以全部交给结构；现实身份的非平凡性需要那个人提供另一套比较标准。

### [Q5] 结构可以是 harness；强制基于引用的图搜索是 search in loop。什么经验能迁移到新 harness 的制作中？

- **材料**：
  - Anthropic 的长时运行 harness [S48]、SWE-agent 的 ACI [S49]；
  - 研究想法的重复率 [S50]、PaSa [S51]、Intelligent Go-Explore [S52]；
  - Semantic Scholar API [S53]。
- **结论**：harness 能克服"模型知道该怎么做但不坚持做"的问题；"什么算不同"这个比较标准本身，harness 克服不了。

### [Q6] 把前几问的经验一起纳入，回答 [Q5]

即本文。

---

## 附录 B：外部文献

### [Q1] 视觉模型与视错觉

- **[S01]** Watanabe, Kitaoka, Sakamoto, Yasugi, Tanaka (2018). *Illusory Motion Reproduced by Deep Neural Networks Trained for Prediction*. Front. Psychol. 9:345.
  https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2018.00345/full
  （已读原文摘录）
- **[S02]** Kirubeswaran, Storrs 等 (2023). *Inconsistent illusory motion in predictive coding deep neural networks*. Vision Research 206.
  https://www.sciencedirect.com/science/article/pii/S0042698923000196
  （已读原文摘录）
- **[S03]** Baker, Erlikhman, Kellman 等. *Deep Convolutional Networks do not Perceive Illusory Contours*.
  https://www.semanticscholar.org/paper/Deep-Convolutional-Networks-do-not-Perceive-Baker-Erlikhman/bc640924847e8e2d0fce15a5601cb09233b0be14
  （摘要）
- **[S04]** Pang 等 (2021). *Predictive coding feedback results in perceived illusory contours in a recurrent neural network*. Neural Networks.
  https://arxiv.org/html/2102.01955v2
  （摘要）
- **[S05]** Gomez-Villa 等 (2019). *Visual Illusions Also Deceive Convolutional Neural Networks: Analysis and Implications*. arXiv:1912.01643.
  https://ui.adsabs.harvard.edu/abs/arXiv:1912.01643
  （摘要）
- **[S06]** Benjamin, Qiu, Zhang, Kording, Stocker (2019). *Shared visual illusions between humans and artificial neural networks*. CCN 2019.
  https://2019.ccneuro.org/proceedings/0000585.pdf
  （已读摘要和引言）
- **[S07]** *Grounding Visual Illusions in Language (GVIL)*. EMNLP 2023.
  https://aclanthology.org/2023.emnlp-main.348.pdf
  （摘要）
- **[S08]** Zhang 等 (2025). *IllusionBench: A Large-scale and Comprehensive Benchmark for Visual Illusion Understanding in Vision-Language Models*.
  https://arxiv.org/html/2501.00848v1
  （摘要和部分正文）
- **[S09]** Ullman (2024/2026). *The Illusion-Illusion: Vision Language Models See Illusions Where There Are None*. arXiv:2412.18613.
  https://arxiv.org/abs/2412.18613
  （摘要和部分正文）

### [Q2] 趋同、开放式探索、质量-多样性

- **[S17]** *Do Large Language Models Always Tell The Same Stories?*
  https://arxiv.org/abs/2606.17350
  （摘要）
- **[S18]** *Echoes in AI: Quantifying Lack of Plot Diversity in LLM Outputs*.
  https://arxiv.org/abs/2501.00273
  （摘要）
- **[S19]** *Evidence Against LLM Homogenization in Creative Writing*（发表处未核实）.
  https://a-menon.github.io/assets/pdf/LLMHomogenization.pdf
  （摘要）
- **[S20]** Zhang, Yu, Chong 等. *Verbalized Sampling: How to Mitigate Mode Collapse and Unlock LLM Diversity*. ICML 2026.
  https://arxiv.org/abs/2510.01171
  代码与用法（"从尾部采样，每个概率小于 0.10"）：https://github.com/CHATS-lab/verbalized-sampling
  （摘要）
- **[S21]** Secretan, Beato, D'Ambrosio, Rodriguez, Campbell, Stanley (2008). *Picbreeder: Evolving Pictures Collaboratively Online*. CHI 2008.
  https://campbellssite.com/papers/secretan_chi08.pdf
  （已读原文）
- **[S22]** 关于 Picbreeder 垫脚石的课程讲义（ET 脸演化成汽车的例子）.
  https://www.cs.utexas.edu/~risto/cs378ne/private/slides/8.3-8.4_Interactive-4up.pdf
  （摘要）
- **[S23]** Lehman & Stanley (2011). *Abandoning Objectives: Evolution Through the Search for Novelty Alone*.
  https://gwern.net/doc/reinforcement-learning/exploration/2011-lehman.pdf
  （摘录）
- **[S24]** Wang 等 (2023). *Voyager: An Open-Ended Embodied Agent with Large Language Models*.
  https://arxiv.org/html/2305.16291
  （摘要和方法部分）
- **[S25]** Faldor, Zhang, Cully, Clune. *OMNI-EPIC*. ICLR 2025.
  https://arxiv.org/abs/2405.15568
  （摘要）
- **[S26]** Bradley 等. *Quality-Diversity through AI Feedback (QDAIF)*. ICLR 2024.
  https://arxiv.org/abs/2310.13032
  （摘要）
- **[S27]** Zhang, Hu, Lu, Lange, Clune. *Darwin Gödel Machine*.
  博客：https://sakana.ai/dgm/
  论文：https://arxiv.org/html/2505.22954v3
  （博客已读）

### [Q3] 人类在环：社区、创作传统、笔记系统

- **[S28]** Clay Shirky (2003). *A Group Is Its Own Worst Enemy*.
  http://shirky.com/essays/a-group-is-its-own-worst-enemy/
  （已读原文）
- **[S29]** CmdrTaco (1999). *Slashdot Moderation*.
  https://slashdot.org/moderation.shtml
  （已读原文）
- **[S30]** Ed Catmull (2014). *Inside the Pixar Braintrust*（*Creativity, Inc.* 节选）.
  https://www.fastcompany.com/3027135/inside-the-pixar-braintrust
  （已读原文；"Braintrust 没有决定权"这句来自 https://collider.com/pixar-braintrust-details-ed-catmull-inside-out/ 转引的书中原文）
- **[S31a]** 连歌入门（宗匠的职责、选句规则）.
  http://carpediemhaikukaiacademy.blogspot.com/
  （摘要）
- **[S31b]** Steven D. Carter (1978). *Three Poets at Yuyama*（式目的目的：抑制意象的重复）.
  https://gwern.net/doc/japan/poetry/shotetsu/1978-carter.pdf
  （已读摘录）
- **[S31c]** 连歌规则概述（link and shift；失败方式）.
  https://writoryofficial.com/poetry-forms/renga
  另见 https://whrarchives.wordpress.com/2011/08/24/a-brief-introduction-to-renku-composition
  （摘要）
- **[S32]** Bill Venners 访谈 Ward Cunningham (2003). *Collective Ownership of Code and Text*.
  https://www.artima.com/articles/collective-ownership-of-code-and-text
  （已读原文）
- **[S33]** SCP Wiki. *History of the Universe, Part Four*（2011 年删除流程的改革）.
  https://scpwiki.com/history-of-the-universe-part-four
  当前删除规则：https://scp-foundation.net/deletions-guide
  （搜索摘要，正文未能完整抽取）
- **[S34]** OTW. *Tag Wrangling Committee*.
  https://www.transformativeworks.org/committees/tag-wrangling-committee
  （已读原文）
- **[S35]** OTW. *Spotlight on Tag Wrangling*（"有人整理的大众分类法"）.
  https://www.transformativeworks.org/spotlight-tag-wrangling
  （已读原文）
- **[S36]** Niklas Luhmann. *Communicating with Slip Boxes*（Manfred Kuehn 英译）.
  https://pdf.stafforini.com/luhmann-2015-communicating-with-slip.pdf
  （已读原文）
- **[S37]** Gregory Taylor (1995). *The More-Or-Less Complete and True History of the Oblique Strategies*（含 Eno 访谈引语）.
  http://music.hyperreal.org/artists/brian_eno/osfaq2.html
  （已读原文）
- **[S38]** Jessamyn West. *Advice for the Accidental Community Manager*（MetaFilter 经验）.
  https://coralproject.net/blog/advice-for-the-accidental-community-manager/
  演讲稿：https://www.librarian.net/talks/mixmedias/mm.pdf
  （搜索摘要中的长摘录）

### [Q4] 数据结构、模式语言、非平凡性

- **[S39]** Terence Tao. *Machine assisted proofs*（演讲幻灯片，Lean blueprint 与 PFR 形式化）.
  https://terrytao.wordpress.com/wp-content/uploads/2024/03/machine-jan-3.pdf
  另见博客：https://terrytao.wordpress.com/2023/11/18/formalizing-the-proof-of-pfr-in-lean4-using-blueprint-a-short-tour/
  （已读原文）
- **[S40]** Meta Stack Overflow. *Prevent people from deleting their questions after getting closed as duplicate*（重复问题作为"路标"）.
  https://meta.stackoverflow.com/questions/286897/prevent-people-from-deleting-their-questions-after-getting-closed-as-duplicate
  （摘要）
- **[S41]** 关于维基百科机器人的研究（前 20 名编辑者中有 17 个是机器人，约占 16% 的编辑）.
  https://arxiv.org/pdf/1810.09590v1.pdf
  （摘要）
- **[S42]** Christopher Alexander 等 (1977). *A Pattern Language*.
  https://www.lowimpact.org/wp-content/uploads/pattern-language.pdf
  原文中"helps to complete larger patterns"一段见 https://archive.org/stream/eb_A_Pattern_Language/A_Pattern_Language_djvu.txt
  "一百万次而不重样"转引：https://link.springer.com/article/10.1186/s40410-017-0073-1
  （摘录）
- **[S42b]** WikiWikiWeb（第一个 wiki，为波特兰模式库而建）.
  https://c2.com/ppr/wiki/JavaIdioms/WikiWikiWeb.html
- **[S43]** Kate Compton. *Encyclopedia of Generativity*（"一万碗燕麦粥"，感知上可区分与感知上独特）.
  http://www.galaxykate.com/zines/EncyclopediaOfGenerativity-KateCompton.pdf
  （摘要）
- **[S44]** Kate Compton (2016). *So you want to build a generator...*
  http://www.galaxykate.com/buildagenerator-kcompton.pdf
  （已读原文）
- **[S45]** Johannes F.K. Schmidt (2018). *Niklas Luhmann's Card Index: The Fabrication of Serendipity*. Sociologica 12(1).
  https://www.uni-bielefeld.de/fakultaeten/soziologie/forschung/luhmann-archiv/pdf/jschmidt_niklas-luhmanns-card-index_-sociologica_2018_12-1.pdf
  （已读原文）
- **[S46]** Terence Tao (2026-09). Mathstodon 帖子：关于方程理论项目（ETP）的反思，开放问题作为不可再生资源.
  https://mathstodon.xyz/@tao/117230983938174038
  项目主页：https://teorth.github.io/equational_theories/
  （已读原文）
- **[S47a]** *Interview: The Making Of Dwarf Fortress*（Gamasutra, 2008）.
  https://www.gamedeveloper.com/design/interview-the-making-of-dwarf-fortress
  （已读原文）
- **[S47b]** *It Was Inevitable: Tarn Adams on Dwarf Fortress*（2020）.
  https://sidequest.zone/2020/07/23/it-was-inevitable-tarn-adams-on-dwarf-fortress/
  （摘要）

### [Q5] harness 与图搜索

- **[S48]** Anthropic (2025-11-26). *Effective harnesses for long-running agents*.
  https://www.anthropic.com/research/effective-harnesses-for-long-running-agents
  后续：https://www.anthropic.com/research/harness-design-long-running-apps
  （已读原文）
- **[S49]** Yang 等. *SWE-agent: Agent-Computer Interfaces Enable Automated Software Engineering*. NeurIPS 2024.
  https://proceedings.neurips.cc/paper_files/paper/2024/file/5a7c947568c1b1328ccc5230172e1e7c-Paper-Conference.pdf
  （摘要）
- **[S50]** Si, Yang, Hashimoto. *Can LLMs Generate Novel Research Ideas? A Large-Scale Human Study with 100+ NLP Researchers*. ICLR 2025.
  https://arxiv.org/html/2409.04109
  （已读原文）
- **[S51]** He 等 (字节跳动, 2025). *PaSa: An LLM Agent for Comprehensive Academic Paper Search*.
  https://arxiv.org/html/2501.10120
  代码：http://github.com/bytedance/pasa
  （已读原文）
- **[S52]** Lu, Hu, Clune. *Intelligent Go-Explore: Standing on the Shoulders of Giant Foundation Models*. ICLR 2025.
  https://arxiv.org/abs/2405.15143
  （摘要）
- **[S53]** Semantic Scholar Academic Graph API.
  https://api.semanticscholar.org/api-docs/graph
- **[S54]** Anna Wiener (2019). *The Lonely Work of Moderating Hacker News*. The New Yorker.
  https://www.newyorker.com/news/letter-from-silicon-valley/the-lonely-work-of-moderating-hacker-news
  （原文未能抽取，只读了 NiemanLab 摘录：https://www.niemanlab.org/reading/the-lonely-work-of-moderating-hacker-news/）
