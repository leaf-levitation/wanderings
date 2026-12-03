/**
 * 素材区 API 扩展
 * 目的：让工作区在写作过程中随时核对「时间线＝进程」的既定术语体系，
 *      避免与素材库（SCP-CN-1050《史观偏离指数评测标准》）冲突。
 * 纯本地、确定性计算，不联网、不阻塞，因此没有 judgment 端点。
 *
 * 注意（重要）：本文件位于 harness 包作用域内（harness/package.json 为 "type":"module"），
 * 因此 .js 会被按 ESM 解析，`module.exports` 会被静默忽略、导出为空的命名空间。
 * 这里改用 ESM named export；worker 侧用 require() 加载（Node ≥22 支持 require(esm)），
 * 同时提供 default 导出以兼容读取 mod.default 的调用方。
 */

const GLOSSARY = [
  { term: '历史进程', alias: ['进程'], meaning: '一条时间线本身，可被编号、观测、评级；素材库的标准称法。' },
  { term: 'H-001', alias: ['标准人类历史进程', '基准现实'], meaning: '标准智人社会史，即基准现实所在的那条进程；其余进程以它为度量原点。' },
  { term: '姊妹进程', alias: [], meaning: '与 H-001 平行演进、尚未分离的进程。' },
  { term: '偏离系数', alias: ['偏离指数'], meaning: '0–1 的连续量，度量该进程与 H-001 的差异度；0.85 即偏差 85%。一旦达到 1.0 便不可逆。' },
  { term: '时间容量', alias: [], meaning: '一条进程可承载的历史总量；容量小者在共同事件中更易紊乱、受损甚至终结。' },
  { term: '进程接触', alias: ['共同事件'], meaning: '两条进程短暂交汇并互相影响；H-001 容量大，受影响小、恢复快。' },
  { term: '进程紊乱', alias: [], meaning: '接触导致进程内部失序、受损。' },
  { term: '最初偏差事件', alias: [], meaning: '0.1 < 偏离系数 ≤ 0.5。差异开始可被观测系统记录，但仍可能重新合并。' },
  { term: '不可逆偏差事件', alias: [], meaning: '偏离系数 > 0.5。差异无法再合并，项目被提升为 SCP，评级 Necropsar。' },
  { term: '最终分离事件', alias: [], meaning: '偏离系数 > 1.0。完全脱离 H-001，不再发生共同事件，亦无法被观测系统看到。' },
  { term: '朱君定律', alias: [], meaning: '偏离系数达 1.0 后，与该进程相关的信息与概念无法在 H-001 中被正常描述和记录。' },
  { term: 'Necropsar', alias: [], meaning: '分级：在 H-001 中无任何可信证据支持存在，仅能由其他历史进程观测得知。' },
  { term: 'Neutralized', alias: ['无效化'], meaning: '已失效；在本文语境中通常指进程脱离观察范围、记录被封存后删除。' },
  { term: '科黛史观透镜程序', alias: ['史观透镜'], meaning: '第五世代人类史观观察记录系统，由 AIC「Corday.aic」运行；偏离越深，采样越密（12h→3h→1.5h）。' },
  { term: '人类史观测绘及规划部', alias: ['史观部'], meaning: 'Site-CN-21 下属部门，负责观察、绘测、规划历史进程——设定中的「调度器」。' },
  { term: '泐蚀', alias: [], meaning: '现实结构被侵蚀、时间链断裂、历史记录被抹去的现象（见 SCP-CN-4128）。' },
  { term: '世界线', alias: ['故事碎片'], meaning: 'SCP-CN-4128 语境下的宇宙分支称法；断裂后称故事碎片。' },
  { term: '空泡', alias: ['节点矩阵', '语义流'], meaning: 'SCP-CN-3000 语境：宇宙为彼此隔离的空泡，靠节点矩阵与语义流互联。' }
];

// 与既定体系口径冲突的常见写法
const DRIFT_TERMS = [
  { pattern: /多元宇宙意志|时间线之神|宇宙意志|世界意志/g, hint: '素材库的体系是度量式的，没有拟人化的「意志」；建议改为部门/程序/指标等制度性主语。' },
  { pattern: /杀死(进程|时间线|世界线)|关闭(时间线|世界线)|删除(时间线|世界线)/g, hint: '既定体系里终止＝分离(系数→1.0)＋归档＋到期删除记录，不是「关闭」。伤亡来自进程紊乱，不是被处决。' },
  { pattern: /平行宇宙|平行世界/g, hint: '素材库首选「历史进程／世界线」；「平行宇宙」是外来语，用于通俗解释可以，用于术语定义会偏离口径。' },
  { pattern: /复制(出)?(一个)?世界|世界(的)?副本/g, hint: '分叉不是复制粘贴：三事件准则要求偏差被逐步放大到「概念不可翻译」，建议改写为偏差事件的累积。' }
];

function findAll(text, re) {
  const out = [];
  let m;
  const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
  while ((m = r.exec(text)) !== null) {
    out.push({ match: m[0], index: m.index });
    if (m.index === r.lastIndex) r.lastIndex++;
  }
  return out;
}

const api = {
  version: 1,
  endpoints: {
    glossary: {
      description: '查询「时间线＝进程」既定术语表。不带参数返回全部词条；带 term 做包含匹配。',
      params: { term: 'string（可选）' },
      returns: [
        '{ok:true, count:number, entries:[{term,alias:string[],meaning}]}',
        '{ok:true, count:0, entries:[], note:"no match，可改用不带 term 的调用查看全表"}',
        '{ok:false, error:"invalid_params"}'
      ]
    },
    check_terms: {
      description: '把一段草稿贴进来，按既定体系做术语与口径体检：列出冲突写法、偏离系数越界、以及终止描写缺少三事件依据之处。不修改原文，只给 findings。',
      params: { text: 'string（必填，草稿正文）' },
      returns: [
        '{ok:true, checked_chars:number, findings:[{level:"warn"|"info", rule:string, match?:string, index?:number, hint:string}], summary:string}',
        '{ok:false, error:"invalid_params"}'
      ]
    }
  },

  handle(action, params) {
    const p = params || {};

    if (action === 'glossary') {
      if (p.term != null && typeof p.term !== 'string') return { ok: false, error: 'invalid_params' };
      if (!p.term) return { ok: true, count: GLOSSARY.length, entries: GLOSSARY };
      const q = p.term.trim();
      const hits = GLOSSARY.filter(
        (e) => e.term.includes(q) || e.alias.some((a) => a.includes(q)) || e.meaning.includes(q)
      );
      if (!hits.length) {
        return { ok: true, count: 0, entries: [], note: 'no match，可改用不带 term 的调用查看全表' };
      }
      return { ok: true, count: hits.length, entries: hits };
    }

    if (action === 'check_terms') {
      if (typeof p.text !== 'string' || !p.text.trim()) return { ok: false, error: 'invalid_params' };
      const text = p.text;
      const findings = [];

      for (const d of DRIFT_TERMS) {
        for (const hit of findAll(text, d.pattern)) {
          findings.push({ level: 'warn', rule: 'drift_term', match: hit.match, index: hit.index, hint: d.hint });
        }
      }

      // 偏离系数数值越界检查
      const coefRe = /偏离(?:系数|指数)[^。\n]{0,40}?(\d+(?:\.\d+)?)/g;
      let m;
      while ((m = coefRe.exec(text)) !== null) {
        const v = parseFloat(m[1]);
        if (Number.isNaN(v)) continue;
        if (v > 1) {
          findings.push({
            level: 'warn', rule: 'coef_out_of_range', match: m[0], index: m.index,
            hint: '偏离系数上限为 1.0；超过 1.0 即「最终分离」，此后该进程不可被 H-001 观测、相关概念也失去名称（朱君定律）。'
          });
        } else if (v > 0.5 && !/不可逆偏差|最终分离/.test(text)) {
          findings.push({
            level: 'info', rule: 'coef_without_event', match: m[0], index: m.index,
            hint: '系数已过 0.5 却未出现「不可逆偏差事件」依据；按三事件准则，此处应有具体事件支撑。'
          });
        }
      }

      // 终止描写缺少三事件依据
      if (/(进程|时间线|世界线)[^。\n]{0,20}(终止|终结|结束)|终止[^。\n]{0,10}(进程|时间线)/.test(text)) {
        if (!/最初偏差|不可逆偏差|最终分离|朱君定律/.test(text)) {
          findings.push({
            level: 'info', rule: 'termination_without_events',
            hint: '出现进程终止，但全文未提及三事件准则或朱君定律；既定体系要求终止有可判定的偏差事件作为依据。'
          });
        }
      }

      const warns = findings.filter((f) => f.level === 'warn').length;
      const infos = findings.length - warns;
      const summary = findings.length
        ? `共 ${findings.length} 条：${warns} warn / ${infos} info。warn 多为术语口径冲突，info 为可选的严谨性提示。`
        : '未发现与既定体系冲突的写法。';

      return { ok: true, checked_chars: text.length, findings, summary };
    }

    return { ok: false, error: 'unknown_action' };
  }
};

export const version = api.version;
export const endpoints = api.endpoints;
export const handle = api.handle;
export default api;
