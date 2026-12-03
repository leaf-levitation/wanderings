// 素材区策略扩展：SCP 短稿的机械格式检查（check_format）与判断性评审（evaluate_draft）。
// 运行时：Node worker_threads，CJS；只能通过 ctx 读 selected/，不接触 library。
'use strict';

const VERSION = '1.0.0';

const CORE_CLASSES = ['Safe', 'Euclid', 'Keter'];
const EXTENDED_CLASSES = [
  'Thaumiel',
  'Neutralized',
  'Explained',
  'Pending',
  'Apollyon',
  'Necropsar',
  'Directio',
  'Secret',
  'GIF',
];
const ALL_CLASSES = [...CORE_CLASSES, ...EXTENDED_CLASSES];

const FIELD_LABELS = {
  itemNumber: ['项目编号', '项目编号（已归档）'],
  class: ['项目等级', '项目分级'],
  containment: ['特殊收容措施', '收容措施'],
  description: ['描述'],
};
const FIELD_ORDER = ['itemNumber', 'class', 'containment', 'description'];
const FIELD_CN = {
  itemNumber: '项目编号',
  class: '项目等级',
  containment: '特殊收容措施',
  description: '描述',
};

const REFERENCE = {
  sample: 'library/ 精品原创 SCP 归档 135 篇，131 篇可解析正文；95 篇四字段齐全，93 篇顺序一致',
  classCounts: {
    Euclid: 33,
    Keter: 18,
    Safe: 17,
    Thaumiel: 10,
    Neutralized: 3,
    Pending: 3,
    Necropsar: 4,
    'Directio/Secret/GIF': 3,
  },
  fieldPresence: {
    项目编号: '115/131',
    项目等级: '98/131',
    特殊收容措施: '120/131',
    描述: '125/131',
    附录: '88/131',
  },
  guide: 'selected/scp-format-guide.md',
};

function plain(s) {
  return String(s)
    .replace(/\r\n?/g, '\n')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/\*\*/g, '')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
    .replace(/`/g, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/[ \t]+$/gm, '');
}

function normalizeNumberValue(v) {
  return String(v || '')
    .replace(/\*\*/g, '')
    .replace(/[。；;，,].*$/, '')
    .trim();
}

function normalizeClassValue(v) {
  return String(v || '')
    .replace(/\*\*/g, '')
    .replace(/[。；;].*$/, '')
    .replace(/[（(][^）)]*[）)]/g, ' ')
    .trim();
}

function classTokens(v) {
  return normalizeClassValue(v)
    .split(/[\s/、,，+]+/)
    .map((x) => x.replace(/[^A-Za-z]/g, ''))
    .filter(Boolean);
}

function countText(s) {
  const p = plain(s);
  const noWhitespace = p.replace(/\s+/g, '');
  const cjk = (p.match(/[\u3400-\u9fff]/g) || []).length;
  const latinWords = (p.match(/[A-Za-z]+(?:[-'][A-Za-z]+)*/g) || []).length;
  return {
    /** 去掉空白与 Markdown 标记后的字符数；中文“500字”按这个口径最稳妥。 */
    count: noWhitespace.length,
    cjk,
    latinWords,
    within500: noWhitespace.length <= 500,
  };
}

function findFields(text) {
  const found = {};
  for (const key of FIELD_ORDER) {
    const labels = FIELD_LABELS[key].map(escapeRe).join('|');
    const re = new RegExp('(?:^|\\n)[ \\t]*(?:' + labels + ')[ \\t]*[：:]', 'gm');
    const m = re.exec(text);
    if (m) {
      const lineStart = text[m.index] === '\n' ? m.index + 1 : m.index;
      const lineEnd = text.indexOf('\n', lineStart);
      found[key] = {
        index: lineStart,
        line: text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd).trim(),
        valueStart: m.index + m[0].length,
      };
    }
  }
  return found;
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function pickValue(text, field) {
  if (!field) return '';
  const end = text.indexOf('\n', field.valueStart);
  return text.slice(field.valueStart, end < 0 ? text.length : end).trim();
}

function checkFormat(draft) {
  const raw = String(draft);
  const p = plain(raw);
  const fields = findFields(p);
  const issues = [];

  const present = FIELD_ORDER.filter((k) => fields[k]);
  const missing = FIELD_ORDER.filter((k) => !fields[k]);
  for (const k of missing) {
    issues.push({
      level: 'error',
      code: 'missing_field',
      field: FIELD_CN[k],
      message: `缺少「${FIELD_CN[k]}」字段。`,
    });
  }

  const actualOrder = present.slice().sort((a, b) => fields[a].index - fields[b].index).map((k) => FIELD_CN[k]);
  const expectedOrder = FIELD_ORDER.filter((k) => fields[k]).map((k) => FIELD_CN[k]);
  const orderCorrect = missing.length > 0 ? false : actualOrder.join('>') === expectedOrder.join('>');
  if (missing.length === 0 && !orderCorrect) {
    issues.push({
      level: 'error',
      code: 'field_order',
      message: `字段顺序应为 项目编号 → 项目等级 → 特殊收容措施 → 描述；当前为 ${actualOrder.join(' → ')}。`,
    });
  }

  // 编号
  const numberValue = normalizeNumberValue(pickValue(p, fields.itemNumber));
  let numberFormatOk = false;
  if (fields.itemNumber) {
    numberFormatOk = /^SCP-(?:CN-)?\d{1,4}(?:-[A-Za-z]{1,4})?$/.test(numberValue);
    const placeholder = /X{2,}|[?？]|待分配|待定|TODO|#|█/i.test(numberValue);
    if (!numberValue) {
      issues.push({ level: 'error', code: 'empty_item_number', field: '项目编号', message: '项目编号为空。' });
    } else if (placeholder) {
      issues.push({
        level: 'error',
        code: 'placeholder_item_number',
        field: '项目编号',
        message: `项目编号仍是占位符（${numberValue}）；交稿前需换成具体编号。`,
      });
    } else if (!numberFormatOk) {
      issues.push({
        level: 'warn',
        code: 'item_number_shape',
        field: '项目编号',
        message: `项目编号「${numberValue}」不是常见的 SCP-CN-XXX / SCP-XXX 形式，请确认。`,
      });
    }
  }

  // 等级
  const classValue = normalizeClassValue(pickValue(p, fields.class));
  const tokens = classTokens(classValue);
  const unknownTokens = tokens.filter((t) => !ALL_CLASSES.some((c) => c.toLowerCase() === t.toLowerCase()));
  let classTier = 'unknown';
  let classKnown = false;
  if (fields.class) {
    if (!classValue) {
      issues.push({ level: 'error', code: 'empty_class', field: '项目等级', message: '项目等级为空。' });
    } else if (tokens.length === 0 || unknownTokens.length > 0) {
      issues.push({
        level: 'error',
        code: 'unknown_class',
        field: '项目等级',
        message: `无法识别等级「${classValue}」。短稿建议使用 Safe / Euclid / Keter；本库也见 Thaumiel / Neutralized / Explained / Pending。`,
      });
    } else {
      classKnown = true;
      const allCore = tokens.every((t) => CORE_CLASSES.some((c) => c.toLowerCase() === t.toLowerCase()));
      classTier = allCore ? 'core' : 'extended';
      if (!allCore) {
        issues.push({
          level: 'warn',
          code: 'extended_class',
          field: '项目等级',
          message: `使用了核心三级之外的等级「${classValue}」；请确保收容措施与设定能支撑它。`,
        });
      }
    }
  }

  // 收容措施
  let containmentLength = 0;
  if (fields.containment) {
    const start = fields.containment.valueStart;
    const end = fields.description ? fields.description.index : p.length;
    containmentLength = p.slice(start, end).replace(/\s+/g, '').length;
    const minContainment = /Neutralized/i.test(classValue) ? 4 : 12;
    if (containmentLength < minContainment) {
      issues.push({
        level: 'error',
        code: 'containment_too_short',
        field: '特殊收容措施',
        message: '收容措施过短，至少写清“谁/在哪里/怎么做”。',
      });
    } else if (containmentLength > 260) {
      issues.push({
        level: 'warn',
        code: 'containment_too_long',
        field: '特殊收容措施',
        message: `收容措施 ${containmentLength} 字，占 500 字上限的比例偏高；短稿建议 40–180 字。`,
      });
    }
    if (!/(应|须|禁止|仅限|允许|不得|需|由.+负责|收容于|储存于|存放于)/.test(p.slice(start, end))) {
      issues.push({
        level: 'warn',
        code: 'containment_not_operational',
        field: '特殊收容措施',
        message: '收容措施缺少“应/须/禁止/收容于”等操作性措辞，读起来可能像说明而非规程。',
      });
    }
  }

  // 描述
  let descriptionLead = '';
  let firstPerson = 0;
  let emotional = 0;
  if (fields.description) {
    const start = fields.description.valueStart;
    const end = p.length;
    const desc = p.slice(start, end);
    descriptionLead = desc.trim().slice(0, 80);
    if (!/^\s*SCP-(?:CN-)?\d+[^。]{0,60}(是|指|为|系)/.test(descriptionLead)) {
      issues.push({
        level: 'warn',
        code: 'description_lead',
        field: '描述',
        message: '描述首句最好用「SCP-CN-XXX 是/指……」直接定义项目。',
      });
    }
    firstPerson = (desc.match(/我/g) || []).length;
    if (firstPerson > 0) {
      issues.push({
        level: 'warn',
        code: 'first_person',
        field: '描述',
        message: `描述中出现 ${firstPerson} 处「我」；正文应去个人化，角色台词请放进附录/引文。`,
      });
    }
    emotional = (desc.match(/非常|十分|极其|超级|恐怖|可怕|惊悚|毛骨悚然|令人震惊/g) || []).length;
    if (emotional > 0) {
      issues.push({
        level: 'warn',
        code: 'emotional_wording',
        field: '描述',
        message: `描述中出现 ${emotional} 处情绪化形容词；基金会腔倾向用事实与措施制造效果。`,
      });
    }
  }

  const counts = countText(raw);
  if (!counts.within500) {
    issues.push({
      level: 'error',
      code: 'over_500',
      field: '全文',
      message: `去空白字符数 ${counts.count}，超过 500；需要删减 ${counts.count - 500} 字。`,
    });
  }

  const hasAppendix = /(附录|采访记录|实验记录|事故报告|回收记录)/.test(p);
  if (!hasAppendix) {
    issues.push({
      level: 'info',
      code: 'no_appendix',
      field: '附录',
      message: '未使用附录；500 字短稿可以不加，若加建议只加 2–4 行。',
    });
  }

  const hasRedaction = /█|\[数据删除\]|\[已编辑\]/.test(p);
  if (!hasRedaction) {
    issues.push({
      level: 'info',
      code: 'no_redaction',
      field: '全文',
      message: '未使用 ██ / [数据删除] / [已编辑]；可选，但 1–3 处能增强档案感。',
    });
  }

  const errors = issues.filter((i) => i.level === 'error').length;
  const warns = issues.filter((i) => i.level === 'warn').length;

  return {
    ok: true,
    charCount: counts,
    within500: counts.within500,
    fields: FIELD_ORDER.map((k) => ({
      name: FIELD_CN[k],
      present: !!fields[k],
      order: fields[k] ? fields[k].index : null,
      line: fields[k] ? fields[k].line : null,
    })),
    order: { correct: orderCorrect, actual: actualOrder, expected: expectedOrder },
    itemNumber: numberValue || null,
    itemNumberFormatOk: numberFormatOk,
    classValue: classValue || null,
    classKnown,
    classTier,
    containmentLength,
    descriptionLead,
    issues,
    verdictHint: errors > 0 ? 'needs_fix' : warns > 0 ? 'check_details' : 'likely_pass',
    reference: REFERENCE,
  };
}

module.exports = {
  version: VERSION,
  endpoints: {
    check_format: {
      description:
        '机械检查 SCP 短稿：四字段是否齐全/顺序、编号是否占位、等级是否合法、去空白字符数是否 ≤500、收容措施长度、描述首句、第一人称/情绪化措辞等。纯代码判定，不阻塞、不叫停。',
      params: {
        draft: 'string，必填：整篇草稿（Markdown 或纯文本均可）。',
      },
      returns: {
        ok: true,
        'charCount.count': 'number：去空白且去 Markdown 标记后的字符数（500 字口径）',
        'charCount.cjk': 'number：汉字数',
        within500: 'boolean',
        fields: 'Array<{name,present,order,line}>',
        order: '{correct,actual,expected}',
        itemNumber: 'string|null',
        classValue: 'string|null',
        classKnown: 'boolean',
        classTier: "'core'|'extended'|'unknown'",
        containmentLength: 'number',
        issues: "Array<{level:'error'|'warn'|'info',code,field?,message}>",
        verdictHint: "'needs_fix'|'check_details'|'likely_pass'",
        reference: 'object：本库统计与 guide 路径',
      },
      otherReturns: {
        "ok:false,error:'invalid_params'": 'draft 缺失或不是字符串',
        "ok:false,error:'empty_draft'": 'draft 为空/仅空白',
      },
      judgment: false,
    },

    evaluate_draft: {
      description:
        '判断性 CI：把整篇 SCP 草稿提交素材区，由素材区对照 selected/ 中的格式规范与示例，给出是否贴合素材的裁定、评分与逐条修改意见。调用后工作区会阻塞让位；裁定以新的用户输入返回（内容即 mat-to-ws 交接正文，含 JSON 代码块）。',
      params: {
        draft: 'string，必填：整篇草稿。',
      },
      returns: {
        'verdict:pass': '格式与内容均可提交；最多 2 个 minor，总分 ≥20/25。',
        'verdict:revise': '四字段齐全且 ≤500 字，但存在 blocking/major 问题，需要按 requiredFixes 修改。',
        'verdict:rewrite': '缺字段、等级非法、字数 >600、或全文不是 SCP 档案，需要重写。',
        'JSON 字段': {
          verdict: "'pass'|'revise'|'rewrite'",
          charCount: 'number：素材区复核后的去空白字符数',
          scores: '{format,containment,description,tone,consistency,materialFit} 各 0–5',
          total: 'number，满分 30',
          issues: "Array<{severity:'blocking'|'major'|'minor',field,quote,problem,fix}>",
          requiredFixes: 'string[]，按优先级排列；pass 时为空数组',
          kept: 'string[]，做得好的地方（避免改稿时误删）',
          note: 'string，一段整体判断',
        },
      },
      otherReturns: {
        'draft 缺失/为空': "仍返回 verdict:'rewrite'，issue 为 missing_draft；不叫停。",
        'draft 明显抄袭素材库原文': "verdict:'rewrite'，issue 为 plagiarism；不叫停。",
      },
      judgment: true,
    },
  },

  handle(action, params, ctx) {
    if (action === 'check_format') {
      const draft = params && params.draft;
      if (typeof draft !== 'string') return { ok: false, error: 'invalid_params' };
      if (!draft.trim()) return { ok: false, error: 'empty_draft' };
      return checkFormat(draft);
    }

    // evaluate_draft 由 harness 的 judgment 机制直接派发，不会进入 handle。
    if (action === 'evaluate_draft') {
      return {
        ok: false,
        error: 'judgment_endpoint_requires_dispatch',
        message: 'evaluate_draft 是判断性端点，应由素材区亲自裁定。',
      };
    }

    return { ok: false, error: 'unknown_action', available: ['check_format', 'evaluate_draft'] };
  },
};
