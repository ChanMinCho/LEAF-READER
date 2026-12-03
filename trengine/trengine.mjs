// 리프 자체 번역 엔진 — 영어 → 한국어 (외부 API·AI 없음)
// 순서: ① 정답지 문장 통째 → ② 짧은 말·관용구(PHRASE) → ③ 어순 규칙 → ④ 문체(plain -다 / casual -어 / polite -요)
import { josa, J, aeo, past, stemOf, addJong, split, isHangul, honorific } from './hangul.mjs';
import { PRON, POSS, DET, NUM, VERB, ADJ, ADJ_BASES, ADJ_AS_STATE, NOUN, ADV, PREP, WH, PHRASE, DOMAIN_SENSE, MED_WORDS, PHRASAL, NAME, CHUNK, UNITS, TECH_MARK, TECH_VERB, TECH_NOUN, TECH_ADJ, CASE_FIX } from './core.mjs';
// 덩어리 표현을 DET·ADV 에 '_' 키로 넣는다
const CHUNK_KEYS = Object.keys(CHUNK).sort((a, b) => b.split(' ').length - a.split(' ').length);
const ATTR_N = new Set(['timeout', 'request', 'duration', 'reason', 'log', 'type', 'list', 'setting', 'settings', 'option', 'options', 'summary', 'status', 'result', 'results', 'history', 'period', 'mode', 'tool', 'form', 'limit', 'size', 'id', 'level', 'message', 'error', 'detail', 'details', 'info', 'preference', 'preferences', 'queue', 'rule', 'filter', 'template', 'count', 'expiry', 'target', 'data', 'flag', 'notice', 'warning', 'permission', 'right', 'rights', 'policy', 'page', 'button', 'menu', 'box', 'field', 'link']);   // 동사+이 명사 두 낱말 꼬리표는 수식(block reason → 차단 이유, search results → 검색 결과)
const LABEL_VERB = new Set(['draw', 'copy', 'get', 'see', 'mark', 'browse', 'display', 'enable', 'disable', 'show', 'hide', 'add', 'remove', 'select', 'change', 'move', 'open', 'close', 'set', 'reset', 'clear', 'find', 'view', 'load', 'run', 'play', 'print', 'send', 'sort', 'export', 'import', 'create', 'delete', 'rename', 'save', 'check', 'download', 'duplicate', 'edit', 'increase', 'join', 'preview', 'share', 'turn', 'update', 'use', 'insert', 'restore', 'choose', 'discard', 'protect', 'encrypt', 'scan', 'split', 'replace', 'archive', 'report', 'request', 'search', 'stop', 'upload', 'visit', 'count', 'deselect', 'write', 'rate', 'unblock', 'minimize', 'maximize']);   // type 은 명사(유형) 뜻이 섞여 뺌   // scripts/mine_label_verbs.mjs 결과(학습분 다수결)
const CHUNK_NOUN_RE = new RegExp('\\b(' + Object.keys(CHUNK).filter(k => CHUNK[k].noun && k.includes(' ')).sort((a, b) => b.length - a.length).map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')\\b', 'g');
for (const [k, v] of Object.entries(CHUNK)) { const t = k.replace(/ /g, '_'); if (v.det) DET[t] = v.det; if (v.adv) ADV[t] = v.adv; if (v.prep) PREP[t] = { p: v.prep }; if (v.noun) NOUN[t] = v.noun; if (v.verb) { VERB[t] = { b: v.verb }; TECH_VERB[t] = v.verb; } }
import { loadVulgar, vSense, vLemma, docVulgar, sentVulgar } from './profanity.mjs';

const STYLE = { plain: 0, casual: 1, polite: 2 };
let WIKI = { d: {}, f: {} }, MEMORY = new Map(), TEMPLATES = new Map(), UI_MEM = new Map();
let CAPS = new Set(), ACRS = new Map(), CUR_RAW = '';
const BTN_KO = { ok: '확인', cancel: '취소', yes: '예', no: '아니요', next: '다음', back: '뒤로', finish: '마침', close: '닫기', continue: '계속', apply: '적용', done: '완료', submit: '제출', browse: '찾아보기', retry: '다시 시도', skip: '건너뛰기', accept: '수락', agree: '동의', save: '저장', open: '열기', delete: '삭제', install: '설치', send: '보내기', search: '검색', start: '시작', stop: '중지', update: '업데이트', upload: '업로드', download: '다운로드', share: '공유', edit: '편집', add: '추가', remove: '제거', refresh: '새로 고침', reset: '초기화', login: '로그인', logout: '로그아웃', confirm: '확인', create: '만들기', copy: '복사', paste: '붙여넣기', print: '인쇄', help: '도움말' };
let DOC_TECH = false, SENT_TECH = false, TECHN = {};
let DOC_MED = false, SENT_MED = false, DOC_VULG = false, SENT_VULG = false;
const medCount = text => (text.toLowerCase().match(/[a-z]+/g) || []).filter(w => MED_WORDS.has(w)).length;
const sgEn = w => /ies$/.test(w) ? w.slice(0, -3) + 'y' : /(ss|sh|ch|x)es$/.test(w) ? w.slice(0, -2) : /[^s]s$/.test(w) ? w.slice(0, -1) : w;
const techCount = text => (text.toLowerCase().match(/[a-z]+/g) || []).filter(w => TECH_MARK.has(w) || TECH_MARK.has(sgEn(w))).length;
export function setContext(docText = '') { DOC_TECH = techCount(docText.slice(0, 50000)) >= 3; DOC_MED = medCount(docText.slice(0, 50000)) >= 3; DOC_VULG = !DOC_MED && docVulgar(docText, hasPlain); }   // 문서 전체에 의학 말이 여럿이면 의학 문서
// 자막 학습 이름 끝 음절 복원: 영어 끝(lo·ro·do·na·ya·la·ra·ai·ei·oi)에 맞는 한글 음절이 없으면 붙인다. 음절 수·첫 초성·모음 대응으로 의역을 거른다
const HJ = ch => { const c = ch.charCodeAt(0) - 0xac00; return c < 0 || c >= 11172 ? null : { cho: Math.floor(c / 588), jung: Math.floor((c % 588) / 28), jong: c % 28 }; };
const FCHO = { a: [11], e: [11], i: [11], o: [11], u: [11], y: [11], w: [11], h: [18, 11], b: [7, 8], c: [15, 0, 9, 14, 10], d: [3, 4, 12], f: [17], g: [0, 12, 1], j: [12, 18, 11, 13], k: [15, 0, 1], l: [5], m: [6], n: [2], p: [17, 8], q: [15, 0], r: [5], s: [9, 10, 12, 14], t: [16, 4, 3, 14], v: [7, 17], x: [9, 12], z: [12, 13, 9] };
const NAME_END = [[/[lr]o$/, '로', [8]], [/do$/, '도', [8]], [/na$/, '나', [0, 2]], [/ya$/, '야', [0, 2]], [/[aeo]i$/, '이', [20]], [/[lr]a$/, '라', [0, 2]]];
function fixName(w, k) {
  if (!/^[a-z]+$/.test(w) || !/^[가-힣]+$/.test(k)) return null; const last = HJ(k.slice(-1)), first = HJ(k[0]);
  if (!FCHO[w[0]] || !FCHO[w[0]].includes(first.cho) || k.slice(-1) === '스') return null;
  for (const [re, syl, js] of NAME_END) { if (!re.test(w)) continue; if (js.includes(last.jung) || k.slice(-1) === syl) return null;
    if (syl === '이') { const need = { a: [0], e: [5], o: [8] }[w.slice(-2, -1)]; if (!need || !need.includes(last.jung) || last.jong) return null; }
    else { const vg = w.match(/[aeiouy]+/g) || []; const v2 = (vg[vg.length - 2] || '').slice(-1); const OK = { a: [0, 1, 5], e: [5, 1, 20, 4], i: [20, 0, 5], o: [8, 4], u: [13, 4, 18], y: [20, 0] }[v2] || []; if (!last.jong && last.jung !== 18 && !OK.includes(last.jung)) return null; }
    const m = (w.match(/[aeiouy]+/g) || []).length, kk = k + syl, sy = [...kk].filter(ch => { const h = HJ(ch); return !(h.jung === 18 && h.jong === 0); }).length;
    return sy < m || sy > m + 1 ? null : kk; }
  return null;
}
export function load({ dict, memory, vulgar, templates, tech } = {}) {
  if (dict) WIKI = dict;
  if (dict) for (const [w, e] of Object.entries(dict.d)) { if (e.g && e.n && typeof e.n[0] === 'string') { const f = fixName(w, e.n[0]); if (f) e.n = [f, ...e.n.slice(1)]; } }   // 자막 학습 이름이 조사 떼기에 끝 음절을 잃은 것 복원(엘레 → 엘레나)
  if (dict) for (const [w, e] of Object.entries(dict.d)) {   // 사전 부사 뜻(r)을 ADV 에: -ly 이거나 부사 뜻만 있는 낱말(loudly → 크게)
    if (ADV[w] || !e.r || !/^[a-z]{3,}$/.test(w) || FUNC.has(w) || PREP[w] || PRON[w]) continue;
    if (!/ly$/.test(w) && (e.n || e.v || e.a)) continue;
    const r = String(e.r[0]).replace(/\s*\(.*?\)\s*/g, '').replace(/[,;].*$/, '').trim(); if (r && /^[가-힣 ]+$/.test(r) && r.length <= 8) ADV[w] = r;
  }
  if (dict) for (const [w, e] of Object.entries(dict.d)) {   // 형용사에서 -ly 부사 만들기(successful → successfully 성공적으로). 사전에 없는 -ly 낱말이 소리 없이 지워지던 것
    if (!e.a || !/^[a-z]{3,}$/.test(w) || FUNC.has(w)) continue;
    const ly = /ic$/.test(w) ? w + 'ally' : /le$/.test(w) && w.length > 4 ? w.slice(0, -1) + 'y' : /y$/.test(w) && !/[aeiou]y$/.test(w) ? w.slice(0, -1) + 'ily' : /ll$/.test(w) ? w + 'y' : w + 'ly';
    if (ADV[ly] || dict.d[ly] || ly === w) continue;
    const a0 = String(e.a[0]).replace(/\([^)]*\)/g, '').trim(); if (!/^[가-힣]+$/.test(a0) || a0.length > 6) continue;
    const r = /적$/.test(a0) ? a0 + '으로' : null;
    if (r) ADV[ly] = r;
  }
  if (tech) TECHN = tech;
  if (memory) { MEMORY = new Map(); UI_MEM = new Map(); }
  if (templates) TEMPLATES = new Map(templates);
  if (vulgar) loadVulgar(vulgar);
  // 정답지: [en, ko](모든 문체 같음) 또는 { en, plain, casual, polite }
  if (memory) for (const m of memory) { if (m.cat === 'ui') { UI_MEM.set(memKey(m.en), m.plain || m.casual || m.polite); continue; } const [en, v] = Array.isArray(m) ? [m[0], [m[1], m[1], m[1]]] : [m.en, [m.plain, m.casual, m.polite]]; MEMORY.set(norm(en), v); const k2 = memKey(en); const old = MEMORY.get(k2); MEMORY.set(k2, old ? old.map((x, j) => x || v[j]) : v); }
}
const memKey = s => '§' + tokens(s).filter(x => !/[.,]/.test(x)).join(' ');            // 줄임꼴·대소문자·쉼표를 무시한 기억 열쇠
const norm = s => s.toLowerCase().replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').replace(/^\s+|[\s.!?]+$/g, '');

// ---------- 축약 풀기 ----------
const CONTR = [[/\b(it|he|she|that|there|this)'s been\b/g, '$1 has been'],[/\b(i|you|we|they)'ve gotta\b/g, '$1 have to'], [/\b(he|she|it)'s gotta\b/g, '$1 has to'],[/\bcan't\b/g, 'can not'], [/\bwon't\b/g, 'will not'], [/\bshan't\b/g, 'shall not'], [/n't\b/g, ' not'], [/'m\b/g, ' am'], [/'re\b/g, ' are'],
  [/'ll\b/g, ' will'], [/'ve\b/g, ' have'], [/'d (?=been\b|better\b|[a-z]+ed\b|gone\b|done\b|seen\b|forgotten\b|never [a-z]+ed\b)/g, ' had '], [/\bhad better\b/g, 'hadbetter'], [/'d\b/g, ' would'], [/\bgonna\b/g, 'going to'], [/\bwanna\b/g, 'want to'], [/\bgotta\b/g, 'have to'],
  [/\blet's\b/g, 'let us'], [/\bwould (you|he|she|they|we) like\b/g, 'do $1 want'], [/\bwould like\b/g, 'want'], [/\b(have|has|had) got\b/g, '$1'], [/\b(have|has) no idea\b/g, 'do not know'], [/\bno longer\b/g, 'not anymore'], [/\ball right\b/g, 'alright'], [/\bhad no idea\b/g, 'did not know'], [/\s+or not(?=[\s.?!]*$)/g, ''], [/\b(?:am|is|are) (not )?able to\b/g, 'can $1'], [/\b(?:was|were) (not )?able to\b/g, 'could $1'], [/\bwill (not )?be able to\b/g, 'can $1'], [/\bno one\b/g, 'nobody'], [/\bin order to\b/g, 'to'], [/\bany ?more\b/g, 'anymore'], [/\b(it|that|what|there|he|she|who|where|how)'s\b/g, '$1 is'], [/\bcannot\b/g, 'can not']];
function tokens(s) {
  let t = s.toLowerCase().replace(/[‘’]/g, "'");
  for (const [re, r] of CONTR) t = t.replace(re, r);
  t = t.replace(/([a-z])'s\b(?=\s+(?:[a-z]+ing|not|a|an|the|so|very|too|going|been|here|there|no|my|your|his|her|our|their)\b)/g, '$1 is').replace(/([a-z])'s\b/g, '$1 _s').replace(/s'(?=\s)/g, 's _s');
  t = t.replace(/\b(\d{1,2}):(\d{2})\s*(a\.?m\.?|p\.?m\.?)?/gi, (m0, h, mm, ap) => `${h}h${mm}${ap ? (/p/i.test(ap) ? 'pm' : 'am') : ''}`);
  let tk = t.replace(/o'clock/g, 'oclock').match(/_s\b|\d+h\d+(?:am|pm)?|[a-z]+(?:-[a-z]+)*|\d+|[?!.,]/g) || [];
  for (let k = 0; k < tk.length; k++) if (tk[k] === '_s' && tk[k + 1] && !/^[?!.,]$/.test(tk[k + 1]) && WIKI.d && (CAPS.has(tk[k + 1]) || PRON[tk[k + 1]] && !POSS[tk[k + 1]]) || tk[k] === '_s' && tk[k + 1] && !/^[?!.,]$/.test(tk[k + 1]) && WIKI.d && !nounKo(tk[k + 1]) && !adjBase(tk[k + 1]) && !(DET[tk[k + 1]] !== undefined) && !['own', 'favorite', 'favourite', 'new', 'old', 'first', 'last', 'best'].includes(tk[k + 1])) tk[k] = 'is';
  // 덩어리 표현 잇기: a lot of → a_lot_of
  for (const k of CHUNK_KEYS) {
    const ks = k.split(' ');
    for (let i = 0; i + ks.length <= tk.length; i++) if (ks.every((w, j) => tk[i + j] === w)) tk.splice(i, ks.length, ks.join('_'));
  }
  return tk;
}

// ---------- 사전 찾기 ----------
function lemma(w) {
  const wd = WIKI.d[w]; if (VERB[w] || NOUN[w] || ADJ[w] || ADV[w] || PRON[w] || wd && (wd.n || wd.v || wd.a || wd.p || wd.r)) return w;
  if (WIKI.f[w] && (VERB[WIKI.f[w]] || NOUN[WIKI.f[w]] || ADJ[WIKI.f[w]] || WIKI.d[WIKI.f[w]]?.v || WIKI.d[WIKI.f[w]]?.n) && WIKI.f[w][0] === w[0]) return WIKI.f[w];
  for (const [suf, rep] of [['ies', 'y'], ['es', ''], ['s', ''], ['ied', 'y'], ['ed', ''], ['ed', 'e'], ['ing', ''], ['ing', 'e']]) {
    if (w.endsWith(suf) && w.length > suf.length + 2 && !(suf === 'es' && !/(s|x|z|ch|sh|o)es$/.test(w))) { const b = w.slice(0, -suf.length) + rep; if (VERB[b] || NOUN[b] || WIKI.d[b]) return b; }
  }
  if (/(.)\1(ed|ing)$/.test(w)) { const b = w.replace(/(.)\1(ed|ing)$/, '$1'); if (VERB[b] || WIKI.d[b]) return b; }
  return w;
}
const IRREG_PAST = { went: 'go', came: 'come', ate: 'eat', saw: 'see', knew: 'know', made: 'make', took: 'take', gave: 'give', read_p: 'read', wrote: 'write', spoke: 'speak',
  said: 'say', told: 'tell', thought: 'think', ran: 'run', sat: 'sit', stood: 'stand', found: 'find', lost: 'lose', forgot: 'forget', felt: 'feel', heard: 'hear', met: 'meet',
  left: 'leave', began: 'begin', tried: 'try', died: 'die', won: 'win', fought: 'fight', got: 'get', became: 'become', swam: 'swim', sang: 'sing', sent: 'send', brought: 'bring',
  paid: 'pay', bought: 'buy', sold: 'sell', slept: 'sleep', drank: 'drink', taught: 'teach', put_p: 'put', kept: 'keep', held: 'hold', caught: 'catch', threw: 'throw', broke: 'break',
  built: 'build', chose: 'choose', meant: 'mean', woke: 'wake', wore: 'wear', did: 'do', had: 'have', hid: 'hide', understood: 'understand', forgave: 'forgive', rose: 'rise', fell: 'fall', grew: 'grow', froze: 'freeze', shook: 'shake', tore: 'tear', sank: 'sink', spun: 'spin', shrank: 'shrink' };
for (const [k, v] of Object.entries({ flew: 'fly', drove: 'drive', rode: 'ride', drew: 'draw', blew: 'blow', bent: 'bend', bled: 'bleed', bred: 'breed', dealt: 'deal', dug: 'dig', dreamt: 'dream', fed: 'feed', fled: 'flee', flung: 'fling', forbade: 'forbid', hung: 'hang', laid: 'lay', led: 'lead', lent: 'lend', lit: 'light', overcame: 'overcome', rang: 'ring', sought: 'seek', shot: 'shoot', slid: 'slide', spent: 'spend', sprang: 'spring', stole: 'steal', stuck: 'stick', stung: 'sting', struck: 'strike', swept: 'sweep', swore: 'swear', swung: 'swing', wept: 'weep', withdrew: 'withdraw', crept: 'creep', knelt: 'kneel', leapt: 'leap', fought_: 'fight', ground_: 'grind', strove: 'strive', shone: 'shine', sped: 'speed', spat: 'spit', stank: 'stink', strode: 'stride', wove: 'weave', undertook: 'undertake', mistook: 'mistake', foresaw: 'foresee', overtook: 'overtake', underwent: 'undergo', withheld: 'withhold', upheld: 'uphold', awoke: 'awake', arose: 'arise', bore: 'bear', clung: 'cling', fled_: 'flee', slung: 'sling', sprung_: 'spring', strung: 'string', wrung: 'wring' })) if (!IRREG_PAST[k] && !/_$/.test(k)) IRREG_PAST[k] = v;
const PARTICIPLE = { shown: 'show', chosen_: 'choose', come: 'come', become: 'become', run: 'run', been: 'be', heard: 'hear', had: 'have', made: 'make', built: 'build', sold: 'sell', told: 'tell', found: 'find', left: 'leave', sent: 'send', kept: 'keep', held: 'hold', lost: 'lose', caught: 'catch', bought: 'buy', brought: 'bring', taught: 'teach', paid: 'pay', met: 'meet', heard: 'hear', read: 'read', put: 'put', cut: 'cut', hit: 'hit', stolen: 'steal', hidden: 'hide', born: 'born', gone: 'go', done: 'do', seen: 'see', eaten: 'eat', taken: 'take', given: 'give', written: 'write', spoken: 'speak', known: 'know', broken: 'break', been: 'be', forgotten: 'forget', chosen: 'choose' };
for (const [k, v] of Object.entries({ risen: 'rise', fallen: 'fall', grown: 'grow', drawn: 'draw', frozen: 'freeze', shaken: 'shake', torn: 'tear', sunk: 'sink', shrunk: 'shrink', driven: 'drive', ridden: 'ride', flown: 'fly', thrown: 'throw', worn: 'wear', beaten: 'beat', bitten: 'bite', woken: 'wake', begun: 'begin', sung: 'sing', swum: 'swim', drunk: 'drink', won: 'win', fought: 'fight', thought: 'think', felt: 'feel', slept: 'sleep', understood: 'understand', forgiven: 'forgive', spun: 'spin', gotten: 'get', lain: 'lie', fed: 'feed', meant: 'mean', dealt: 'deal', struck: 'strike', hung: 'hang', shot: 'shoot', spent: 'spend', lent: 'lend', withdrawn: 'withdraw', overtaken: 'overtake', undertaken: 'undertake', mistaken: 'mistake', arisen: 'arise' })) if (!(k in PARTICIPLE)) PARTICIPLE[k] = v;
let VERB_CTX = false;                            // 동사 자리(주어 없는 절)에서만 lives → live
function coreBase(w) {                            // sleeping → sleep, stopped → stop, making → make (핵심 동사표에 있을 때만)
  const m3 = /^(.+?)(ies|es|s)$/.exec(w); if (m3 && !NOUN[w]) for (const b of [m3[1], m3[1] + 'e', m3[1] + 'y']) if (VERB[b] && b.length > 2) return b;
  const m = /^(.+?)(ing|ed)$/.exec(w); if (!m) return null;
  for (const b of [m[1], m[1] + 'e', m[1].replace(/(.)\1$/, '$1'), m[1].replace(/i$/, 'y'), m[1].replace(/y$/, 'ie')]) if (VERB[b]) return b;
  return null;
}
function verbInfo(w) {
  if (SENT_TECH) { const strip = /^(.+?)(ed|ing|s)$/.exec(w); const tcands = strip ? [strip[1], strip[1] + 'e', strip[1].replace(/(.)\1$/, '$1'), strip[1].replace(/i$/, 'y')] : []; const tb = TECH_VERB[w] ? w : tcands.find(x => TECH_VERB[x]) ? tcands.find(x => TECH_VERB[x]) : IRREG_PAST[w] && TECH_VERB[IRREG_PAST[w]] ? IRREG_PAST[w] : PARTICIPLE[w] && TECH_VERB[PARTICIPLE[w]] ? PARTICIPLE[w] : null; if (tb) return { ...(VERB[tb] || {}), refl: undefined, b: TECH_VERB[tb], en: tb, past: tb !== w && (/ed$/.test(w) || !!IRREG_PAST[w] || !!PARTICIPLE[w]) }; }
  const cb = !VERB[w] && !IRREG_PAST[w] && !PARTICIPLE[w] ? coreBase(w) : null;
  if (cb && (/ing$|ed$/.test(w) || VERB_CTX)) return { ...VERB[cb], en: cb, past: /ed$/.test(w) };
  let past = false, base = w;
  if (IRREG_PAST[w]) { base = IRREG_PAST[w]; past = true; }
  else if (PARTICIPLE[w] && !(VERB[w] && PARTICIPLE[w] === w)) { base = PARTICIPLE[w]; past = true; }
  else if (/ed$/.test(w)) { const l = lemma(w); if (l !== w) { base = l; past = true; } }
  else { base = lemma(w); }
  const vb = vLemma(w) || vLemma(base); const vv = vb && (SENT_VULG || !hasPlain(w)) ? vSense(vb, 'v') : null;
  if (vv) return { b: vv, en: base, past: past || /ed$/.test(w) && w !== vb };
  const v = VERB[base];
  if (v) return { ...v, en: base, past };
  const wv = WIKI.d[base]?.v?.[0];
  if (wv && /다$/.test(wv)) return { b: wv, en: base, past };
  const pm = /^(mis|re)([a-z]{3,})$/.exec(w); if (pm) { const r = verbInfo(pm[2]); if (r) return { ...r, b: (pm[1] === 'mis' ? '잘못 ' : '다시 ') + r.b }; }
  return null;
}
function hasPlain(w) {
  const l = lemma(w);
  return !!(DOMAIN_SENSE[w] || VERB[w] || VERB[l] || NOUN[w] || NOUN[l] || ADJ[w] || ADV[w] || PRON[w] || WIKI.d[w] || WIKI.d[l] || IRREG_PAST[w] || PARTICIPLE[w]);
}
// 비속 뜻: 욕설 문맥이면 먼저, 아니면 평범한 뜻이 없을 때만
const vulgFirst = (w, pos) => (SENT_VULG ? vSense(w, pos) : null);
const vulgLast = (w, pos) => (hasPlain(w) ? null : vSense(w, pos));
// 구동사: 동사 뒤 짝말 1–2개를 먹고 뜻을 바꾼다
function phrasal(vi, t, i) {
  if (['wait', 'stay', 'work', 'study', 'walk', 'run', 'sleep', 'talk', 'live', 'cry', 'drive', 'swim', 'play'].includes(vi.en) && t[i] === 'for' && /^(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a|an|half|several|few|many|hours|minutes|days|weeks|months|years|half_an_hour|half_a_year|half_a_day|ages)$/.test(t[i + 1] || '') && t.slice(i + 1, i + 5).some(x => /^(hours?|minutes?|days?|weeks?|months?|years?|seconds?|while|time|ages|half_an_hour|half_a_year|half_a_day)$/.test(x))) return null;
  for (const n of [2, 1]) {
    const key = [vi.en, ...t.slice(i, i + n)].join(' '), p = PHRASAL[key];
    if (p && p.noobj && vi.en === 'keep' && /^(the|a|an|my|your|his|her|our|their|this|that|it|them)$/.test(t[i + n] || '')) continue;
    if (p && t.slice(i, i + n).length === n) return { v: { b: p.b, op: p.op, noobj: p.noobj, sep: p.sep, en: vi.en, past: vi.past, lead: vi.lead }, end: i + n };
  }
  return null;
}
const NUMD = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const FUNC = new Set(['do', 'does', 'did', 'have', 'has', 'had', 'let', 'got', 'as', 'than', 'if', 'because', 'when', 'while', 'since', 'although', 'though', 'until', 'unless', 'once', 'whether', 'just', 'even', 'very', 'too', 'so', 'such', 'please', 'anymore', 'would', 'to', 'not', 'of', 'the', 'a', 'an']);
function nounKo(w) {
  if (ACRS.has(w)) return ACRS.get(w);
  if (SENT_TECH && /^(sub|auto|multi|non|pre|re|un|inter|co|self)[a-z]{3,}$/.test(w) && !WIKI.d[w] && !NOUN[w] && !TECH_NOUN[w] && !WIKI.d[sgEn(w)] && !NOUN[sgEn(w)] && !TECH_NOUN[sgEn(w)] && !VERB[lemma(w)] && ![w.replace(/ations?$/, ''), w.replace(/ations?$/, 'e'), w.replace(/ments?$/, ''), w.replace(/ive$/, ''), w.replace(/ive$/, 'e'), w.replace(/ions?$/, ''), w.replace(/ions?$/, 'e')].some(x => x !== w && x.length >= 4 && (WIKI.d[x]?.v || VERB[x]))) { const pm = /^(sub|auto|multi|non|pre|re|un|inter|co|self)([a-z]{3,})$/.exec(w); const base = pm[2]; const bk = TECH_NOUN[base] || TECH_NOUN[sgEn(base)] || (!/(ed|ing)$/.test(base) && (NOUN[base] || WIKI.d[base]?.n?.[0] || WIKI.d[sgEn(base)]?.n?.[0])); if (bk && /^[가-힣A-Z ]+$/.test(bk)) return ({ sub: '하위 ', auto: '자동 ', multi: '다중 ', non: '비', pre: '사전 ', re: '재', un: '비', inter: '상호 ', co: '공동 ', self: '자체 ' })[pm[1]] + bk; }
  if (/^[a-z]{2,}-(based|related|specific|only|free|enabled|aware|friendly|level|wide)$/.test(w)) { const [b, suf] = w.split('-'); const bk = TECH_NOUN[b] || TECH_NOUN[sgEn(b)] || NOUN[b] || WIKI.d[b]?.n?.[0]; if (bk && /^[가-힣A-Z ]+$/.test(bk)) return bk + ({ based: ' 기반', related: ' 관련', specific: ' 전용', only: ' 전용', free: ' 없는', enabled: ' 사용', aware: ' 인식', friendly: ' 친화', level: ' 수준', wide: ' 전체' })[suf]; }
  if (/^(non|pre|re|sub|multi|anti|self)-[a-z]{3,}$/.test(w)) { const [pf, b] = w.split('-'); const bk = TECH_NOUN[b] || TECH_NOUN[sgEn(b)] || NOUN[b] || WIKI.d[b]?.n?.[0] || (ADJ[b] ? attrib(ADJ[b]) : null); if (bk && /^[가-힣A-Z ]+$/.test(bk)) return ({ non: '비', pre: '사전 ', re: '재', sub: '하위 ', multi: '다중 ', anti: '반', self: '자체 ' })[pf] + bk.replace(/^(비|사전|재|하위|다중|반|자체) ?/, ''); }
  if (/^[a-z]{2,}(?:-[a-z]{2,})+$/.test(w) && !WIKI.d[w] && !NOUN[w]) { const ps = w.split('-').map(p => TECH_NOUN[p] || TECH_NOUN[sgEn(p)] || (!/(ed|ing)$/.test(p) && (NOUN[p] || WIKI.d[p]?.n?.[0] || WIKI.d[sgEn(p)]?.n?.[0])) || null); if (ps.every(Boolean) && ps.every(x => /^[가-힣A-Z ]+$/.test(x))) return ps.join(' '); }
  if (SENT_TECH && !TOP_LOWER && LABEL_ONLY_N.has(w)) return { page: '페이지', pages: '페이지', article: '기사', articles: '기사' }[w];
  if (SENT_TECH && !FUNC.has(w) && !(!TOP_LOWER && LABEL_ONLY_N.has(w))) { const tn = TECH_NOUN[w] || TECH_NOUN[lemma(w)] || TECH_NOUN[sgEn(w)] || (w !== sgEn(w) && !TECHN[sgEn(w)]?.v && !VERB[sgEn(w)] && TECHN[sgEn(w)]?.score >= 0.5 && TECHN[sgEn(w)].hits >= 30 && TECHN[sgEn(w)].n && !/기$/.test(TECHN[sgEn(w)].n) ? TECHN[sgEn(w)].n : null) || (TECHN[w]?.score >= 0.3 && TECHN[w].hits >= 20 && !/기$/.test(TECHN[w].n) && !ADV[w] && !ADJ[w] && !/ly$/.test(w) && (WIKI.d[w]?.n || WIKI.d[lemma(w)]?.n) ? TECHN[w].n : null); if (tn) return tn; }
  if (CAPS.has(w) && ['enter', 'esc', 'escape', 'tab', 'shift', 'ctrl', 'alt', 'space', 'backspace', 'delete', 'home', 'end', 'cmd', 'command', 'option'].includes(w) && SENT_TECH) return w[0].toUpperCase() + w.slice(1) + ' 키';
  if (FUNC.has(w) || PRON[w] && !NOUN[w] && !['this', 'that'].includes(w)) return null;
  if (CAPS.has(w) && NAME[w]) return NAME[w];
  if (BE.has(w) || MODAL[w]) return null;
  if (DOMAIN_SENSE[w]) return DOMAIN_SENSE[w][SENT_MED ? 'med' : 'other'];
  if (!PRON[w] && !POSS[w]) { const v = vulgFirst(w, 'n'); if (v) return v; }
  if (NOUN[w]) return NOUN[w];
  if (NUMD[w] || /^\d+$/.test(w) || PREP[w] || WH[w] || ['and', 'or', 'but', 'not', 'the', 'a', 'an', 'to'].includes(w)) return null;
  const l = lemma(w);
  if (l !== w && /(ed|ing)$/.test(w) && !WIKI.d[w]?.n) return null;
  if (IRREG_PAST[w] && !WIKI.d[w]?.n && !NOUN[w] && !TECH_NOUN[w]) return null;
  if (/^(goes|does)$/.test(w)) return null;
  if (NOUN[l]) return NOUN[l];
  const e = WIKI.d[w]?.n || WIKI.d[w]?.p ? WIKI.d[w] : WIKI.d[l] || WIKI.d[w];
  if (!e && CAPS.has(w) && !VERB[l] && !ADJ[w] && !ADV[w] && !PRON[w] && !DET[w] && !POSS[w] && !WH[w] && !MODAL[w] && w.length > 2) return w[0].toUpperCase() + w.slice(1);
  const n = e?.n?.[0] || e?.p?.[0];
  if (n) return n.replace(/다$/, '');
  return vulgLast(w, 'n');
}
function modKo(w) {                              // 명사 앞 꾸밈말: medical → 의학의, artistic → 예술적인
  if (ADJ[w] || FUNC.has(w) || PRON[w] || DET[w] !== undefined || PREP[w]) return null;
  const a = WIKI.d[w]?.a?.[0];
  if (!a) {                                      // 파생 형용사: artistic → 예술의, electrical → 전기의, careless → 주의 없는
    if (NOUN[w] || WIKI.d[w]?.n || WIKI.d[lemma(w)]?.n) return null;
    const m = /^(.+?)(istic|ical|ic|al|less|ful)$/.exec(w); if (!m || m[1].length < 3) return null;
    const nb = [m[1], m[1] + 'e', m[1] + 'y', m[1] + 'ity', m[1] + 'icity', m[1] + 'ine', m[1] + 'ics', m[1] + 'ism', m[1] + 'is'].map(b => NOUN[b] || WIKI.d[b]?.n?.[0]).find(Boolean);
    if (!nb || / /.test(nb)) return null;
    return m[2] === 'less' ? nb + ' 없는' : m[2] === 'ful' ? nb + ' 있는' : nb + '의';
  }
  if (/다$/.test(a)) return attrib(a);
  if (/(의|적인|적|인|한|된|는|은|ㄴ)$/.test(a) && !/ /.test(a)) return /적$/.test(a) ? a + '인' : a;
  const as = WIKI.d[w].a.map(x => String(x).replace(/\([^)]*\)/g, '').trim());
  const ad = as.find(x => /^[가-힣]+(?: [가-힣]+){0,2}다$/.test(x)); if (ad) return attrib(ad);
  const at = as.find(x => /^[가-힣]+(?: [가-힣]+){0,2}$/.test(x) && /(의|적인|인|한|된|는|은|있는|없는)$/.test(x)); if (at) return at;
  if (as.length === 1 && /^[가-힣]{2,6}$/.test(as[0]) && !WIKI.d[w].n && !WIKI.d[w].v) return /적$/.test(as[0]) ? as[0] + '인' : as[0];
  return null;
}
function adjBase(w) {
  const va = vulgFirst(w, 'a'); if (va) return va;
  if (ADJ[w]) return ADJ[w];
  if (/^un[a-z]{3,}$/.test(w) && !WIKI.d[w]) { const b = w.slice(2); const ab = ADJ[b] || (WIKI.d[b]?.a?.[0] && /다$/.test(WIKI.d[b].a[0]) ? WIKI.d[b].a[0] : WIKI.d[b]?.a?.[0] ? attrToBase(WIKI.d[b].a[0]) : null); if (ab && /다$/.test(ab) && !/ /.test(ab)) return ab.replace(/다$/, '지 않다'); }
  const a = WIKI.d[w]?.a?.[0];
  const solo = WIKI.d[w] && !WIKI.d[w].n && !WIKI.d[w].v && !WIKI.d[w].r && !TECH_NOUN[w] && !NOUN[w] && !/^(visible|invisible|active|inactive|legal|hidden|global|local|opaque|transparent|partial|incorrect)$/.test(w);
  if (solo && a && /적$/.test(String(a).replace(/\([^)]*\)/g, '')) && !/ /.test(a)) return String(a).replace(/\([^)]*\)/g, '') + '이다';
  if (solo && a && !/다$/.test(a)) { const a1 = String(a).replace(/\([^)]*\)/g, ''); if (/적인$/.test(a1)) return a1.slice(0, -1) + '이다'; const b = attrToBase(a1); if (b && /다$/.test(b)) return b; }
  return a && /다$/.test(a) ? a : vulgLast(w, 'a');
}

// ---------- 활용 ----------
const isAdj = b0 => { const b = b0.replace(/^(안|더|가장|덜) /, ''); return /지 않다$/.test(b) ? isAdj(b.replace(/지 않다$/, '다')) : ADJ_BASES.has(b) || / (있다|없다)$/.test(b) || /^있지 않다$/.test(b) || /^(틀림없다|[가-힣]+겠다)$/.test(b); };
const isAdjOld = b => ADJ_BASES.has(b) || /(하다|없다|있다|롭다|스럽다)$/.test(b) && ADJ_BASES.has(b);
function lastSyll(stem) { return split(stem.slice(-1)); }
function presentPlain(base, adj) {
  if (adj || ADJ_AS_STATE.has(base)) return base;
  const st = stemOf(base), j = isHangul(st.slice(-1)) ? lastSyll(st).jong : 'x';
  if (!j) return addJong(st, 'ㄴ') + '다';
  if (j === 'ㄹ') { const s = lastSyll(st); return st.slice(0, -1) + String.fromCharCode(st.charCodeAt(st.length - 1) - 8 + 4) + '다'; }
  return st + '는다';
}
function adnFuture(base) {                       // 갈, 먹을, 알, 도울, 들을
  const st = stemOf(base), s = lastSyll(st);
  if (!s.jong) return addJong(st, 'ㄹ');
  if (s.jong === 'ㄹ') return st;
  const a = aeo(base);
  if (s.jong === 'ㅂ' && /[와워]$/.test(a)) return st.slice(0, -1) + String.fromCharCode(st.charCodeAt(st.length - 1) - 17) + '울';
  if (s.jong === 'ㄷ' && /ㄹ/.test(lastSyll(a.slice(0, -1)).jong || '')) return a.slice(0, -1) + '을';
  return st + '을';
}
function attrib(base) {                          // 형용사 관형형: 좋은, 큰, 예쁜, 아름다운, 행복한
  if (!/다$/.test(base)) return base;
  const AF = { 진짜다: '진짜', 부자다: '부유한', 혼자다: '혼자인', 맞다: '맞는' }; if (AF[base]) return AF[base];
  const st = stemOf(base), s = lastSyll(st);
  if (/[가-힣]했$/.test(st)) return st.slice(0, -1) + '한';
  if (/[가-힣][었았였]$/.test(st)) { const pre = st.slice(0, -1); if (/였$/.test(st)) return addJong(pre + '이', 'ㄴ'); return lastSyll(pre).jong ? pre + '은' : (addJong(pre, 'ㄴ') || pre + '은'); }
  if (/있$|없$/.test(st)) return st + '는';
  if (!s.jong) return addJong(st, 'ㄴ');
  if (s.jong === 'ㄹ') return st.slice(0, -1) + String.fromCharCode(st.charCodeAt(st.length - 1) - 8 + 4);
  if (s.jong === 'ㅎ' && !/(좋|놓|낳|넣|닿|쌓|않)$/.test(st)) return st.slice(0, -1) + String.fromCharCode(st.charCodeAt(st.length - 1) - 27 + 4);
  const a = aeo(base);
  if (s.jong === 'ㅂ' && /[와워]$/.test(a)) return st.slice(0, -1) + String.fromCharCode(st.charCodeAt(st.length - 1) - 17) + '운';
  return st + '은';
}
// 서술어 하나를 문체·시제·법에 맞게 끝맺는다
// 앞 절 이음 꼴: go -고, jiman -지만, seo -아서/어서, ttae -ㄹ 때, myeon -(으)면, na -거나
const euSt = (base, st) => { const h = honorific(base); return /세요$/.test(h) && !/ /.test(st) ? h.slice(0, -2) : st + '으'; };   // 걷다 -> 걸으, 돕다 -> 도우, 짓다 -> 지으, 먹다 -> 먹으
function connect(base, o) {
  if (base === '모르겠다' && ['adn', 'neunji', 'ttae', 'myeon'].includes(o.conn)) base = '모르다';
  const st = stemOf(base), j = lastSyll(st).jong;
  if (o.mood === 'imp' && o.neg && o.conn === 'go') return st + '지 말고';
  if (o.neg && o.conn === 'rago') return st + '지 말라고';
  if (o.neg && ['wihae', 'gi', 'halji'].includes(o.conn)) return st + '지 않' + { wihae: '기 위해', gi: '기', halji: '아야 할지' }[o.conn];
  const P = o.tense === 'past' && (o.mood !== 'imp' || o.inf);
  switch (o.conn) {
    case 'go': if (['가다', '오다', '돌아가다', '돌아오다', '들어가다', '나가다'].includes(base)) return aeo(base) + '서';
      return P ? past(base) + '고' : o.tense === 'fut' && o.mood !== 'imp' ? adnFuture(base) + ' 거고' : st + '고';
    case 'jiman': return P ? past(base) + '지만' : st + '지만';
    case 'seo': return aeo(base) + '서';
    case 'ttae': return P ? past(base) + '을 때' : adnFuture(base) + ' 때';
    case 'myeon': return j && j !== 'ㄹ' ? euSt(base, st) + '면' : st + '면';
    case 'na': return st + '거나';
    case 'wihae': return st + '기 위해';
    case 'ge': return st + '게';
    case 'ryeomyeon': return j && j !== 'ㄹ' ? euSt(base, st) + '려면' : st + '려면';
    case 'reo': return j && j !== 'ㄹ' ? euSt(base, st) + '러' : st + '러';
    case 'gi': return st + '기';
    case 'halji': return aeo(base) + '야 할지';
    case 'rago': return st + (j && j !== 'ㄹ' ? '으라고' : '라고');
    case 'myeonseo': return j && j !== 'ㄹ' ? euSt(base, st) + '면서' : st + '면서';
    case 'dongan': return ((o.adj ?? isAdj(base)) && !/(있다|없다)$/.test(base) ? attrib(base) : (j === 'ㄹ' ? st.slice(0, -1) + String.fromCharCode(st.charCodeAt(st.length - 1) - 8) : st) + '는') + ' 동안';
    case 'kkaji': return adnFuture(base) + ' 때까지';
    case 'jamaja': return st + '자마자';
    case 'ttaemada': return adnFuture(base) + ' 때마다';
    case 'jeone': return st + '기 전에';
    case 'hue': return attrib(base) + ' 후에';
    case 'aneumyeon': return st + '지 않으면';
    case 'dago': return (finish(base, { ...o, conn: null, style: 0, mood: 'decl' }).replace(/[.?!]+$/, '') + '고').replace(/것이다고$/, '거라고');
    case 'neunji': return P ? past(base) + '는지' : (o.adj ?? isAdj(base)) && !/(있다|없다)$/.test(base) ? attrib(base) + '지' : (j === 'ㄹ' ? st.slice(0, -1) + String.fromCharCode(st.charCodeAt(st.length - 1) - 8) : st) + '는지';
    case 'adnf': return adnFuture(base);
    case 'adn': { if (o.tense === 'fut') return adnFuture(base);
      if (/(있다|없다)$/.test(base)) return (P ? past(base) + '던' : st + '는');
      if (!P && base === '맞다') return '맞는';
      if (P || (o.adj ?? isAdj(base))) return attrib(base);
      return (j === 'ㄹ' ? st.slice(0, -1) + String.fromCharCode(st.charCodeAt(st.length - 1) - 8) : st) + '는'; }
  }
  return st + '고';
}
const COP_ADJ = new Set(['진짜다', '부자다', '혼자다', '공짜다']);
function finish(base, o) {
  if (o.mood === 'imp' && o.style === 0 && !o.conn && !o.neg && SENT_TECH) return honorific(base);
  if (base === '어떻다' && !o.conn) { const f = o.tense === 'past' ? ['어땠다', '어땠어', '어땠어요'] : o.mood === 'q' ? ['어떠니?', '어때?', '어때요?'] : ['어떻다', '어때', '어때요']; return f[o.style]; }
  if (!o.conn && !o.intend && base !== '이다' && (/[^ ]이다$/.test(base) && (ADJ_BASES.has(base) || /[가-힣]적이다$/.test(base)) || COP_ADJ.has(base)) && !/ /.test(base)) return copula(/이다$/.test(base) ? base.slice(0, -2) : base.slice(0, -1), o);
  if (o.intend) { const j = lastSyll(stemOf(base)).jong; const ry = stemOf(base) + (j && j !== 'ㄹ' ? '으려' : '려'); return o.conn === 'adn' ? ry + '던' : o.conn ? connect('하다', { ...o, intend: false }).replace(/^/, ry + '고 ') : ry + '고 ' + finish('하다', { ...o, intend: false }); }
  if (o.conn) return connect(base, o);
  const adj = o.adj ?? isAdj(base);
  const st = stemOf(base);
  if (o.mood === 'imp') {
    if (o.neg) return [`${st}지 마라`, `${st}지 마`, `${st}지 마세요`][o.style];
    return [aeo(base) + '라', aeo(base), honor(base)][o.style];
  }
  if (o.mood === 'let') return [st + '자', st + '자', aeo(base) + '요'][o.style];
  if (o.tense === 'past') {
    const p = past(base);
    if (o.mood === 'q') return [p + '니?', p + '어?', p + '어요?'][o.style];
    return [p + '다', p + '어', p + '어요'][o.style];
  }
  if (o.tense === 'fut') {
    const a = adnFuture(base);
    if (o.mood === 'q') return [`${a} 거니?`, `${a} 거야?`, `${a} 거예요?`][o.style];
    return [`${a} 것이다`, `${a} 거야`, `${a} 거예요`][o.style];
  }
  if (o.mood === 'q') {
    const qn = lastSyll(st).jong === 'ㄹ' ? st.slice(0, -1) + String.fromCharCode(st.charCodeAt(st.length - 1) - 8) : st;
    return [qn + '니?', aeo(base) + '?', aeo(base) + '요?'][o.style];
  }
  return [presentPlain(base, adj), aeo(base), aeo(base) + '요'][o.style];
}
function honor(base) { return honorific(base); }  // 가세요, 먹으세요, 들으세요, 도우세요
function copula(noun, o) {                       // 학생이다/학생이야/학생이에요
  const j = isHangul(noun.slice(-1)) ? lastSyll(noun).jong : 'x';
  if (o.conn) {
    if (o.conn === 'dago') return o.neg ? josa(noun, J.subj) + ' 아니라고' : noun + (j ? '이라고' : '라고');
    if (o.conn === 'neunji') return noun + '인지';
    if (o.conn === 'adn' && o.inf && !o.neg && !o.rel) return josa(noun, J.subj) + ' 되는';
    if (o.conn === 'adn') return o.neg ? josa(noun, J.subj) + ' 아닌' : noun + '인';
    if (['wihae', 'gi', 'halji', 'rago', 'kkaji', 'jeone', 'hue', 'aneumyeon', 'myeonseo'].includes(o.conn)) return josa(noun, J.subj) + ' ' + connect(o.neg ? '안 되다' : '되다', { ...o, neg: false });
    const E = { go: '고', jiman: '지만', seo: '라서', ttae: 'ㄹ 때', myeon: '면', na: '거나' }[o.conn] || '고';
    if (o.neg) return josa(noun, J.subj) + ' 아니' + (E === 'ㄹ 때' ? 'ㄹ 때'.replace('ㄹ', '') .replace(/^/, '') && '닐 때'.slice(1) : E);
    if (o.tense === 'past' && (o.conn === 'go' || o.conn === 'jiman')) return noun + (j ? '이었' : '였') + E;
    if (E === 'ㄹ 때') return noun + '일 때';
    return noun + (j ? '이' : '') + E;
  }
  if (o.neg) {
    const n = josa(noun, J.subj);
    if (o.tense === 'past') return n + [' 아니었다', ' 아니었어', ' 아니었어요'][o.style];
    return n + (o.mood === 'q' ? [' 아니니?', ' 아니야?', ' 아니에요?'] : [' 아니다', ' 아니야', ' 아니에요'])[o.style];
  }
  if (o.tense === 'past') return noun + (j ? (o.mood === 'q' ? ['이었니', '이었어', '이었어요'] : ['이었다', '이었어', '이었어요']) : (o.mood === 'q' ? ['였니', '였어', '였어요'] : ['였다', '였어', '였어요']))[o.style] + (o.mood === 'q' ? '?' : '');
  if (o.mood === 'q') return noun + (j ? ['이니?', '이야?', '이에요?'] : ['니?', '야?', '예요?'])[o.style];
  return noun + (j ? ['이다', '이야', '이에요'] : ['다', '야', '예요'])[o.style];
}
function negate(base) {                          // 안 + 서술어. '공부하다' → '공부 안 하다'
  const m = /^(.{2,})하다$/.exec(base);
  if (m && !/[아어여]$/.test(m[1])) return m[1] + ' 안 하다';
  if (base === '있다') return '없다';
  if (base === '알다') return '모르다';
  if (/ /.test(base)) return base.replace(/ ([^ ]+)$/, (m0, w) => ' ' + negate(w));   // 담배를 피우다 → 담배를 안 피우다
  return '안 ' + base;
}

// ---------- 명사구 ----------
// A and B → A와 B, A or B → A나 B (뒤가 절이면 나누지 않는다: 절 나누기가 맡는다)
const ADJ_LIKE_MOST = /^(recent|popular|important|common|frequent|used|viewed|visited|active|relevant|useful|helpful|expensive|difficult|interesting|beautiful|famous|powerful|reliable|accurate|efficient|effective)$/;
function readNP(t, i, ctx) {
  const a = readNP1(t, i, ctx);
  if (!a || !['and', 'or'].includes(t[a.end]) || clauseStart(t.slice(a.end + 1)) && t.slice(0, i).some((x, n) => BE.has(x) || MODAL[x] || verbLike(x, t[n + 1]))) return a;
  const b = readNP(t, a.end + 1, ctx);
  if (!b) return a;
  const ko = t[a.end] === 'and' ? josa(a.ko, J.and) : josa(a.ko, ['이나', '나']);
  if (ctx.listPos?.has(a.end)) return { ...b, ko: `${a.ko}, ${b.ko}`, pron: null, drop: false };
  return { ...b, ko: `${ko} ${b.ko}`, pron: null, drop: false };
}
const LINKV = new Set(['looks', 'looked', 'seems', 'seemed', 'sounds', 'sounded', 'feels', 'felt', 'tastes', 'tasted', 'smells', 'smelled', 'smelt']);
const linkAt = (t, k) => LINKV.has(t[k]) && t[k + 1] && (adjBase(t[k + 1]) || ['like', 'very', 'so', 'really', 'pretty', 'quite', 'too', 'a', 'an'].includes(t[k + 1]));
function readNP1(t, i, ctx) {
  if (/^(down|up|out|off|back|away)$/.test(t[i] || '') && i > 0 && !['the', 'a', 'an', 'my', 'your', 'his', 'her', 'our', 'their', 'this', 'that'].includes(t[i + 1] || '') && (verbLike(t[i - 1], t[i]) || OBJ_PRON.has(t[i - 1]) || i > 1 && verbLike(t[i - 2], t[i - 1]) && nounKo(t[i - 1]))) return null;
  let npNeg = false, adjs_pre = null;
  { const mo = NOUN[t[i]]; if (mo && /^\d+월$/.test(mo) && /^\d+$/.test(t[i + 1] || '')) { const e = ['th', 'st', 'nd', 'rd'].includes(t[i + 2]) ? i + 3 : i + 2; return { ko: `${mo} ${t[i + 1]}일`, end: e }; } }
  if (t[i] === 'one' && t[i + 1] === 'of') { const b = readNP(t, i + 2, ctx); if (b) return { ko: `${b.ko} 중 하나`, end: b.end }; }
  if (t[i] === 'all' && t[i + 1] === 'of') { const b = readNP(t, i + 2, ctx); if (b) return { ko: b.pron ? `${b.pron === 'you' ? '너희' : b.pron === 'us' ? '우리' : b.pron === 'them' ? '그들' : b.ko} 모두` : `모든 ${b.ko}`, end: b.end }; }
  if (t[i] === 'mostof') { t = [...t.slice(0, i), 'most', 'of', ...t.slice(i + 1)]; const r = readNP1(t, i, ctx); if (r) return { ...r, end: r.end - 1 }; }
  if (['both', 'most', 'some', 'many', 'each', 'neither', 'several', 'few'].includes(t[i]) && t[i + 1] === 'of') { const b = readNP(t, i + 2, ctx); if (b) { const bk = b.pron ? ({ you: '너희', us: '우리', them: '그들', these: '이것들', those: '그것들' }[b.pron] || b.ko) : b.ko; const q = t[i]; return { ko: q === 'both' ? `${bk} 둘 다` : q === 'most' ? `${bk} 대부분` : q === 'each' ? `${bk} 각각` : q === 'neither' ? `${bk} 둘 다` : q === 'few' ? `${bk} 중 몇` : `${bk} 중 ${q === 'many' ? '많은 수' : q === 'several' ? '몇몇' : '일부'}`, end: b.end, ...(q === 'neither' ? { neg: true, pron: 'nobody' } : {}) }; } }
  if (t[i] === 'none' && t[i + 1] === 'of') { const b = readNP(t, i + 2, ctx); if (b) return { ko: `${b.ko} 중 아무도`, end: b.end, neg: true, pron: 'nobody' }; }
  const parts = []; let k = i, head = null, poss = null, det = null, num = null, pron = null;
  if ((t[k] === 'a' || t[k] === 'an') && /^(hour|minute|second|week|month|year)$/.test(t[k + 1] || '') && !nounKo(t[k + 2] || '')) num = 'one';
  if (t[k] === 'the' || t[k] === 'a' || t[k] === 'an') k++;
  const theMost = t[k] === 'most' && (t[k - 1] === 'the' || t[k + 2] && nounKo(t[k + 2]) && !nounKo(t[k + 1]) && ADJ_LIKE_MOST.test(t[k + 1] || '')) && adjBase(t[k + 1] || '');
  if (POSS[t[k]] && t[k] !== 'her' && !['mine', 'yours'].includes(t[k]) || (t[k] === 'her' && t[k + 1] && (nounKo(t[k + 1]) || adjBase(t[k + 1])) && !(VERB[t[k + 1]] && !NOUN[t[k + 1]] && i > 0))) { poss = ctx.style === 2 && t[k] === 'my' ? '제' : POSS[t[k]]; if (SENT_TECH && t[k] === 'your') poss = null; else if (ctx.sp && ({ my: 'i', your: 'you', his: 'he', her: 'she', their: 'they', our: 'we' }[t[k]] === ctx.sp || ctx.sp === '3' && ['his', 'her'].includes(t[k])) || ctx.style === 2 && t[k] === 'your') poss = null; k++; }
  else if ((PRON[t[k]] || t[k] === 'her') && !(DET[t[k]] !== undefined && t[k + 1] && !linkAt(t, k + 1) && (nounKo(t[k + 1]) || adjBase(t[k + 1]) && !BE.has(t[k + 1]) && t[k + 2] && (nounKo(t[k + 2]) || adjBase(t[k + 2]))))) {
    const p = t[k] === 'her' ? PRON.her_obj : PRON[t[k]];
    return { ko: ctx.style === 2 && p.pol ? p.pol : p.ko, end: k + 1, pron: t[k], neg: p.neg, drop: p.drop };
  } else if (DET[t[k]] !== undefined && !theMost) { if (t[k] === 'the_rest_of' && t[k + 1] === 'you') return { ko: '너희 나머지', end: k + 2 }; if (t[k] === 'no') npNeg = true; det = t[k] === 'last' && /^(vacation|holiday|summer|winter|spring|fall|weekend|week|month|year|night|time|semester|christmas|sunday|monday|saturday|friday)$/.test(t[k + 1] || '') ? '지난' : DET[t[k]]; k++; if (/_of$/.test(t[k - 1]) && ['the', 'a', 'an'].includes(t[k])) k++; }
  let qm = null; { const Q = { 'more than': ['', ' 이상'], over: ['', ' 이상'], 'at least': ['최소 ', ''], 'less than': ['', ' 미만'], 'fewer than': ['', ' 미만'], under: ['', ' 미만'], 'at most': ['최대 ', ''], 'up to': ['최대 ', ''], about: ['약 ', ''], around: ['약 ', ''], approximately: ['약 ', ''], roughly: ['약 ', ''], nearly: ['거의 ', ''], almost: ['거의 ', ''] }; for (const key in Q) { const ks = key.split(' '), nx = t[k + ks.length] || ''; if (ks.every((x, j) => t[k + j] === x) && (NUM[nx] && !['a', 'an'].includes(nx) || /^\d+$/.test(nx) || ['a', 'an'].includes(nx) && UNITS[t[k + ks.length + 1] || '']) && t[k + ks.length + 1] && !/^[.,!?;:]$/.test(t[k + ks.length + 1])) { qm = Q[key]; k += ks.length; break; } } }
  if ((NUM[t[k]] && !['a', 'an'].includes(t[k]) || /^\d+$/.test(t[k] || '')) && t[k + 1] === 'of' && !qm && !det && !poss) { const b = readNP(t, k + 2, ctx); if (b && /^(그들|우리|너희|그것들|이것들|저것들)$/.test(b.ko) || b && /(사람|학생|아이|친구|사용자|직원)들?$/.test(b.ko)) { const per = /^(그들|우리|너희)$/.test(b.ko) || /(사람|학생|아이|친구|사용자|직원)들?$/.test(b.ko); const n0 = /^\d+$/.test(t[k]) ? t[k] : NUM[t[k]]; return { ko: `${b.ko} 중 ${n0}${/^\d+$/.test(t[k]) ? '' : ' '}${per ? '명' : '개'}`, end: b.end }; } }
  if (NUM[t[k]] || /^\d+$/.test(t[k] || '')) { num = t[k]; k++; }
  else if (NUMW[t[k]] > 10 && t[k + 1] && nounKo(t[k + 1])) { num = String(NUMW[t[k]]); k++; }
  const adjs = [];
  if (poss && ['only', 'own', 'first', 'last', 'next', 'favorite'].includes(t[k]) && t[k] !== 'favorite') { adjs_pre = { only: '유일한', own: '자신의', first: '첫', last: '마지막', next: '다음' }[t[k]]; k++; }
  const DEG = { very: '아주', really: '정말', so: '너무', too: '너무', quite: '꽤', pretty: '꽤', extremely: '매우', more: '더', most: '가장' };
  while (t[k]) {
    if (['favorite', 'favourite'].includes(t[k]) && t[k + 1] && nounKo(t[k + 1])) { if (poss) { const ps = { '내': '내가', '제': '제가', '네': '네가', '우리': '우리가' }[poss] || josa(poss.replace(/의$/, ''), J.subj); adjs.push(ps + ' 가장 좋아하는'); poss = null; } else adjs.push('좋아하는'); k++; continue; }
    if (DEG[t[k]] && adjBase(t[k + 1] || '') && t[k + 2] && (nounKo(t[k + 2]) || adjBase(t[k + 2]))) { adjs.push(DEG[t[k]] + ' ' + attrib(adjBase(t[k + 1]))); k += 2; continue; }
    const unk = x => /^[a-z]{3,}$/.test(t[x] || '') && !nounKo(t[x]) && !FUNC.has(t[x]) && !VERB[lemma(t[x])] && !WIKI.d[t[x]] && !ADV[t[x]] && !PREP[t[x]] && !BE.has(t[x]) && !MODAL[t[x]];
    if (TOP_LOWER && TECH_ADJ[t[k]] && t[k + 1] && (nounKo(t[k + 1]) || unkWord(t[k + 1])) && !PREP[t[k + 1]]) { adjs.push(TECH_ADJ[t[k]]); k++; continue; }
    if (/[a-z]{3,}ed$/.test(t[k] || '') && !ADJ[t[k]] && t[k + 1] && nounKo(t[k + 1]) && !PREP[t[k + 1]] && !BE.has(t[k - 1] || '') && !WIKI.d[t[k] + ' ' + t[k + 1]]?.n) { const cs = [t[k].replace(/ed$/, ''), t[k].replace(/d$/, ''), t[k].replace(/(.)\1ed$/, '$1'), t[k].replace(/ied$/, 'y')].filter(y => y !== t[k]); const hv = x => TECH_VERB[x] && /하다$/.test(TECH_VERB[x]) ? TECH_VERB[x] : VERB[x]?.b && /[가-힣]하다$/.test(VERB[x].b) ? VERB[x].b : WIKI.d[x]?.v?.find(y => /^[가-힣]{2,4}하다$/.test(y)) || null; const b = cs.find(hv); if (b) { adjs.push(hv(b).slice(0, -2) + '된'); k++; continue; } }
    if (adjBase(t[k]) && (!VERB[t[k]] || k > i || ADJ[t[k]]) && !PRON[t[k]] && t[k + 1] && (nounKo(t[k + 1]) || adjBase(t[k + 1]) || unk(k + 1) && nounKo(t[k + 2] || '') || unk(k + 1) && !IRREG_PAST[t[k + 1]] && !PARTICIPLE[t[k + 1]] && !coreBase(t[k + 1]) && !/^(down|up|off|out|away|back|over)$/.test(t[k + 1]) && (!t[k + 2] || /^[.,!?;:)]$/.test(t[k + 2]) || BE.has(t[k + 2]) || PREP[t[k + 2]]))) { adjs.push(attrib(adjBase(t[k]))); k++; continue; }
    if (!adjBase(t[k]) && modKo(t[k]) && t[k + 1] && (nounKo(t[k + 1]) || modKo(t[k + 1]) || adjBase(t[k + 1])) && !VERB[t[k]]) { adjs.push(modKo(t[k])); k++; continue; }
    if (/[a-z]ing$/.test(t[k] || '') && !ADJ[t[k]] && t[k + 1] && nounKo(t[k + 1]) && !PREP[t[k + 1]] && !linkAt(t, k + 1) && !(k === 1 && t[0] === 'the' && WIKI.d[t[k]]?.n && !WIKI.d[t[k]]?.a && /[a-z]s$/.test(t[k + 1]) && VERB[lemma(t[k + 1])] && (!t[k + 2] || ADV[t[k + 2]] || PREP[t[k + 2]] || /^\d/.test(t[k + 2]))) && !WIKI.d[`${t[k]} ${lemma(t[k + 1])}`]?.n && !WIKI.d[`${t[k]} ${t[k + 1]}`]?.n && (k > i || ['the', 'a', 'an'].includes(t[k - 1]) || DET[t[k - 1]] !== undefined || POSS[t[k - 1]])) {
      const hy = /^(.+)-([a-z]+ing)$/.exec(t[k]), vb = verbInfo(hy ? hy[2] : t[k]);
      if (vb?.b && /다$/.test(vb.b)) { const pre = hy ? (nounKo(hy[1]) ? josa(nounKo(hy[1]), J.obj) + ' ' : '') : ''; adjs.push(pre + connect(vb.b, { conn: 'adn', tense: 'pres', mood: 'decl' })); k++; continue; }
    }
    break;
  }
  const nouns = [];
  const pair = t[k] && t[k + 1] ? (WIKI.d[t[k] + ' ' + t[k + 1]] || DOMAIN_SENSE[t[k] + ' ' + t[k + 1]] ? t[k] + ' ' + t[k + 1] : WIKI.d[t[k] + ' ' + lemma(t[k + 1])]?.n ? t[k] + ' ' + lemma(t[k + 1]) : t[k] + ' ' + t[k + 1]) : '';
  const nvAt = x => { const w = t[x], prev = t[x - 1] || ''; if (!w || !t[x + 1] || x === i) return false; const s3 = /[^s]s$/.test(w) && !/ss$/.test(w); const lm = s3 ? (WIKI.d[w.slice(0, -1)]?.v ? w.slice(0, -1) : WIKI.d[w.replace(/es$/, '')]?.v ? w.replace(/es$/, '') : WIKI.d[w.replace(/ies$/, 'y')]?.v ? w.replace(/ies$/, 'y') : null) : WIKI.d[w]?.v ? w : null; if (!lm || !/다$/.test(WIKI.d[lm].v[0])) return false; const prevPl = /[^s]s$/.test(prev) || ['people', 'children', 'men', 'women', 'we', 'they'].includes(prev); if (s3 === prevPl) return false; const nx = t[x + 1]; if (!(DET[nx] !== undefined || POSS[nx] || OBJ_PRON.has(nx) || nounKo(nx) && !PREP[nx] || (PREP[nx] || ['every', 'today', 'tomorrow', 'yesterday', 'often', 'always', 'never', 'sometimes', 'here', 'there', 'home', 'well', 'hard', 'fast', 'early', 'late'].includes(nx)) && x >= i + 1)) return false; return !t.some(y => BE.has(y) || MODAL[y] || IRREG_PAST[y] || ['do', 'does', 'did', 'have', 'has', 'had'].includes(y) || VERB[y] && !NOUN[y] && !nounKo(y)); };
  if (pair && (DOMAIN_SENSE[pair] || WIKI.d[pair]?.n) && !nvAt(k + 1)) { nouns.push(DOMAIN_SENSE[pair] ? DOMAIN_SENSE[pair][SENT_MED ? 'med' : 'other'] : WIKI.d[pair].n[0]); k += 2; }
  const sVerb = w => /s$/.test(w) && !NOUN[w] && [w.slice(0, -1), w.slice(0, -2), w.slice(0, -3) + 'y'].some(b => b.length > 2 && VERB[b]);     // works·likes·lives: 명사 뒤에서는 동사
  if (/^[a-z]{3,}$/.test(t[k] || '') && !nounKo(t[k]) && !FUNC.has(t[k]) && !VERB[lemma(t[k])] && !WIKI.d[t[k]] && !ADV[t[k]] && !PREP[t[k]] && !BE.has(t[k]) && !MODAL[t[k]] && t[k + 1] && nounKo(t[k + 1]) && !PREP[t[k + 1]]) { nouns.push(t[k]); k++; }
  if (!nouns.length && /-/.test(t[k] || '') && unkWord(t[k]) && (!t[k + 1] || /^[.,!?;:)]$/.test(t[k + 1]) || nounKo(t[k + 1]) || PREP[t[k + 1]])) { nouns.push(t[k]); k++; }
  while (t[k] && nounKo(t[k]) && !PREP[t[k]] && !(nouns.length && nvAt(k)) && !(nouns.length && ['down', 'up', 'off', 'out', 'away', 'back', 'over'].includes(t[k])) && !(nouns.length && /ed$/.test(t[k]) && coreBase(t[k])) && !(nouns.length && PRON[t[k]]) && !(nouns.length && sVerb(t[k])) && !(VERB[t[k]] && nouns.length) && !(nouns.length && TIME.has(t[k])) && !(nouns.length && (IRREG_PAST[t[k]] || PARTICIPLE[t[k]] || VERB[t[k]] && !NOUN[t[k]]))) { nouns.push(nounKo(t[k])); k++; if (!nounKo(t[k] || '')) break; }
  if (!nouns.length && (det !== null || poss || t[k - 1] === 'a' || t[k - 1] === 'an' || t[k - 1] === 'the' || k === i && i > 0 && PREP[t[i - 1]] && !/^(to|than|as|like)$/.test(t[i - 1]) && (!t[k + 1] || /^[.,!?;:)]$/.test(t[k + 1]) || PREP[t[k + 1]] || ADV[t[k + 1]] && (!t[k + 2] || /^[.,!?;:)]$/.test(t[k + 2]))) && !adjBase(t[k]) && !/[a-z]est$/.test(t[k])) && /^[a-z]{3,}$/.test(t[k] || '') && !FUNC.has(t[k]) && !VERB[lemma(t[k])] && !WIKI.d[t[k]] && !WIKI.d[lemma(t[k])] && !ADV[t[k]] && !PREP[t[k]] && !BE.has(t[k]) && !MODAL[t[k]]) { nouns.push(t[k]); k++; }
  { const unk = unkWord;
    while ((nouns.length || adjs.length) && unk(t[k]) && (!t[k + 1] || /^[.,!?;:)]$/.test(t[k + 1]) || BE.has(t[k + 1]) || MODAL[t[k + 1]] || PREP[t[k + 1]] || ['and', 'or', 'but'].includes(t[k + 1]) || unk(t[k + 1]))) { nouns.push(t[k]); k++; } }
  if (!nouns.length && !adjs.length) return null;
  let ko = [poss, det, adjs_pre, ...adjs, nouns.join(' ')].filter(Boolean).join(' ');
  const unit = num && nouns.length === 1 ? UNITS[lemma(t[k - 1])] || UNITS[t[k - 1]] : null;
  if (unit) {                                       // three hours → 세 시간, 2 years → 2년, (ago → 전에)
    const n = /^\d+$/.test(num) ? num : unit.native ? NUM[num] + ' ' : String(NUMD[num]);
    ko = [poss, det, ...adjs].filter(Boolean).join(' ') + (qm ? (/ $/.test(n) ? ' ' : '') + qm[0] + n.trim() + (/ $/.test(n) ? ' ' : '') + unit.u + qm[1] : n + unit.u);
    if (t[k] === 'ago') { ko += ' 전에'; k++; }
    return { ko: ko.trim(), end: k, unit: true };
  }
  if (det === '몇몇' && nouns.length === 1 && /^(분|시간|초|일|주|달|해|번|개)$/.test(nouns[0])) return { ko: '몇 ' + nouns[0], end: k, unit: true };
  if (num && /^\d+$/.test(num) && nouns.length === 1 && /^(분|시간|초|일|주|달|해|년|개월|번|살|층)$/.test(nouns[0]) && !poss && !det && !adjs.length) return { ko: `${num}${{ 해: '년', 달: '개월' }[nouns[0]] || nouns[0]}`, end: k, unit: true };
  if (num) {                                        // 세는 말: 사람 명, 동물 마리, 나머지 개
    const last = nouns.at(-1) || '', unit = /사용자|회원|참가자|고객|구성원|편집자|관리자|사람|남자|여자|아이|친구|학생|소년|소녀|아기|선생님|의사|형제|자매|아들|딸|아내|남편|자녀|부모|직원|손님|가족|군인|선수|작가|가수|배우/.test(last) ? '명' : /개$|고양이|새|물고기|말|소|돼지|동물|괴물/.test(last) ? '마리' : '개';
    ko = ko.replace(/(사람|남자|여자|아이|친구|학생|직원|손님|사용자|동물|고양이|개|파일|문서|항목|페이지)들$/, '$1');
    ko = /^\d+$/.test(num) ? `${ko} ${qm ? qm[0] : ''}${num}${unit}${qm ? qm[1] : ''}` : `${ko} ${qm ? qm[0] : ''}${NUM[num]} ${unit}${qm ? qm[1] : ''}`;
  }
  // Chapter one / Page 3 → 1장 / 3쪽
  if (nouns.length && (NUMD[t[k]] || /^\d+$/.test(t[k] || ''))) { const n = NUMD[t[k]] || t[k]; ko = /^(장|쪽|권|화|층|번|회|부|편|단계)$/.test(nouns.at(-1)) ? `${[poss, det, ...adjs, ...nouns.slice(0, -1)].filter(Boolean).join(' ')} ${n}${nouns.at(-1)}`.trim() : `${ko} ${n}`; k++; }
  if (t[k] === 'one' && t[k + 1] === 'of') { const b = readNP(t, k + 2, ctx); if (b) return { ko: `${b.ko} 중 하나`, end: b.end }; }
  if (t[k] === '_s') { const b = readNP1(t, k + 1, ctx); if (b) return { ko: `${ko.trim()}의 ${b.ko}`, end: b.end }; k++; }
  // A of B → B의 A
  if (t[k] === 'of') { const b = readNP(t, k + 1, ctx); if (b) { ko = `${b.ko}의 ${ko}`; k = b.end; } }
  return { ko: ko.trim(), end: k, neg: npNeg || undefined };
}

// ---------- 문장 하나 ----------
const TIME = new Set(['today', 'tomorrow', 'yesterday', 'tonight', 'now', 'later', 'soon']);
const MODAL = { hadbetter: 'better', can: 'can', could: 'can', will: 'will', would: 'will', shall: 'will', must: 'must', should: 'should', may: 'may', might: 'may' };
const BE = new Set(['am', 'is', 'are', 'was', 'were', 'be', 'been', 'being']);
// ---------- 문형 틀: 정답지 문장에서 명사·숫자 한 자리를 빈칸으로 ----------
// 빈칸 뒤 조사는 받침에 따라 다시 고른다: {N|1} = PAIRS[1] = 이/가
const PAIRS = [['은', '는'], ['이', '가'], ['을', '를'], ['과', '와'], ['으로', '로'], ['이나', '나'], ['아', '야'], ['이에요', '예요'], ['이야', '야'], ['이다', '다'], ['이니', '니']];
const endOf = raw => (/[?]\s*$/.test(raw) ? '?' : /!\s*$/.test(raw) ? '!' : '.');
const slotWords = (raw, t) => {
  CAPS = new Set((raw.match(/\b[A-Z][a-z]+\b/g) || []).map(w => w.toLowerCase()));
  return t.map((w, j) => (/^\d+$/.test(w) ? { j, ko: w, d: true } : !PRON[w] && !POSS[w] && !DET[w] && !PREP[w] && !WH[w] && !((VERB[w] || coreBase(w) || IRREG_PAST[w]) && (j === 0 || PRON[t[j - 1]] && !POSS[t[j - 1]] || MODAL[t[j - 1]] || ['to', 'do', 'does', 'did', 'not', 'please', 'never'].includes(t[j - 1]))) && nounKo(w) ? { j, ko: nounKo(w) } : null)).filter(Boolean);
};
function slotKo(ko, word) {                      // 정답 한국어에서 word 를 빈칸으로(정확히 한 번 나올 때만)
  if (!ko || ko.split(word).length !== 2) return null;
  const [a, b] = ko.split(word);
  for (let k = PAIRS.length - 1; k >= 0; k--) for (const v of PAIRS[k]) if (b.startsWith(v) && (b.length === v.length || /^[\s.,!?]/.test(b.slice(v.length)))) return `${a}{N|${k}}${b.slice(v.length)}`;
  return `${a}{N}${b}`;
}
export function buildTemplates(pairs) {          // pairs: { en, plain, casual, polite } → [[키, [plain, casual, polite]]]
  const out = new Map();
  for (const p of pairs) {
    const t = tokens(p.en).filter(x => !/[.,!?]/.test(x));
    for (const s of slotWords(p.en, t)) {
      const v = [p.plain, p.casual, p.polite].map(k => slotKo(k, s.ko));
      if (!v.some(Boolean)) continue;
      if (t.length < 2) continue;                                   // 빈칸 말고 낱말이 두 개 이상 있어야 틀로 쓴다("{N}!" 같은 틀은 아무 데나 걸림)
      const key = t.map((w, j) => (j === s.j ? (s.d ? '{D}' : '{N}') : w === 'an' ? 'a' : w)).join(' ') + endOf(p.en);
      if (!out.has(key)) out.set(key, v);
    }
    const sl = globalThis.TWO_SLOT ? slotWords(p.en, t) : [];
    for (let a = 0; a < sl.length; a++) for (let b = a + 1; b < sl.length; b++) {
      const A = sl[a], B = sl[b]; if (A.ko === B.ko || A.ko.includes(B.ko) || B.ko.includes(A.ko)) continue;
      const v = [p.plain, p.casual, p.polite].map(k => { if (!k) return null; const x = slotKo(k, A.ko); if (!x) return null; const y = slotKo(x.replace(/\{N(\|\d+)?\}/, '\u0001$1\u0002'), B.ko); return y ? y.replace(/\{N(\|\d+)?\}/, '{M$1}').replace(/\u0001(\|\d+)?\u0002/, '{N$1}') : null; });
      if (!v.some(Boolean)) continue;
      const key = t.map((w, j) => (j === A.j ? (A.d ? '{D}' : '{N}') : j === B.j ? (B.d ? '{E}' : '{M}') : w === 'an' ? 'a' : w)).join(' ') + endOf(p.en);
      if (!out.has(key)) out.set(key, v);
    }
  }
  return [...out];
}
function fromTemplate(raw, style) {
  if (!TEMPLATES.size) return null;
  const t = tokens(raw).filter(x => !/[.,!?]/.test(x));
  for (const s of slotWords(raw, t)) {
    const key = t.map((w, j) => (j === s.j ? (s.d ? '{D}' : '{N}') : w === 'an' ? 'a' : w)).join(' ') + endOf(raw);
    const v = TEMPLATES.get(key)?.[style];
    if (v) return v.replace(/\{N(?:\|(\d+))?\}/, (_, k) => (k === undefined ? s.ko : josa(s.ko, PAIRS[+k]).replace(/^(.*?)(이에요|예요)$/, '$1$2')));
  }
  if (!globalThis.TWO_SLOT) return null;   // 두 자리 빈칸 틀: 2026-11-26 측정에서 완전 일치 -1 이라 기본은 끔
  const sw = slotWords(raw, t);
  for (let a = 0; a < sw.length; a++) for (let b = a + 1; b < sw.length; b++) {
    const A = sw[a], B = sw[b];
    const key = t.map((w, j) => (j === A.j ? (A.d ? '{D}' : '{N}') : j === B.j ? (B.d ? '{E}' : '{M}') : w === 'an' ? 'a' : w)).join(' ') + endOf(raw);
    const v = TEMPLATES.get(key)?.[style];
    if (v) { const fill = (x, ko) => (_, k) => (k === undefined ? ko : josa(ko, PAIRS[+k])); return v.replace(/\{N(?:\|(\d+))?\}/, fill(v, A.ko)).replace(/\{M(?:\|(\d+))?\}/, fill(v, B.ko)); }
  }
  return null;
}

// ---------- 이어진 문장: 연결어에서 절을 나눈다 ----------
const OBJ_PRON = new Set(['me', 'him', 'them', 'us', 'her']);
const verbLike = (x, nx) => !!x && (SENT_TECH && TECH_VERB[x] || VERB[x] || IRREG_PAST[x] || PARTICIPLE[x] && x !== 'been' || VERB[lemma(x)] && lemma(x) !== x || PHRASAL[x + ' ' + nx] || /[a-z]{3,}ed$/.test(x) && !NOUN[x] && !ADJ[x] && lemma(x) !== x && /다$/.test(WIKI.d[lemma(x)]?.v?.[0] || '')) && !PRON[x];
function clauseStart(tk) {
  if (!tk.length) return false;
  if (/^(now|then|today|tomorrow|yesterday|later|soon|still|suddenly|finally|also|sometimes|often|usually)$/.test(tk[0]) && tk[1] && PRON[tk[1]] && !OBJ_PRON.has(tk[1])) return clauseStart(tk.slice(1));
  if (tk[0] === 'there' && BE.has(tk[1])) return true;
  if (PRON[tk[0]] && !OBJ_PRON.has(tk[0])) return !!tk[1] && (BE.has(tk[1]) || MODAL[tk[1]] || ['do', 'does', 'did', 'have', 'has', 'had', 'not'].includes(tk[1]) || verbLike(tk[1], tk[2]) || !!coreBase(tk[1]));
  if (!PRON[tk[0]] && !DET[tk[0]] && !FUNC.has(tk[0]) && nounKo(tk[0]) && (BE.has(tk[1]) || MODAL[tk[1]] || ['does', 'did', 'has', 'have'].includes(tk[1]) && tk[2])) return true;
  if (CAPS.has(tk[0]) && NAME[tk[0]] && tk[1] && (BE.has(tk[1]) || MODAL[tk[1]] || ['do', 'does', 'did', 'has', 'have', 'had'].includes(tk[1]) || verbLike(tk[1], tk[2]) || coreBase(tk[1]))) return true;
  if (verbLike(tk[0], tk[1]) || tk[0] === 'do' && tk[1] === 'not' || tk[0] === 'please' && verbLike(tk[1], tk[2])) return true;
  if (['the', 'a', 'an', 'my', 'your', 'his', 'her', 'our', 'their', 'this', 'that'].includes(tk[0]) || NOUN[tk[0]])
    return !(tk[0] === 'her' && (VERB[tk[1]] || coreBase(tk[1] || ''))) && tk.slice(1, 5).some((x, k) => (BE.has(x) || MODAL[x] || verbLike(x, tk[k + 2]) && !NOUN[x]) && tk[k] !== 'to');
  return false;
}
const hasVerb = tk => tk.some((x, k) => BE.has(x) || MODAL[x] || verbLike(x, tk[k + 1]) || !NOUN[x] && !PRON[x] && (WIKI.d[lemma(x)]?.v && lemma(x) !== x || IRREG_PAST[x]));
const subjOf = tk => (PRON[tk[0]] && !OBJ_PRON.has(tk[0]) ? tk[0] : null);
const isImpStart = tk => (verbLike(tk[0], tk[1]) && !PRON[tk[0]]) || (tk[0] === 'do' && tk[1] === 'not') || tk[0] === 'please' || tk[0] === 'never';
const CONJ = { and: 'go', but: 'jiman', so: 'seo', or: 'na', because: 'seo', when: 'ttae', if: 'myeon', since: 'seo', as: 'seo', although: 'jiman', though: 'jiman', while: 'myeonseo', once: 'myeon', until: 'kkaji', before: 'jeone', after: 'hue', unless: 'aneumyeon', 'in case': 'myeon', 'as soon as': 'jamaja', 'every time': 'ttaemada', 'each time': 'ttaemada', whenever: 'ttaemada' };
const SUBORD = new Set(['as soon as', 'in case', 'because', 'when', 'if', 'since', 'although', 'though', 'while', 'until', 'before', 'after', 'unless']);   // 뒤 절을 한국어 앞으로 돌린다
function splitClauses(raw) {
  const s = raw.trim();
  // If/When/Because X, Y
  const lead = /^(if|when|because|since|as soon as|in case|as|although|though|while|once|until|before|after|unless|every time|each time|whenever)\s+([^,]+),\s*(.+)$/i.exec(s);
  const fs0 = x => (tokens(x)[0] || '').toLowerCase();
  if (lead) return { first: lead[2], conn: lead[1].toLowerCase() === 'while' && fs0(lead[2]) !== fs0(lead[3]) ? 'dongan' : CONJ[lead[1].toLowerCase()], second: lead[3], lead: true };
  const re = /,?\s+\b(and|but|so|or|because|when|if|since|although|though|while|until|before|after|unless|as soon as)\b\s+/gi;
  let m;
  while ((m = re.exec(s))) {
    const L = s.slice(0, m.index), R = s.slice(m.index + m[0].length), w = m[1].toLowerCase();
    const lt = tokens(L).filter(x => !/[.,!?]/.test(x)), rt = tokens(R).filter(x => !/[.,!?]/.test(x));
    if (!hasVerb(lt) || !clauseStart(rt)) continue;
    if (w === 'and' && /\bdrag$/i.test(L.trim()) && /^drop\b/i.test(R)) continue;
    if (w === 'so' && !/,\s*$/.test(s.slice(0, m.index + 1)) && !(PRON[rt[0]] && !OBJ_PRON.has(rt[0])) && !['the', 'my', 'your', 'his', 'her', 'our', 'their'].includes(rt[0]) && !CAPS.has(rt[0])) continue;
    if (['if', 'when'].includes(w) && ['wonder', 'know', 'ask', 'asked', 'see', 'sure', 'tell', 'check', 'wondered', 'knew'].includes(lt.at(-1))) continue;
    if (SUBORD.has(w)) return { first: R, conn: w === 'while' && fs0(R) !== fs0(L) ? 'dongan' : CONJ[w], second: L, sub: true };
    return { first: L, conn: CONJ[w], second: R, shared: !isImpStart(lt) && isImpStart(rt) && !(PRON[rt[0]]) };
  }
  return null;
}
// 사전 형용사 뜻이 관형형(가까운·큰·비좁은·충실한)일 때 원형으로: 운 → ㅂ다, 한 → 하다, 은 → 다, ㄴ 받침 → 받침 떼고 다
function attrToBase(x) {
  if (!/^[가-힣]{1,6}$/.test(x)) return null;
  if (/한$/.test(x)) return x.slice(0, -1) + '하다';
  if (/운$/.test(x) && x.length >= 2) { const p = x.slice(0, -1), c = p.charCodeAt(p.length - 1) - 0xac00; if (c >= 0 && c % 28 === 0) return p.slice(0, -1) + String.fromCharCode(0xac00 + c + 17) + '다'; }
  if (/은$/.test(x) && x.length >= 2) return x.slice(0, -1) + '다';
  const c = x.charCodeAt(x.length - 1) - 0xac00; if (c >= 0 && c % 28 === 4) return x.slice(0, -1) + String.fromCharCode(0xac00 + c - 4) + '다';
  return null;
}
const MORPH_SEEN = new Set();
const IRR_CMP = { better: '더 좋다', best: '가장 좋다', worse: '더 나쁘다', worst: '가장 나쁘다', more: null, most: null, less: null };
function morph(w) {                               // 처음 보는 꼴을 ADV·ADJ 표에 등록: clearly, taller, tallest
  if (MORPH_SEEN.has(w) || w.length < 4) return; MORPH_SEEN.add(w);
  if (w in IRR_CMP) { if (IRR_CMP[w] && !ADJ[w]) ADJ[w] = IRR_CMP[w]; return; }
  if (ADJ[w] || ADV[w] || VERB[w] || NOUN[w] || PRON[w] || WIKI.d[w]) return;
  const base = cands => cands.map(b => [b, ADJ[b] || (WIKI.d[b]?.a?.[0] && /다$/.test(WIKI.d[b].a[0]) ? WIKI.d[b].a[0] : WIKI.d[b]?.a?.[0] ? attrToBase(WIKI.d[b].a[0]) : null)]).find(x => x[1]);
  if (/ly$/.test(w)) { const b = base([w.slice(0, -2), w.slice(0, -3) + 'y', w.slice(0, -2) + 'e', w.slice(0, -4), w.slice(0, -1) + 'e', w.slice(0, -4) + 'le']); if (b) { ADV[w] = /적이다$/.test(b[1]) ? b[1].replace(/이다$/, '으로') : stemOf(b[1]) + '게'; return; } const nb = [w.slice(0, -2), w.slice(0, -4) + 'al', w.slice(0, -3) + 'y'].map(x => WIKI.d[x]?.n?.[0]).find(x => x && /^[가-힣]{2,4}$/.test(x) && !/적$/.test(x)); if (nb && /ally$/.test(w)) ADV[w] = nb + '적으로'; return; }
  if (/^un[a-z]{3,}ed$/.test(w)) { const r = w.slice(2, -2); const b0 = [r, r + 'e', r.replace(/(.)\1$/, '$1'), r.replace(/i$/, 'y')].find(y => TECH_VERB[y] || VERB[y]?.b || /다$/.test(WIKI.d[y]?.v?.[0] || '')); if (b0) { const v = TECH_VERB[b0] || VERB[b0]?.b || WIKI.d[b0].v[0]; const m = /^([가-힣]{2,})하다$/.exec(v); if (m && !/^(좋아|싫어|공부|사랑|생각|말|일)$/.test(m[1])) { ADJ[w] = m[1] + '되지 않다'; return; } } }
  if (/est$/.test(w)) { const r = w.slice(0, -3), b = base([r, r + 'e', r.replace(/(.)\1$/, '$1'), r.replace(/i$/, 'y')]); if (b) ADJ[w] = '가장 ' + b[1]; return; }
  if (/er$/.test(w)) { const r = w.slice(0, -2), b = base([r, r + 'e', r.replace(/(.)\1$/, '$1'), r.replace(/i$/, 'y')]); if (b) ADJ[w] = '더 ' + b[1]; }
}
const NUMW = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
function numOf(s) {                               // 'twenty five' · 'twenty-five' · '25' → 25
  s = s.toLowerCase().trim(); if (/^\d+$/.test(s)) return +s;
  const ws = s.split(/[\s-]+/); if (!ws.every(w => w in NUMW)) return null;
  let n = 0; for (const w of ws) n = w === 'hundred' ? (n || 1) * 100 : n + NUMW[w]; return n;
}
const numJosa = (n, pair) => String(n) + ('013678'.includes(String(n).slice(-1)) ? pair[0] : pair[1]);
const NUMRE = '(\\d+|(?:[a-z]+[ -])?[a-z]+)';
function numberSentence(raw, style) {
  const s = raw.trim();
  let m = new RegExp(`^${NUMRE} (times|plus|minus|divided by) ${NUMRE} (?:is|are|equals|makes) ${NUMRE}[.!]?$`, 'i').exec(s);
  if (m) { const a = numOf(m[1]), b = numOf(m[3]), c = numOf(m[4]); if (a != null && b != null && c != null) return `${a} ${{ times: '곱하기', plus: '더하기', minus: '빼기', 'divided by': '나누기' }[m[2].toLowerCase()]} ${numJosa(b, J.topic)} ${c}${('013678'.includes(String(c).slice(-1)) ? ['이다.', '이야', '이에요'] : ['다.', '야', '예요'])[style]}`; }
  m = new RegExp(`^it(?: is|'s)(?: (already|now|almost|only))? ${NUMRE}(?: o'clock)?[.!]?$`, 'i').exec(s);
  if (m && numOf(m[2]) != null && numOf(m[2]) <= 24 && /o'clock|already|almost/i.test(s)) return ({ already: '벌써 ', now: '지금 ', almost: '거의 ', only: '겨우 ' }[(m[1] || '').toLowerCase()] || '') + numOf(m[2]) + ['시다.', '시야', '시예요'][style];
  return null;
}
function heading(raw, style) {
  if (TOP_LOWER && !LBL_DEPTH) { LBL_DEPTH++; try { const r0 = raw.trim(); const sub = x => { const ws = x.split(/\s+/); const parts = ws.map(y => TECH_NOUN[y] || nounKo(y) || (unkWord(y) ? y : '')); const h = (ws.length === 1 && TECH_NOUN[x]) || heading(x, style) || (parts.every(Boolean) ? parts.join(' ') : ''); return h && /[가-힣]/.test(h) && !/  /.test(h) && !/undefined/.test(h) && !(h.match(/[a-z]{3,}/g) || []).some(w => !unkWord(w)) ? h : null; };
    const sub2 = x => { const dm = /^(this|that|the) (?!following\b)(.+)$/.exec(x); if (dm) { const h = sub(dm[2]); return h ? { this: '이 ', that: '그 ', the: '' }[dm[1]] + h : null; } return sub(x) || (x.split(/\s+/).every(unkWord) ? x : null); };
    if (/^the [a-z]/.test(r0) && r0.split(' ').length >= 2 && !/^the (end|same|best|most|first|last|rest|other|others|one|ones)$/.test(r0)) { LBL_DEPTH--; let h; try { h = heading(r0.slice(4), style); } finally { LBL_DEPTH++; } if (h && /[가-힣]/.test(h) && !(h.match(/[a-z]{3,}/g) || []).some(w => !unkWord(w) || adjBase(w) || /est$/.test(w))) return h; }
    let m = /^(.+?) of the (day|week|month|year)$/.exec(r0); if (m) { const h = sub(m[1]); if (h) return `${{ day: '오늘', week: '이번 주', month: '이달', year: '올해' }[m[2]]}의 ${h}`; }
    if (r0 === 'minor') return '사소'; if (r0 === 'major') return '주요';
    m = /^mark (?:(?:this |the )?edit |it )?as (minor|major)(?: edits?)?$/.exec(r0); if (m) return `${m[1] === 'minor' ? '사소한' : '주요'} 편집으로 표시`;
    m = /^([a-z]+) (module|modules|mode|permission|permissions)$/.exec(r0); if (m && TECH_VERB[m[1]] && /하다$/.test(TECH_VERB[m[1]]) && !NOUN[m[1]] && !TECH_NOUN[m[1]] && !ADJ[m[1]]) { const N = sub(m[2]); if (N) return `${TECH_VERB[m[1]].slice(0, -2)} ${N}`; }
    const reH = x => { LBL_DEPTH--; let h; try { h = heading(x, style); } finally { LBL_DEPTH++; } return h && /[가-힣]/.test(h) && !/  |^ | $/.test(h) && !(h.match(/[a-z]{3,}/g) || []).some(w => !unkWord(w) || adjBase(w)) ? h : null; };
    const ppK = w => { const IR = { sent: '보낸', read: '읽은', paid: '지불된', sold: '판매된', built: '빌드된', kept: '보관된', held: '보류된', given: '주어진', needed: '필요한', required: '필요한', left: '남은', shown: '표시된', known: '알려진', written: '작성된', chosen: '선택된', taken: '사용된', made: '만들어진' }; if (IR[w]) return IR[w]; const b0 = PARTICIPLE[w] || IRREG_PAST[w] || [w.replace(/ed$/, ''), w.replace(/d$/, ''), w.replace(/(.)\1ed$/, '$1'), w.replace(/ied$/, 'y')].find(x => x !== w && (TECH_VERB[x] || VERB[x]?.b || WIKI.d[x]?.v?.some(z => /^[가-힣]{1,4}하다$/.test(z)))); if (!b0) return null; const k = TECH_VERB[b0] || (/하다$/.test(VERB[b0]?.b || '') ? VERB[b0].b : null) || WIKI.d[b0]?.v?.find(z => /^[가-힣]{1,4}하다$/.test(z)); if (k && /하다$/.test(k) && !/ /.test(k)) return k.slice(0, -2) + '된'; const k2 = VERB[b0]?.b || TECH_VERB[b0]; return k2 && /^[가-힣]{2,4}다$/.test(k2) ? connect(k2, { conn: 'adn', tense: 'past', mood: 'decl' }) : null; };
    if (/^no /.test(r0)) {
      let q = r0.replace(/^no (\S+(?: \S+){0,2}) (?:is|are|was|were) /, 'no $1 ');
      m = /^no longer (.+)$/.exec(q); if (m) { const x = m[1]; if (/^(available|supported)$/.test(x)) return `더 이상 ${x === 'available' ? '사용할 수 없음' : '지원되지 않음'}`; const mm = /^an? (.+)$/.exec(x); if (mm) { const X = sub2(mm[1]); if (X) return `더 이상 ${josa(X, J.subj)} 아님`; } if (/(ed|en)$/.test(x)) { const A = ppK(x); if (A) return `더 이상 ${A.replace(/된$/, '되')}지 않음`; } }
      m = /^no more (.+)$/.exec(q); if (m) { const X = sub2(m[1]) || reH(m[1]); if (X) return `${X} 더 없음`; }
      m = /^no (.+?) yet$/.exec(q); if (m) { const X = sub2(m[1]) || reH(m[1]); if (X) return `아직 ${X} 없음`; }
      m = /^no ([a-z]+(?: [a-z]+){0,2}) ([a-z]+(?:ed|en)|given|shown|known|left|made|taken|written|chosen|sent|read|paid|sold|built|kept|held)$/.exec(q); if (m && !/^(red|bed|speed|feed|seed|need|weed|garden|children|kitchen|token|chicken|linen|screen|green|seen)$/.test(m[2])) { const X = sub2(m[1]), A = m[2] === 'found' ? null : ppK(m[2]); if (X && m[2] === 'found') return `${josa(X, J.obj)} 찾을 수 없음`; if (X && A) return `${A} ${X} 없음`; }
      m = /^no ([a-z]+(?: [a-z]+){0,2}) (for|from|on|in|between|with|by|to|of) (.+)$/.exec(q); if (m) { const dm = /^(this|these|that|those|the|a|an|your|my|all) (.+)$/.exec(m[3]); const det = dm ? ({ this: '이 ', these: '이 ', that: '그 ', those: '그 ', your: '내 ', my: '내 ', all: '모든 ' }[dm[1]] || '') : ''; const yr = dm ? dm[2] : m[3]; const X = sub2(m[1]), Y = /^(you|me|us)$/.test(yr) ? '__ME__' : sub2(yr) || reH(yr); if (X && Y === '__ME__') return `내 ${X} 없음`; if (X && Y) { const P = { for: '에 대한', from: '의', on: '에', in: '에', between: ' 사이에', with: '이 있는', by: '의', to: '에 대한', of: '의' }[m[2]]; if (m[2] === 'with') return `${josa(Y, J.subj)} 있는 ${X} 없음`; return `${det}${Y}${P} ${X} 없음`.replace(/ 사이에 /, ' 사이에 '); } }
      if (q !== r0) { const h = reH(q); if (h) return h; }
      m = /^no ([a-z0-9]+)$/.exec(q); if (m && unkWord(m[1]) && !NOUN[m[1]]) return `${/^[a-z]{2,4}$/.test(m[1]) && !/[aeiou]/.test(m[1].slice(1)) ? m[1].toUpperCase() : m[1]} 없음`;
    }
    m = /^(type|types|kind|kinds|sort) of (?:the |this |a |an )?([a-z].*)$/.exec(r0); if (m) { const X = sub2(m[2]); if (X) return `${X} 유형`; }
    m = /^(?:the )?(total )?number of ([a-z]+(?: [a-z]+)?) (remaining|left|selected|found|used|shown|displayed|available)$/.exec(r0); if (m) { const N = sub(m[2]); const A = { remaining: '남은', left: '남은', selected: '선택한', found: '찾은', used: '사용한', shown: '표시된', displayed: '표시된', available: '사용 가능한' }[m[3]]; if (N) return `${m[1] ? '전체 ' : ''}${A} ${N} 수`; }
    m = /^(filter|filters|sort|group|search|browse|list|order|select|show|view|count) by (.+)$/.exec(r0); if (m) { const h = ({ month: '월', months: '월', year: '연도', years: '연도', day: '일', days: '일', week: '주', weeks: '주', hour: '시간', hours: '시간' })[m[2]] || sub(m[2]); if (h) { const k = m[1]; return /^(sort|order)$/.test(k) ? `${h}순 정렬` : k === 'search' ? `${josa(h, J.to)} 검색` : `${h}별 ${{ filter: '필터', filters: '필터', group: '묶기', browse: '둘러보기', list: '목록', select: '선택', show: '보기', view: '보기', count: '개수' }[k]}`; } }
    m = /^(.+?) not (in|on|found|attached|available|allowed|supported|set|selected|loaded|installed|connected|valid|saved|defined|specified|enabled|configured)(?: (.+))?$/.exec(r0); if (m) { const h = sub(m[1]) || (/^[a-z][a-z0-9-]{2,}$/.test(m[1]) && unkWord(m[1]) ? m[1] : null); if (h) { if (/^(in|on)$/.test(m[2]) && m[3]) { const h3 = sub(m[3]); if (h3) return `${josa(h, J.subj)} ${h3}에 없음`; } else if (!m[3]) { const P = { found: '찾을 수 없음', attached: '첨부되지 않음', available: '사용할 수 없음', allowed: '허용되지 않음', supported: '지원되지 않음', set: '설정되지 않음', selected: '선택되지 않음', loaded: '불러오지 않음', installed: '설치되지 않음', connected: '연결되지 않음', valid: '유효하지 않음', saved: '저장되지 않음', defined: '정의되지 않음', specified: '지정되지 않음', enabled: '활성화되지 않음', configured: '설정되지 않음' }[m[2]]; if (P) return m[2] === 'found' ? `${josa(h, J.obj)} ${P}` : `${h} ${P}`; } } }
    m = /^(stop|start|begin|finish|resume|pause) ([a-z]+ing)$/.exec(r0); if (m) { const g = m[2], vb = [g.replace(/ing$/, ''), g.replace(/ing$/, 'e'), g.replace(/(.)\1ing$/, '$1')].find(x => TECH_VERB[x] || VERB[x]?.b || GER_V[x]); if (vb) { const v = TECH_VERB[vb] || GER_V[vb] || VERB[vb].b; return `${/하다$/.test(v) ? v.slice(0, -2) : v.replace(/다$/, '기')} ${{ start: '시작', begin: '시작', stop: '중지', finish: '완료', resume: '재개', pause: '일시 중지' }[m[1]]}`; } }
    m = /^(.+?) - (.+)$/.exec(r0); if (m) { const A = heading(m[1], style) || sub(m[1]), B = heading(m[2], style) || sub(m[2]); if (A && B && !/[a-z]{3,}/.test(A + B) && (r0.match(/\d+/g) || []).every(n => (A + B).includes(n))) return `${A} - ${B}`; }
    m = /^(?:return|go back|back|get back) to (.+)$/.exec(r0); if (m) { const h = sub2(m[1]); if (h) return `${josa(h, J.to)} 돌아가기`; }
    m = /^mark (?:(all|this|these|the|selected) )?((?:[a-z]+ ){0,2}?)?as (un|not )?([a-z]+)$/.exec(r0); if (m) { const pp = m[4]; const IRRPP = { read: 'read', seen: 'see', done: 'do', known: 'know', found: 'find', sent: 'send', made: 'make', written: 'write', taken: 'take' }; const cands = IRRPP[pp] ? [IRRPP[pp]] : [pp.replace(/ed$/, ''), pp.replace(/d$/, ''), pp.replace(/(.)\1ed$/, '$1'), pp.replace(/ied$/, 'y')]; const vb = cands.find(x => TECH_VERB[x] || VERB[x] || WIKI.d[x]?.v); const kb = vb && (TECH_VERB[vb] || VERB[vb]?.b || WIKI.d[vb]?.v?.[0]); const DONE = { done: '완료된', complete: '완료된', completed: '완료된', finished: '완료된' }[pp]; const adj0 = DONE || (!kb && !m[3] ? sub2(pp) : null); if (DONE || kb || adj0 && /[은한된본운]$/.test(adj0) && !/\s/.test(adj0)) { const adn = DONE ? DONE : kb ? (m[3] ? stemOf(kb) + '지 않은' : attrib(kb)) : adj0; let obj = ''; if (m[2] && m[2].trim()) { const o = sub(m[2].trim()); if (!o) obj = null; else obj = josa(({ all: '모든 ', this: '이 ', these: '이 ' }[m[1]] || '') + o, J.obj) + ' '; } else if (m[1] === 'all') obj = '모두 '; if (obj !== null) return `${obj}${adn} 것으로 표시`; } }
    m = /^(mark|remove|save|export|set|open|view|log in|sign in|run|keep|treat|use|share|add|send|import|download|print) (?:it |this |them )?as (.+)$/.exec(r0); if (m) { const v = TECH_VERB[m[1].replace(' ', '')] || TECH_VERB[m[1]] || GER_V[m[1]] || VERB[m[1]]?.b; const h = sub2(m[2]); if (v && h) return `${josa(h, J.to)} ${/하다$/.test(v) ? v.slice(0, -2) : v.replace(/다$/, '기')}`; }
    m = /^(oldest|newest|latest|old|new|recent|earliest|largest|smallest|biggest) first$/.exec(r0); if (m) return `${{ oldest: '오래된', old: '오래된', newest: '최신', new: '최신', latest: '최신', recent: '최신', earliest: '이른', largest: '큰', biggest: '큰', smallest: '작은' }[m[1]]} 순`;
    m = /^(?:has|have) (?!no\b)([a-z].*)$/.exec(r0); if (m && !/^(been|to|not|already|a lot)\b/.test(m[1])) { const h = sub(m[1]); if (h) return `${h} 있음`; }
    m = /^([a-z]+(?: [a-z]+)?) by ([a-z]+)$/.exec(r0); if (m && !TECH_VERB[m[1].split(' ')[0]] && !VERB[m[1].split(' ')[0]] && !(m[1].includes(' ') && WIKI.d[m[1].split(' ')[0]]?.v) && !/(ed|ing)$/.test(m[1]) && !/^(sort|filter|filters|group|search|browse|list|order|caused|created|made|written|edited|changed|followed|replaced|blocked|signed|sent|owned|used|limited)\b/.test(m[1])) { const A = sub(m[1]), B = ({ month: '월', months: '월', year: '연도', years: '연도', day: '일', days: '일', week: '주', weeks: '주', hour: '시간', hours: '시간' })[m[2]] || sub(m[2]); if (A && B) return `${B}별 ${A}`; }
    const nomV = v => { const k = TECH_VERB[v] || GER_V[v] || VERB[v]?.b || (/다$/.test(WIKI.d[v]?.v?.[0] || '') ? WIKI.d[v].v[0] : null); return k ? (/하다$/.test(k) ? k.slice(0, -2) : k.replace(/다$/, '기')) : null; };
    const ppAdn = w => { const b0 = PARTICIPLE[w] || IRREG_PAST[w] || [w.replace(/ed$/, ''), w.replace(/d$/, ''), w.replace(/(.)\1ed$/, '$1'), w.replace(/ied$/, 'y')].find(x => x !== w && (TECH_VERB[x] || VERB[x]?.b || WIKI.d[x]?.v)); if (!b0) return null; const k = TECH_VERB[b0] || VERB[b0]?.b || WIKI.d[b0].v[0]; return /하다$/.test(k) ? k.slice(0, -2) + '된' : null; };
    m = /^no ([a-z]+(?: [a-z]+)?) (selected|modified|applied|found|chosen|added|changed|defined|specified|loaded|configured|installed|enabled|saved|uploaded|created|deleted|assigned)$/.exec(r0); if (m) { const X = sub(m[1]), A = m[2] === 'found' ? null : ppAdn(m[2]); if (X) return m[2] === 'found' ? `${josa(X, J.obj)} 찾을 수 없음` : A ? `${A} ${X} 없음` : null; }
    m = /^([a-z]+(?: [a-z]+){0,2}) failed$/.exec(r0); if (m) { const ws = m[1].split(' '); let h = null; if (ws.length === 1) h = nomV(ws[0]) || TECH_NOUN[ws[0]] || nounKo(ws[0]); else if (!/ing$/.test(ws[0]) && ws.every(x => TECH_NOUN[x] || nounKo(x))) h = ws.map(x => TECH_NOUN[x] || nounKo(x)).join(' '); else if (/ing$/.test(ws[0])) { const g = ws[0], vb = [g.replace(/ing$/, ''), g.replace(/ing$/, 'e'), g.replace(/(.)\1ing$/, '$1')].find(x => nomV(x)); const o = sub(ws.slice(1).join(' ')); if (vb && o) h = `${o} ${nomV(vb)}`; } else h = sub(m[1]); if (h && !/[a-z]{3,}/.test(h)) return `${h} 실패`; }
    m = /^(return|go|switch|jump|move|skip|navigate|scroll|convert|change|redirect|proceed|continue) to (.+)$/.exec(r0); if (m) { const X = sub2(m[2]); const v = { return: '돌아가기', go: '이동', switch: '전환', jump: '이동', move: '이동', skip: '건너뛰기', navigate: '이동', scroll: '스크롤', convert: '변환', change: '변경', redirect: '넘겨주기', proceed: '진행', continue: '계속' }[m[1]]; if (X) return `${josa(X, J.to)} ${v}`; }
    m = /^(save|copy|add|send|upload|attach|post|write|print|append|pin|link|subscribe|apply) to (.+)$/.exec(r0); if (m) { const X = sub2(m[2]); const v = nomV(m[1]); if (X && v) return `${X}에 ${v}`; }
    const sub3 = x => sub(x) || (() => { const r = sentence(x, style, { conn: 'adn', inf: true }); return null; })();
    m = /^(?:the )?(total )?number of (.+)$/.exec(r0); if (m) m = [m[0], m[2], m[1]]; if (m) { let X = sub(m[1]); if (!X) { const pp0 = /^([a-z]+(?: [a-z]+)?) ([a-z]+ed|[a-z]+en)$/.exec(m[1]); if (pp0) { const A = ppAdn(pp0[2]), N = sub(pp0[1]); if (A && N) X = `${A} ${N}`; } } if (!X) { const nt0 = /^([a-z]+) to ([a-z]+)(.*)$/.exec(m[1]); if (nt0 && verbInfo(nt0[2])) { const cl = sentence(`${nt0[2]}${nt0[3]}`, style, { conn: 'adnf', inf: true }), N = sub(nt0[1]); if (cl && N && !/[a-z]{3,}/.test(cl)) X = `${cl} ${N}`; } } if (X) return `${m[2] ? '전체 ' : ''}${X} 수`; }
    if (/^top (left|right)$/.test(r0)) return r0.endsWith('left') ? '왼쪽 위' : '오른쪽 위';
    if (/^bottom (left|right)$/.test(r0)) return r0.endsWith('left') ? '왼쪽 아래' : '오른쪽 아래';
    m = /^top ([a-z].*)$/.exec(r0); if (m && !/^(of|to|level|bar|menu|panel|margin)$/.test(m[1])) { const X = sub(m[1]); if (X) return `상위 ${X}`; }
    m = /^only ([a-z].*)$/.exec(r0); if (m) { const X = sub(m[1]) || heading(m[1], style) || (() => { const tk = tokens(m[1]), np = readNP(tk, 0, { style }); return np && np.end >= tk.length ? np.ko : null; })(); if (X && !/[a-z]{3,}/.test(X)) return `${X}만`; }
    m = /^by ([a-z].*)$/.exec(r0); if (m) { const X = sub(m[1]); if (X) return `${X} 기준`; }
    m = /^see ([a-z].*)$/.exec(r0); if (m && m[1] !== 'also') { const X = sub(m[1]) || heading(m[1], style); if (X && !/[a-z]{3,}/.test(X)) return `${X} 보기`; }
    if (r0 === 'see also') return '같이 보기';
    { const NOTFIX = { available: '사용할 수 없음', 'logged in': '로그인하지 않음', 'signed in': '로그인하지 않음', 'logged-in': '로그인하지 않음' }; const nm = /^not (yet )?(.+?)( yet)?$/.exec(r0); if (nm && NOTFIX[nm[2]]) return `${nm[1] || nm[3] ? '아직 ' : ''}${NOTFIX[nm[2]]}`; }
    { const nm = /^not ([a-z-]+)$/.exec(r0); const ta = nm && TECH_ADJ[nm[1]]; if (ta && / 가능한$/.test(ta)) return ta.replace(/ 가능한$/, ' 불가능'); if (ta && /^[가-힣 ]+(된|한)$/.test(ta)) return ta.replace(/된$/, '되지 않음').replace(/한$/, '하지 않음'); }
    const vNeg = w => { const b0 = PARTICIPLE[w] || IRREG_PAST[w] || [w, w.replace(/ed$/, ''), w.replace(/d$/, ''), w.replace(/(.)\1ed$/, '$1'), w.replace(/ied$/, 'y'), w.replace(/ing$/, ''), w.replace(/ing$/, 'e'), w.replace(/(.)\1ing$/, '$1')].find(x => (x !== w || /^(read|set|put|cut)$/.test(w)) && (TECH_VERB[x] || VERB[x]?.b || WIKI.d[x]?.v?.some(z => /^[가-힣]{2,5}다$/.test(z)))); if (!b0) return null; const k = TECH_VERB[b0] || VERB[b0]?.b || WIKI.d[b0].v.find(z => /^[가-힣]{2,5}다$/.test(z)); if (!/다$/.test(k) || / /.test(k)) return null; if (/ing$/.test(w)) return `${stemOf(k)}지 않음`; return /하다$/.test(k) ? k.slice(0, -2) + '되지 않음' : `${stemOf(k)}지 않음`; };
    m = /^not (?:([a-z]+) yet|yet ([a-z]+))$/.exec(r0); if (m) { const w0 = m[1] || m[2]; const A = /(ed|en)$/.test(w0) || PARTICIPLE[w0] ? vNeg(w0) : null; if (A) return `아직 ${A}`; }
    m = /^not ([a-z]+(?:ed|en)) ([a-z]+(?: [a-z]+)?)$/.exec(r0); if (m && !PREP[m[2].split(' ')[0]] && !DET[m[2].split(' ')[0]]) { const A = vNeg(m[1]), N = sub(m[2]); if (A && N && /않음$/.test(A)) return `${A.replace(/음$/, '은')} ${N}`; }
    m = /^not (?:be )?([a-z]+(?:ed|en)) (by|via|through|in|on) (?:any |the |a |an )?([a-z].*)$/.exec(r0); if (m) { const A = vNeg(m[1]), X = sub(m[3]); if (A && X) return `${X}${{ by: '에서', via: '를 통해', through: '를 통해', in: '에서', on: '에서' }[m[2]].replace(/^를/, /[가-힣]$/.test(X) && lastSyll(X).jong ? '을' : '를')} ${A}`.replace(/ (을|를) 통해/, '$1 통해'); }
    m = /^not (in|on|from) (?:the |this |your |any )?([a-z].*)$/.exec(r0); if (m) { const X = sub(m[2]); if (X) return `${X}에 없음`; }
    m = /^not (?:the |a |an )?([a-z]+ [a-z]+(?: [a-z]+)?)$/.exec(r0); if (m) { const ws = m[1].split(' '); if (!ws.some(x => PREP[x] || DET[x] || ADV[x] || x === 'and' || x === 'or') && !ADJ[ws[0]] && !adjBase(ws[0]) && !/(ed|ing|ble|ful|ous|ive|al)$/.test(ws[0]) && !VERB[ws[0]] && !TECH_VERB[ws[0]] && (TECH_NOUN[ws.at(-1)] || TECH_NOUN[sgEn(ws.at(-1))] || nounKo(ws.at(-1)))) { const X = sub(m[1]); if (X) return `${josa(X, J.subj)} 아님`; } }
    m = /^not ([a-z]+ing)$/.exec(r0); if (m) { const A = vNeg(m[1]); if (A) return A; }
    m = /^not (yet )?([a-z]+)$/.exec(r0); if (m) { m.splice(1, 0); const yet = m[1] ? '아직 ' : ''; m[1] = m[2]; const A = ppAdn(m[1]); if (A) return `${yet}${A.replace(/된$/, '되')}지 않음`; const ab = adjBase(m[1]); if (ab && /다$/.test(ab)) return `${stemOf(ab)}지 않음`; }
    m = /^not ([a-z]+)$/.exec(r0); if (m && !ADJ[m[1]] && !adjBase(m[1]) && (/(ed|en)$/.test(m[1]) || PARTICIPLE[m[1]] || IRREG_PAST[m[1]] || /^(read|set|put|cut)$/.test(m[1]))) { const A = vNeg(m[1]); if (A) return A; }
    { const MI = { information: '자세한 정보', info: '자세한 정보', details: '자세한 내용' }; m = /^more (information|info|details)(?: (?:about|on|for|regarding) (?:the |this |these |your |a |an )?([a-z].*))?$/.exec(r0); if (m) { const det = /\b(?:about|on|for) (this|these)\b/.test(r0) ? '이 ' : ''; if (!m[2]) return MI[m[1]]; const X = sub2(m[2]); if (X) return `${det}${X}에 대한 ${MI[m[1]]}`; } }
    m = /^more ([a-z]+(?: [a-z]+)?) (about|on|for|from|in|to) (?:the |this |these |your |a |an )?([a-z].*)$/.exec(r0); if (m && !/^(than|and|or|of)$/.test(m[1])) { const det = /\b(?:about|on|for|from|in) (this|these)\b/.test(r0) ? '이 ' : ''; const N = sub(m[1]), X = sub2(m[3]); if (N && X && !/[a-z]{3,}/.test(N)) { if (m[2] === 'to') { const v = TECH_VERB[m[3]] || VERB[m[3]]?.b; if (v && !m[3].includes(' ')) return `${connect(v, { conn: 'adn', tense: 'fut', mood: 'decl' })} 더 많은 ${N}`.replace(/^/, ''); } else return `${det}${X}${{ about: '에 대한', on: '에 대한', for: '을 위한', from: '의', in: '의' }[m[2]].replace(/^을/, lastSyll(X.replace(/[^가-힣]/g, '') || '가').jong ? '을' : '를')} 더 많은 ${N}`; } }
    m = /^more (about|on|from) (?:the |this |these |your )?([a-z].*)$/.exec(r0); if (m) { const det = /\b(this|these)\b/.test(r0) ? '이 ' : ''; const X = sub2(m[2]); if (X) return `${det}${X}${m[1] === 'from' ? '에서' : '에 대해'} 더 보기`; }
    if (r0 === 'more than') return '이상';
    m = /^more than (\d+)\s*([kmgt]i?b|bytes?|%|[a-z]+)?$/.exec(r0); if (m) { const u = m[2] ? (/^[kmgt]i?b$/.test(m[2]) ? m[2].toUpperCase().replace('IB', 'iB') : /^bytes?$/.test(m[2]) ? '바이트' : m[2] === '%' ? '%' : sub(m[2])) : ''; if (u !== null) return `${m[1]}${u && !/^[%A-Z]/.test(u) ? ' ' : ''}${u || ''} 이상`; }
    m = /^more ([a-z]+) (nearby|near you|near your location|around you)$/.exec(r0); if (m) { const N = sub(m[1]); if (N) return `${m[2] === 'near your location' ? '사용자 위치의 ' : ''}더 많은 주변 ${N}`; }
    m = /^not an? ([a-z].*)$/.exec(r0); if (m) { const X = sub(m[1]); if (X) return `${josa(X, J.subj)} 아님`; }
    m = /^([a-z]+) ([a-z]+)$/.exec(r0); if (m && /^(type|types|reason|results|result|summary|mode|status|level|id|size|timeout|duration|period|count|limit|expiry|rate|speed|method|format|style)$/.test(m[2]) && !DET[m[1]] && !PRON[m[1]] && !ADJ[m[1]]) { const v1 = TECH_VERB[m[1]] || VERB[m[1]]?.b; const n1 = TECH_NOUN[m[1]] || (v1 && /하다$/.test(v1) ? v1.slice(0, -2) : null) || nounKo(m[1]); const n2 = TECH_NOUN[m[2]] || nounKo(m[2]); if (n1 && n2 && !/[a-z]/.test(n1 + n2) && (v1 || TECH_NOUN[m[1]])) return `${n1} ${n2}`; }
    if (r0 === 'back') return '뒤로';
    m = /^(already |currently |not )?in use$/.exec(r0); if (m) return `${{ 'already ': '이미 ', 'currently ': '현재 ', 'not ': '' }[m[1] || ''] || ''}${m[1] === 'not ' ? '사용 안 함' : '사용 중'}`;
    if (r0 === 'writing') return '쓰는 중'; if (/^(failed|succeeded|unknown|about|other|others|more|not|after|before|high|low|large|small|empty|pending|read|unread|closed|completed|complete|finished|done|refresh|general|required|optional|missing|available|unavailable|max|maximum|min|minimum|reload|online|offline|learn more|read more|see more|show more)$/.test(r0)) return { failed: '실패', succeeded: '성공', unknown: '알 수 없음', about: '정보', other: '기타', others: '기타', more: '더 보기', not: '아님', after: '이후', before: '이전', high: '높음', low: '낮음', large: '큼', small: '작음', empty: '비었음', pending: '대기 중', read: '읽음', unread: '읽지 않음', missing: '누락됨', available: '사용 가능', unavailable: '사용 불가', max: '최대', maximum: '최대', min: '최소', minimum: '최소', reload: '다시 불러오기', online: '온라인', offline: '오프라인', required: '필수', optional: '선택', closed: '닫힘', completed: '완료', complete: '완료', finished: '완료', done: '완료', refresh: '새로 고침', general: '일반', 'learn more': '더 알아보기', 'read more': '더 읽기', 'see more': '더 보기', 'show more': '더 보기' }[r0];
    m = /^turn (on|off) (.+)$/.exec(r0); if (m) { const X = sub(m[2]) || sub2(m[2]); if (X) return `${X} ${m[1] === 'on' ? '켜기' : '끄기'}`; }
    m = /^refresh (.+)$/.exec(r0); if (m) { const X = sub(m[1]); if (X) return `${X} 새로 고침`; }
    m = /^([a-z]+(?: [a-z]+)?) only$/.exec(r0); if (m) { const X = sub(m[1]); if (X) return `${X}만`; }
    m = /^([a-z]{3,}(?:ed|en)|found|made|done|seen|shown|chosen|taken|given|written|left|lost|won|kept|held)$/.exec(r0); if (m && !NOUN[r0] && !ADJ[r0] && !/^(paid|sent|built|sold)$/.test(r0)) { const b0 = PARTICIPLE[r0] || IRREG_PAST[r0] || [r0.replace(/ed$/, ''), r0.replace(/d$/, ''), r0.replace(/(.)\1ed$/, '$1'), r0.replace(/ied$/, 'y')].find(x => x !== r0 && (TECH_VERB[x] || VERB[x]?.b)); if (b0) { const k = TECH_VERB[b0] || VERB[b0].b; if (b0 === 'create') return '생성됨'; if (/하다$/.test(k)) return k.slice(0, -2) + '됨'; const st0 = stemOf(k), j0 = lastSyll(st0).jong; return j0 === 'ㄹ' ? st0.slice(0, -1) + String.fromCharCode(st0.charCodeAt(st0.length - 1) - 8 + 10) : j0 ? st0 + '음' : addJong(st0, 'ㅁ') || st0 + 'ㅁ'; } }
    if (/^(previous|next|prev) page$/.test(r0)) return r0.startsWith('next') ? '다음 페이지' : '이전 페이지';
    if (/^turned (on|off)$/.test(r0)) return r0.endsWith('on') ? '켜짐' : '꺼짐';
    if (/^no (matches|matching (?:items|results|entries|pages|entities|records))$/.test(r0)) { const n = r0.split(' ').at(-1); return `일치하는 ${n === 'matches' ? '항목' : sub(n) || '항목'} 없음`; }
    m = /^do not ([a-z]+)(?: (.+))?$/.exec(r0); if (m) { const v = TECH_VERB[m[1]] || VERB[m[1]]?.b || (/다$/.test(WIKI.d[m[1]]?.v?.[0] || '') ? WIKI.d[m[1]].v[0] : null); if (v) { const o = m[2] ? sub(m[2]) : ''; if (o !== null) { const st = stemOf(v); return `${o ? josa(o, J.obj) + ' ' : ''}${/하다$/.test(v) ? v.slice(0, -2) + '하' : st}지 않음`; } } }
    m = /^([a-z]+s) with (no )?(.+)$/.exec(r0); if (m && !TECH_VERB[m[1].replace(/s$/, '')] && !WIKI.d[m[1].replace(/s$/, '')]?.v && !VERB[m[1].replace(/s$/, '')]) { const N = sub(m[1]), X = sub(m[3]); if (N && X) return `${josa(X, J.subj)} ${m[2] ? '없는' : '있는'} ${N}`; }
    m = /^(?:has|have) no (.+)$/.exec(r0); if (m) { const h = sub(m[1]); if (h) return `${h} 없음`; }
    m = /^error (?:while )?([a-z]+ing) (.+)$/.exec(r0); if (m) { const g = m[1], vb = [g.replace(/ing$/, ''), g.replace(/ing$/, 'e'), g.replace(/(.)\1ing$/, '$1')].find(x => TECH_VERB[x] || GER_V[x]); const h = sub(m[2]) || (m[2].split(/\s+/).every(unkWord) ? m[2] : null); if (vb && h) { const v = TECH_VERB[vb] || GER_V[vb]; return `${h} ${/하다$/.test(v) ? v.slice(0, -2) : v.replace(/다$/, '기')} 오류`; } }
  } finally { LBL_DEPTH--; } }
  if (TOP_LOWER) { const r2 = raw.replace(CHUNK_NOUN_RE, m0 => m0.replace(/ /g, '_')); if (r2 !== raw) { if (NOUN[r2]) return NOUN[r2]; raw = r2; } }
  if (TOP_LOWER && /^[a-z]+ [a-z]+$/.test(raw.trim()) && WIKI.d[raw.trim()]?.n && !WIKI.d[raw.trim()].v) return WIKI.d[raw.trim()].n[0];
  if (TOP_LOWER) { const tm = { 'this month': '이번 달', 'this week': '이번 주', 'this year': '올해', 'last month': '지난달', 'last week': '지난주', 'last year': '작년', 'next month': '다음 달', 'next week': '다음 주', 'next year': '내년', today: '오늘', yesterday: '어제', tomorrow: '내일' }[raw.trim()]; if (tm) return tm; }
  if (TOP_LOWER) { const ip = /^(.+?) in progress$/.exec(raw.trim()); if (ip) { const h = heading(ip[1], style) || (w0 => w0.map(x => TECH_NOUN[x] || nounKo(x)).every(Boolean) ? w0.map(x => TECH_NOUN[x] || nounKo(x)).join(' ') : null)(ip[1].split(/\s+/)); if (h && !/[a-z]{3,}/.test(h)) return h.replace(/(하기|기)$/, '') + ' 중'; } }
  if (TOP_LOWER && /^[a-z]+ing$/.test(raw.trim())) { const g = raw.trim(); if (!NOUN[g] && !WIKI.d[g]?.n && !TECH_NOUN[g] && !TECHN[g]?.n) { const bs = [g.replace(/ing$/, ''), g.replace(/ing$/, 'e'), g.replace(/(.)\1ing$/, '$1')]; const b0 = bs.find(x => TECH_VERB[x]); if (b0) { const v = TECH_VERB[b0]; return /하다$/.test(v) ? v.slice(0, -2) + ' 중' : connect(v, { conn: 'adn', tense: 'pres', mood: 'decl' }) + ' 중'; } } }
  if (TOP_LOWER) { const gt = /^go to (.+)$/.exec(raw.trim()); if (gt) { const h = heading(gt[1], style) || gt[1].split(/\s+/).map(x => TECH_NOUN[x] || nounKo(x)).join(' '); if (h && !/[a-z]{3,}/.test(h) && !/  |^ | $/.test(h)) return `${josa(h, J.to)} 이동`; } }
  if (TOP_LOWER) { const vw = /^(very|too|extremely|quite) ([a-z]+)$/.exec(raw.trim()); if (vw && ADJ[vw[2]]) { const a0 = ADJ[vw[2]]; const nm = b => { if (/하다$/.test(b)) return b.replace(/하다$/, '함'); const st0 = stemOf(b), l = st0.slice(-1); if (!isHangul(l)) return b.replace(/다$/, '음'); const sp = split(l); if (!sp.jong) return addJong(st0, 'ㅁ') || st0 + '음'; if (sp.jong === 'ㄹ') return st0.slice(0, -1) + l.replace(l, String.fromCharCode(l.charCodeAt(0) + 2)); if (sp.jong === 'ㅂ' && /[워와]$/.test(aeo(b))) return (addJong(st0.slice(0, -1) + String.fromCharCode(l.charCodeAt(0) - 17) + '우', 'ㅁ')); return st0 + '음'; }; return `${{ very: '매우', too: '너무', extremely: '매우', quite: '꽤' }[vw[1]]} ${nm(a0)}`; } }
  if (TOP_LOWER) { const hd = /^(.+) (hidden|shown|written|chosen|frozen|broken|stolen|hidden)$/.exec(raw.trim()); if (hd) { const h = hd[1].split(/\s+/).map(x => TECH_NOUN[x] || nounKo(x) || (unkWord(x) ? x : null)); if (h.every(Boolean)) return `${h.join(' ')} ${{ hidden: '숨겨짐', shown: '표시됨', written: '작성됨', chosen: '선택됨', frozen: '동결됨', broken: '깨짐', stolen: '도난됨' }[hd[2]]}`; } }
  if (TOP_LOWER) { const nx = /^(?:not|does not|is not|are not)(?: fully)? ([a-z]+)$/.exec(raw.trim()); if (nx) { const x = nx[1]; const FIX = { stated: '명시되지 않음', mentioned: '언급되지 않음', listed: '목록에 없음', given: '주어지지 않음', applicable: '해당 없음', available: '사용할 수 없음', found: '찾을 수 없음', set: '설정되지 않음', ontime: '정시 아님' }; if (FIX[x]) return FIX[x];
    const hv = y => TECH_VERB[y] && /하다$/.test(TECH_VERB[y]) ? TECH_VERB[y] : VERB[y]?.b && /[가-힣]하다$/.test(VERB[y].b) ? VERB[y].b : WIKI.d[y]?.v?.find(z => /^[가-힣]{2,4}하다$/.test(z)) || null;
    if (/ed$/.test(x)) { const b0 = [x.replace(/ed$/, ''), x.replace(/d$/, ''), x.replace(/(.)\1ed$/, '$1'), x.replace(/ied$/, 'y')].filter(y => y !== x).find(hv); if (b0) return hv(b0).slice(0, -2) + '되지 않음'; }
    if (/^does not/.test(raw.trim())) { const v = hv(x) || TECH_VERB[x] || VERB[x]?.b; if (v) return /하다$/.test(v) ? v.slice(0, -2) + '되지 않음' : v.replace(/다$/, '지 않음'); }
    if (/able$/.test(x) && TECH_ADJ[x] && /가능한$/.test(TECH_ADJ[x])) return TECH_ADJ[x].replace(/가능한$/, '불가능');
    const ab = ADJ[x] || (WIKI.d[x]?.a?.[0] && /다$/.test(WIKI.d[x].a[0]) ? WIKI.d[x].a[0] : WIKI.d[x]?.a?.[0] ? attrToBase(WIKI.d[x].a[0]) : null); if (ab && /다$/.test(ab) && !/ /.test(ab)) return ab.replace(/다$/, '지 않음'); } }
  if (TOP_LOWER) { const nv = /^not ([a-z]+ed)$/.exec(raw.trim()); if (nv) { const x = nv[1]; const cs = [x.replace(/ed$/, ''), x.replace(/d$/, ''), x.replace(/(.)\1ed$/, '$1'), x.replace(/ied$/, 'y')].filter(y => y !== x); const hv = y => TECH_VERB[y] && /하다$/.test(TECH_VERB[y]) ? TECH_VERB[y] : VERB[y]?.b && /[가-힣]하다$/.test(VERB[y].b) ? VERB[y].b : WIKI.d[y]?.v?.find(z => /^[가-힣]{2,4}하다$/.test(z)) || null; const b0 = cs.find(hv); if (b0) return hv(b0).slice(0, -2) + '되지 않음'; } }
  if (TOP_LOWER) { const va = /^([a-z]+) (and|or) ([a-z]+)((?: [a-z]+){0,2})$/.exec(raw.trim()); if (va && TECH_VERB[va[1]] && TECH_VERB[va[3]] && !NOUN[va[1]] && !TECH_NOUN[va[1]]) { const v1 = TECH_VERB[va[1]], v2 = TECH_VERB[va[3]]; const obj = va[4].trim(); const oK = obj ? (heading(obj, style) || obj.split(' ').map(x => TECH_NOUN[x] || nounKo(x)).join(' ')) : ''; if (!obj || oK && !/[a-z]{3,}/.test(oK)) { const n2 = /하다$/.test(v2) ? v2.slice(0, -2) + (va[2] === 'and' ? '하기' : '') : v2.replace(/다$/, '기'); const c1 = va[2] === 'and' ? connect(v1, { conn: 'go', tense: 'pres', mood: 'decl' }) : (/하다$/.test(v1) ? v1.slice(0, -2) + ' 또는' : v1.replace(/다$/, '기') + ' 또는'); return `${oK ? josa(oK, J.obj) + ' ' : ''}${c1} ${n2}`.replace(/ 하기$/, ''); } } }
  if (/^how to [a-z]+/i.test(raw.trim()) && raw.trim().split(/\s+/).length <= 6 && !/[.?!]$/.test(raw.trim())) { const ht = /^how to ([a-z]+)((?: [a-z]+){0,3})$/i.exec(raw.trim()); if (ht) { const vb = ht[1].toLowerCase(); const v = TECH_VERB[vb] || VERB[vb]?.b; const obj = ht[2].trim().toLowerCase().replace(/^(the|a|an|your|this) /, ''); let oK = obj ? (heading(obj, style) || obj.split(' ').map(x => TECH_NOUN[x] || nounKo(x)).join(' ')) : ''; { const ow = obj.split(' '); if (oK && ow.length >= 2 && !NOUN[ow[0]] && !TECH_NOUN[ow[0]] && (TECH_ADJ[ow[0]] || adjBase(ow[0]))) { const at = TECH_ADJ[ow[0]] || attrib(adjBase(ow[0])); if (at && !oK.includes(at.replace(/\([^)]*\)/g, '').slice(0, 2))) oK = at.replace(/\([^)]*\)/g, '') + ' ' + oK.trim(); } } if (v && (!obj || oK && !/[a-z]{3,}/.test(oK))) { const vp = /하다$/.test(v) ? v.slice(0, -2) : connect(v, { conn: 'adn', tense: 'pres', mood: 'decl' }); return `${oK ? (/하다$/.test(v) ? oK.trim() + ' ' : josa(oK.trim(), J.obj) + ' ') : ''}${vp} 방법`.trim(); } } }
  if (TOP_LOWER) { const nt = /^([a-z]+(?: [a-z]+)?) to ([a-z]+)$/.exec(raw.trim()); if (nt && (TECH_VERB[nt[2]] || VERB[nt[2]]?.b) && !/^(go|back|return|add|switch|move|jump|send|copy|link|reply|respond|welcome|how|what|where|when|ways)$/.test(nt[1].split(' ')[0])) { const ns0 = nt[1].split(' ').map(x => TECH_NOUN[x] || TECH_NOUN[sgEn(x)] || nounKo(x)); if (ns0.every(Boolean) && !/[a-z]{3,}/.test(ns0.join(' '))) { const v = TECH_VERB[nt[2]] || VERB[nt[2]].b; return `${connect(v, { conn: 'adn', tense: 'fut', mood: 'decl' })} ${ns0.join(' ')}`; } } }
  if (TOP_LOWER) { const nw = /^([a-z]+(?: [a-z]+)?) (without|with no) ([a-z]+(?: [a-z]+)?)$/.exec(raw.trim()); if (nw) { const A = nw[1].split(' ').map(x => TECH_NOUN[x] || TECH_NOUN[sgEn(x)] || nounKo(x)), B = nw[3].split(' ').map(x => TECH_NOUN[x] || TECH_NOUN[sgEn(x)] || nounKo(x)); if (A.every(Boolean) && B.every(Boolean) && !/[a-z]{3,}/.test(A.join(' ') + B.join(' '))) return `${B.join(' ')} 없는 ${A.join(' ')}`; } }
  if (TOP_LOWER) { const rv = /^(recently|most|least|frequently|commonly|newly) ([a-z]+ed) ([a-z]+(?: [a-z]+)?)$/.exec(raw.trim()); if (rv) { const x = rv[2]; const cs = [x.replace(/ed$/, ''), x.replace(/d$/, ''), x.replace(/(.)\1ed$/, '$1'), x.replace(/ied$/, 'y')].filter(y => y !== x); const b0 = cs.find(y => TECH_VERB[y] || VERB[y]?.b); const N = rv[3].split(' ').map(y => TECH_NOUN[y] || TECH_NOUN[sgEn(y)] || nounKo(y)); if (b0 && N.every(Boolean)) { const v = TECH_VERB[b0] || VERB[b0].b; const ad = { recently: '최근에', most: '가장 많이', least: '가장 적게', frequently: '자주', commonly: '흔히', newly: '새로' }[rv[1]]; const pv = /^([가-힣]{2,})하다$/.exec(v); return `${ad} ${pv && !/^(방문|검색|구매|시청|구독|좋아|싫어|공부|여행)$/.test(pv[1]) && !(rv[1] === 'recently' && pv[1] === '사용') ? pv[1] + '된' : connect(v, { conn: 'adn', tense: 'past', mood: 'decl' })} ${N.join(' ')}`; } } }
  if (TOP_LOWER) { const of = /^(?:the )?([a-z]+(?: [a-z]+)?) of (?:the |this |these |all |your |my )?([a-z]+(?: [a-z]+)?)$/.exec(raw.trim()); if (of && !/^(one|some|all|most|none|any|each|both|part|lots|kind|sort|type|out|end)$/.test(of[1])) { const det = /\bof (this|these)\b/.test(raw) ? '이 ' : /\bof (your)\b/.test(raw) ? '내 ' : ''; const A = of[1].split(' ').map(x => TECH_NOUN[x] || TECH_NOUN[sgEn(x)] || nounKo(x)), B = of[2].split(' ').map(x => TECH_NOUN[x] || TECH_NOUN[sgEn(x)] || nounKo(x) || (unkWord(x) ? x : null)); if (A.every(Boolean) && B.every(Boolean) && !/[a-z]{3,}/.test(A.join(' ') + stripUnk(B.join(' '), of[2].split(' ')))) return A.join(' ') === B.join(' ') ? `${det}${B.join(' ')}의 ${A.join(' ')}` : `${det}${B.join(' ')} ${A.join(' ')}`; } }
  if (TOP_LOWER && /^incomplete$/.test(raw.trim())) return '미완성';
  if (TOP_LOWER) { const al = /^(already|not yet|successfully) ([a-z]+ed)$/.exec(raw.trim()); if (al) { const x = al[2]; const cs = [x.replace(/ed$/, ''), x.replace(/d$/, ''), x.replace(/(.)\1ed$/, '$1'), x.replace(/ied$/, 'y')].filter(y => y !== x); const b0 = cs.find(y => TECH_VERB[y] && /하다$/.test(TECH_VERB[y]) || VERB[y]?.b && /[가-힣]하다$/.test(VERB[y].b)); if (b0) { const v = TECH_VERB[b0] && /하다$/.test(TECH_VERB[b0]) ? TECH_VERB[b0] : VERB[b0].b; return `${{ already: '이미', 'not yet': '아직', successfully: '성공적으로' }[al[1]]} ${v.slice(0, -2)}${al[1] === 'not yet' ? '되지 않음' : '됨'}`; } } }
  if (TOP_LOWER) { const so = /^([a-z]+) only ([a-z]+(?: [a-z]+)?)$/.exec(raw.trim()); if (so && (TECH_VERB[so[1]] || LABEL_VERB.has(so[1]))) { const v = TECH_VERB[so[1]] || VERB[so[1]]?.b; const N = so[2].split(' ').map(x => TECH_NOUN[x] || TECH_NOUN[sgEn(x)] || nounKo(x)); if (v && N.every(Boolean) && !/[a-z]{3,}/.test(N.join(' '))) return `${N.join(' ')}만 ${/하다$/.test(v) ? v.slice(0, -2) : v.replace(/다$/, '기')}`; } }
  if (TOP_LOWER) { const ab = /^about (?:the |this |our |your )?([a-z]+(?: [a-z]+){0,2})$/.exec(raw.trim()); if (ab) { const det = /^about this /.test(raw.trim()) ? '이 ' : ''; const h = heading(ab[1], style) || ab[1].split(' ').map(x => TECH_NOUN[x] || TECH_NOUN[sgEn(x)] || nounKo(x) || (unkWord(x) ? x : null)).join(' '); if (h && !/(^| )( |$)/.test(h) && !/[a-z]{3,}/.test(stripUnk(h, ab[1].split(' ')))) return `${det}${h} 정보`; } }
  if (TOP_LOWER && raw.trim() === 'all') return '모두';
  if (TOP_LOWER) { const lv = /^([a-z]+ly) ([a-z]+(?: [a-z]+){0,3})$/.exec(raw.trim()); if (lv && ADV[lv[1]] && (TECH_VERB[lv[2].split(' ')[0]] || LABEL_VERB.has(lv[2].split(' ')[0]))) { const h = heading(lv[2], style); if (h && !/[a-z]{3,}/.test(h)) return `${ADV[lv[1]].replace(/으로$|로$/, '')} ${h}`; } }
  if (TOP_LOWER) { const va = /^([a-z]+) all((?: (?:as|to|in|from|with) [a-z]+(?: [a-z]+)?)?)$/.exec(raw.trim()); if (va && (TECH_VERB[va[1]] || LABEL_VERB.has(va[1]))) { const v = TECH_VERB[va[1]] || VERB[va[1]]?.b; const tail = va[2].trim(); const tk = tail ? heading(tail.replace(/^(as|to|in|from|with) /, ''), style) || tail.split(' ').slice(1).map(x => TECH_NOUN[x] || TECH_NOUN[sgEn(x)] || nounKo(x)).join(' ') : ''; const pr = tail ? ({ as: J.to, to: J.to, in: null, from: null, with: null })[tail.split(' ')[0]] : null; if (v && (!tail || tk && !/[a-z]{3,}/.test(tk))) return `모두 ${tail ? (pr ? josa(tk, pr) : tk + ({ in: '에서', from: '에서', with: '로' })[tail.split(' ')[0]]) + ' ' : ''}${/하다$/.test(v) ? v.slice(0, -2) : v.replace(/다$/, '기')}`; } }
  if (TOP_LOWER) { const rl = /^(rotate|turn|move|align|scroll|shift) (left|right|up|down)$/.exec(raw.trim()); if (rl) { const v = { rotate: '회전', turn: '회전', move: '이동', align: '정렬', scroll: '스크롤', shift: '이동' }[rl[1]], d0 = { left: '왼쪽으로', right: '오른쪽으로', up: '위로', down: '아래로' }[rl[2]]; return `${d0} ${v}`; } }
  if (TOP_LOWER && /^continue [a-z]+ing$/.test(raw.trim())) { const g = raw.trim().split(' ')[1]; const b = [g.replace(/ing$/, ''), g.replace(/ing$/, 'e'), g.replace(/(.)\1ing$/, '$1')].find(x => TECH_VERB[x] || VERB[x]?.b); const v = b && (TECH_VERB[b] || VERB[b].b); if (v) return '계속 ' + (/하다$/.test(v) ? v.slice(0, -2) + '하기' : v.replace(/다$/, '기')); }
  const w = raw.split(/\s+/), first = w[0].toLowerCase();
  if (w.length >= 2 && /^all$/i.test(w.at(-1)) && TECH_VERB[first]) { const r0 = w.length === 2 ? (ko => /하다$/.test(ko) ? ko.slice(0, -2) : ko.replace(/다$/, '기'))(TECH_VERB[first]) : heading(w.slice(0, -1).join(' '), style); if (r0) return '모두 ' + r0; }
  if (w.length === 1 && (TOP_LOWER || /^[A-Z][a-z]+$/.test(w[0])) && (TECH_VERB[first] || TOP_LOWER && VERB[first]?.b) && !nounKo(first)) { const ko = TECH_VERB[first] || VERB[first].b; return /하다$/.test(ko) ? ko.slice(0, -2) : ko.replace(/다$/, '기'); }
  if (TOP_LOWER && w.length === 1 && /[a-z]{3,}ed$/.test(first) && !NOUN[first] && !WIKI.d[first]?.n) { const cs = [first.replace(/ed$/, ''), first.replace(/d$/, ''), first.replace(/(.)\1ed$/, '$1'), first.replace(/ied$/, 'y'), { paid: 'pay', sent: 'send', built: 'build', made: 'make', lost: 'lose', found: 'find', sold: 'sell', held: 'hold', kept: 'keep', left: 'leave' }[first]].filter(Boolean); const b = cs.find(x => TECH_VERB[x] || VERB[x]?.b); const ko = b && (TECH_VERB[b] || VERB[b].b); if (ko && /하다$/.test(ko)) return ko.slice(0, -2) + '됨'; }
  if (TOP_LOWER && w.length >= 1 && w.length <= 4 && /^(disabled|enabled)$/.test(w.at(-1))) { const st0 = w.at(-1) === 'disabled' ? '비활성화됨' : '활성화됨'; if (w.length === 1) return st0; const head = heading(w.slice(0, -1).join(' '), style) || w.slice(0, -1).map(x => TECH_NOUN[x] || nounKo(x) || (unkWord(x) ? x : null)).join(' '); if (head && !/(^| )( |$)/.test(head) && !/[a-z]{3,}/.test(stripUnk(head, w))) return `${head} ${st0}`; }
  if (TOP_LOWER && w.length === 1 && TECH_ADJ[first] && !/[은는인한된운]$/.test(TECH_ADJ[first])) return TECH_ADJ[first];
  if (TOP_LOWER && w.length === 1) { const fx = { paid: '지불됨', used: '사용됨', unused: '사용되지 않음', red: '빨간색', green: '초록색', blue: '파란색', yellow: '노란색', black: '검은색', white: '흰색', gray: '회색', grey: '회색', orange: '주황색', purple: '보라색', pink: '분홍색', brown: '갈색', cyan: '청록색', magenta: '자홍색' }[first]; if (fx) return fx; }
  if (TOP_LOWER && w.length === 1 && { paid: 1, sent: 1, built: 1, sold: 1 }[first]) { const b = { paid: 'pay', sent: 'send', built: 'build', sold: 'sell' }[first]; const ko = TECH_VERB[b] || VERB[b]?.b; if (ko && /하다$/.test(ko)) return ko.slice(0, -2) + '됨'; }
  if (TOP_LOWER && w.length >= 3 && first === 'failed' && w[1] === 'to') { const r0 = heading(w.slice(2).join(' '), style); const b = w[2]; const ko = TECH_VERB[b] || VERB[b]?.b; if (w.length === 3 && ko) return (/하다$/.test(ko) ? ko.slice(0, -2) : ko.replace(/다$/, '기')) + ' 실패'; if (r0 && !/[a-z]/.test(r0)) return r0 + ' 실패'; }
  if (TOP_LOWER && w.length >= 2 && /ed$/.test(w.at(-1)) && !/ed$/.test(first)) { const lw = w.at(-1); const cs = [lw.replace(/ed$/, ''), lw.replace(/d$/, ''), lw.replace(/(.)\1ed$/, '$1'), lw.replace(/ied$/, 'y')].filter(y => y !== lw); const b = cs.find(x => TECH_VERB[x] || VERB[x]?.b); const ns = w.slice(0, -1).map(x => TECH_NOUN[x] || TECH_NOUN[x.replace(/s$/, '')] || nounKo(x)); if (b && ns.every(Boolean)) { const ko = TECH_VERB[b] || VERB[b].b; if (/하다$/.test(ko)) { if (/^(fail|succeed)$/.test(b)) return `${ns.join(' ')} ${ko.slice(0, -2)}`; if (w.length === 2 && /[^s]s$/.test(w[0]) && !/ss$/.test(w[0])) return `${ko.slice(0, -2)}된 ${ns.join(' ')}`; return `${ns.join(' ')} ${ko.slice(0, -2)}됨`; } } }
  if (TOP_LOWER && w.length >= 2 && /ed$/.test(first)) { const cs = [first.replace(/ed$/, ''), first.replace(/d$/, ''), first.replace(/(.)\1ed$/, '$1'), first.replace(/ied$/, 'y')].filter(y => y !== first); const b = cs.find(x => TECH_VERB[x]); const ns = w.slice(1).map(x => TECH_NOUN[x] || TECH_NOUN[x.replace(/s$/, '')] || nounKo(x)); if (b && ns.every(Boolean)) { const ko = TECH_VERB[b]; const pp = /하다$/.test(ko) ? ko.slice(0, -2) + '된' : attrib(ko); return `${pp} ${ns.join(' ')}`; } }
  const lowLabel = TOP_LOWER && raw === raw.toLowerCase() && w.length <= 5;
  const imp = !(lowLabel && TECH_ADJ[first] && w.length >= 2 && nounKo(w[1])) && !(w.length === 3 && ['and', 'or'].includes((w[1] || '').toLowerCase())) && (/^[A-Z]/.test(w[0]) || lowLabel) && (TECH_VERB[first] || lowLabel && VERB[first]?.b && (!nounKo(first) || LABEL_VERB.has(first) && w.length >= 2)) && (w.length >= 2 || !nounKo(first)) && !PRON[(w[1] || '').toLowerCase()] && !/^(be|have|do|let|go|look|thank|tell|call|give)$/.test(first);
  const ger = (/^[A-Z][a-z]+ing$/.test(w[0]) || lowLabel && /^[a-z]+ing$/.test(w[0])) && (verbInfo(first) || TECH_VERB[first.replace(/ing$/, '')] || TECH_VERB[first.replace(/ing$/, 'e')]);
  if (lowLabel && w.length >= 2 && w.length <= 4) {
    if (w[0] === 'no' && /^(matches|matching)$/.test(w[1] || '')) return w.length === 2 ? '일치하는 항목 없음' : `일치하는 ${w.slice(2).map(x => TECH_NOUN[x] || nounKo(x)).join(' ')} 없음`;
    if (w[0] === 'no') { const r0 = heading(w.slice(1).join(' '), style) || w.slice(1).map(x => TECH_NOUN[x] || TECH_NOUN[sgEn(x)] || nounKo(x)).join(' '); if (r0 && !/[a-z]{3,}/.test(r0.replace(/[A-Z][A-Za-z]*/g, '')) && !/^ |  | $/.test(r0)) return r0 + ' 없음'; }
    const vn = x => { const tv = TECH_VERB[x]; return tv && /하다$/.test(tv) ? tv.slice(0, -2) : null; };
    if (['start', 'stop', 'begin', 'finish', 'resume', 'pause'].includes(w[0]) && w.length === 2 && /ing$/.test(w[1])) { const g = [w[1].replace(/ing$/, ''), w[1].replace(/ing$/, 'e'), w[1].replace(/(.)\1ing$/, '$1')].find(x => TECH_VERB[x] && /하다$/.test(TECH_VERB[x])); if (g) return `${TECH_VERB[g].slice(0, -2)} ${{ start: '시작', begin: '시작', stop: '중지', finish: '완료', resume: '재개', pause: '일시 중지' }[w[0]]}`; }
    const edAdj = (x, j) => { if (j >= w.length - 1 || !/[a-z]{3,}ed$/.test(x) || ADJ[x]) return null; const cs = [x.replace(/ed$/, ''), x.replace(/d$/, ''), x.replace(/(.)\1ed$/, '$1'), x.replace(/ied$/, 'y')].filter(y => y !== x); const hv = y => TECH_VERB[y] && /하다$/.test(TECH_VERB[y]) ? TECH_VERB[y] : VERB[y]?.b && /[가-힣]하다$/.test(VERB[y].b) ? VERB[y].b : WIKI.d[y]?.v?.find(z => /^[가-힣]{2,4}하다$/.test(z)) || null; const b0 = cs.find(hv); return b0 ? hv(b0).slice(0, -2) + '된' : null; };
    const ns = w.map((x, j) => (x === 'and' && j > 0 && j < w.length - 1 ? '및' : null) || (x === 'new' && j < w.length - 1 ? '새' : null) || (j < w.length - 1 && TECH_ADJ[x] ? TECH_ADJ[x] : null) || (x === 'more' && j === 0 && w.length >= 2 ? '더 많은' : null) || edAdj(x, j) || (ADJ[x] && j < w.length - 1 ? attrib(ADJ[x]) : null) || TECH_NOUN[x] || TECH_NOUN[sgEn(x)] || (j < w.length - 1 && (!imp || !/s$/.test(w.at(-1))) ? vn(x) : null) || nounKo(x) || (j < w.length - 1 && !VERB[x] && !TECH_VERB[x] ? modKo(x) : null) || (unkWord(x) && w.some(y => y !== x && nounKo(y)) ? x : null));
    if (ns.every(Boolean) && !/[a-z]{3,}/.test(stripUnk(ns.join(' '), w).replace(/[A-Z][A-Za-z]*/g, '')) && !imp) return ns.join(' ');
  }
  if (!ger && !imp) return null;
  const base = ger ? (TECH_VERB[first.replace(/ing$/, '')] ? first.replace(/ing$/, '') : TECH_VERB[first.replace(/ing$/, 'e')] ? first.replace(/ing$/, 'e') : coreBase(first) || first.replace(/ing$/, '')) : first;
  if (ger && PRON[(w[1] || '').toLowerCase()] && !POSS[(w[1] || '').toLowerCase()]) return null;
  CAPS = new Set((raw.match(/\b[A-Z][a-z]+\b/g) || []).map(x => x.toLowerCase())); ACRS = new Map((raw.match(/\b[A-Z][A-Z0-9]{1,6}s?\b/g) || []).filter(x => !/^(I|OK|A)$/.test(x)).map(x => [x.toLowerCase(), x]));
  const was = SENT_TECH, wasF = FORCE_TECH; SENT_TECH = true; FORCE_TECH = true;
  let r; try { r = sentence([base, ...w.slice(1)].join(' '), style, { conn: 'gi', inf: true }); } finally { SENT_TECH = was; FORCE_TECH = wasF; }
  if (!r || /[a-z]{3,}/.test(stripUnk(r, w).replace(/[A-Z][A-Za-z.]*|[a-z]+\.[a-z]+/g, ''))) return null;
  r = r.replace(/(^| )새로운 /, '$1새 ').replace(/([을를]) (\S+기)$/, ' $2').replace(/(^| )([가-힣]{2,4})하기$/, '$1$2').replace(/ (되기)$/, ' $1');
  if (ger && lowLabel && w.length === 2 && !/^(generating|creating|loading|fetching|processing|saving|updating|initializing|preparing|retrieving|checking|searching|installing|importing|exporting)$/i.test(first) && /^(help|order|tools|toolbar|suggestions|options|direction|key|keys|mode|settings|preferences|rules|guidelines|status|area|window|panel|box|tips|instructions|session|criteria|method|methods|permissions|rights|style|styles|area|interface|guide|tool|menu|shortcuts|features|controls|features)$/i.test(w[1])) { const sw = /^(\S+) ([가-힣]{2,4})$/.exec(r); if (sw && !/[기다]$/.test(sw[2])) return sw[2] + ' ' + sw[1]; }
  if (ger && lowLabel && !(w.length === 2 && !/^(loading|processing|fetching|initializing|initialising|saving|updating|uploading|downloading|importing|exporting|checking|searching|generating|connecting|preparing|retrieving|installing|parsing|syncing|synchronizing|calculating|analyzing|indexing|migrating|draining|rebuilding|compiling|deleting|removing|refreshing|reloading|restoring|verifying|validating|scanning|converting|applying|archiving|creating|including|waiting|running|starting|stopping|sending|receiving|reading|writing|copying|moving|merging|resolving|testing|building|deploying|publishing|rendering|counting|computing|encoding|decoding|extracting|grabbing|adjusting|locating|resetting|renaming|crawling|expanding|showing|packing|unpacking|collecting|gathering|listening|playing|recording|streaming|joining|leaving|logging)$/i.test(first) && !/^(now|again)$/i.test(w[1])) && (w.length >= 2 || !NOUN[first] && !TECH_NOUN[first] && !WIKI.d[first]?.n) && !/[.!?]$/.test(raw.trim()) && CUR_SRC.trim().startsWith(raw.trim().toLowerCase()) && !/\b(failed|done|finished|completed|complete|succeeded|started|disabled|enabled|only)$/.test(raw.trim()) && !/(위한|하는|한|된|인|의)$/.test(r)) { if (/기$/.test(r)) { const st = r.replace(/기$/, ''); const lc = st.charCodeAt(st.length - 1) - 0xac00; r = (lc >= 0 && lc % 28 === 8 ? st.slice(0, -1) + String.fromCharCode(0xac00 + lc - 8) : st) + '는 중'; } else r += ' 중'; }
  return r;
}
const NATIVE_NUM = { one: '하나', two: '둘', three: '셋', four: '넷', five: '다섯', six: '여섯', seven: '일곱', eight: '여덟', nine: '아홉', ten: '열' };
const FQ_UNIT = { day: '하루에', week: '일주일에', month: '한 달에', year: '일 년에', hour: '한 시간에', minute: '1분에' };
const FQ_N = { once: '한 번', twice: '두 번', 'three times': '세 번', 'four times': '네 번', 'five times': '다섯 번' };
const dk = x => String(x).replace(/\d/g, d => 'abcdefghij'[+d]);
function preEn(raw) {
  ADV['like-that'] = '그렇게'; ADV['like-this'] = '이렇게';
  NOUN['worldwarone'] = '제1차 세계 대전'; NOUN['worldwartwo'] = '제2차 세계 대전'; raw = raw.replace(/\b(?:World War (?:I|One|1)|the First World War|WWI|WW1)\b(?!I)/g, 'worldwarone').replace(/\b(?:World War (?:II|Two|2)|the Second World War|WWII|WW2)\b/g, 'worldwartwo');
  raw = raw.replace(/\b(we|they|you|We|They|You)('ll| will| can| must| should| are going to| have to| would) all\b(?! (?:the|of|my|your|our|their|this|that|these|those|day|night|right)\b)/g, '$1 all$2');
  raw = raw.replace(/^Wouldn't you like\b/, 'Would you like').replace(/^Would you not like\b/, 'Would you like');
  ADJ['hurt-feel'] = '마음이 아프다'; ADJ['bad-feel'] = '기분이 안 좋다'; ADJ['good-feel'] = '기분이 좋다'; raw = raw.replace(/\b(I|you|we|they|he|she|it|You|We|They|He|She|It|[A-Z][a-z]+)((?: really| still| always| often| sometimes)?) (feel|feels|felt) ((?:really|so|very|deeply|a little|a bit) )?(hurt|bad|good)\b(?! (?:for|that|to|at)\b)/g, (m0, sb, av, v, ad, a) => { const pl = /^(you|we|they)$/i.test(sb); const be = v === 'felt' ? (pl ? 'were' : 'was') : /^i$/i.test(sb) ? 'am' : pl ? 'are' : 'is'; return `${sb}${av} ${be} ${ad || ''}${a}-feel`; }).replace(/\b(am|is|are|was|were|'m|'re) ((?:really|so|very|deeply|a little|a bit) )?hurt\b(?!-| (?:by|in|when|during|at)\b)/g, (m0, v, ad) => `${v} ${ad || ''}hurt-feel`);
    ADV['too-much-adv'] = '너무 많이'; ADV['so-much-adv'] = '정말 많이'; if (!/^(thank|thanks)\b/i.test(raw.trim())) raw = raw.replace(/(?<!\b(?:thank you|thanks)) \b(too|so) much\b(?=\s*(?:[.,!?;]|$|\b(?:and|but|so|that|today|now|yesterday|lately|recently|these days|last night)\b))/gi, (m0, a) => ` ${a.toLowerCase()}-much-adv`);
    ADV['at-startup'] = '시작 시'; ADV['at-login'] = '로그인 시'; ADV['at-boot'] = '부팅 시';
    ADV['until-then'] = '그때까지'; raw = raw.replace(/\b([Uu])ntil then\b/g, (m0, u) => u === 'U' ? 'Until-then' : 'until-then'); { const UN = { week: '주', month: '달', year: '해', weekend: '주말', time: '번' }, UP = { next: '다음 ', this: '이번 ', the: '' }; { const SI = { yesterday: '어제부터', then: '그때부터', morning: '아침부터', 'this morning': '오늘 아침부터', childhood: '어릴 때부터', 'last week': '지난주부터', 'last month': '지난달부터', 'last year': '작년부터', 'last night': '어젯밤부터', 'last time': '지난번부터', today: '오늘부터', birth: '태어날 때부터', 'the beginning': '처음부터', 'the start': '처음부터' }; raw = raw.replace(/\b([Ss])ince (yesterday|then|this morning|morning|childhood|last (?:week|month|year|night|time)|today|birth|the beginning|the start)\b/g, (m0, s1, w) => { const k = 'since-' + w.replace(/ /g, '-'); ADV[k] = SI[w]; return s1 === 'S' ? 'S' + k.slice(1) : k; }); } raw = raw.replace(/\b([Uu])ntil (?:the )?(next|this) (week|month|year|weekend|time)\b/g, (m0, u, p1, n) => { const k = `until-${p1}-${n}`; ADV[k] = `${UP[p1]}${n === 'year' && p1 === 'next' ? '해' : UN[n]}까지`; return u === 'U' ? k[0].toUpperCase() + k.slice(1) : k; }); }
  if (!TOP_LOWER) raw = raw.replace(/(?<!\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|few|some|many|any|no|for|For|the|The|much|lot) )\b(?:(need|needs|needed|want|wants|wanted|get|gets|got|give|gives|gave|ask for|asked for) )?(more|less) ([a-z]+)(?=\s*(?:[.,!?;]|$| than\b| (?:for|to|in|on|at|from|with|about|now|today|tomorrow|please|next|this|every)\b))/g, (m0, pv, mo, n) => n !== 'than' && !ADJ[n] && !adjBase(n) && !ADV[n] && !PRON[n] && !PREP[n] && !/ly$/.test(n) && (NOUN[n] || NOUN[sgEn(n)] || nounKo(n)) && (!VERB[n] || pv && nounKo(n)) && !IRREG_PAST[n] && !/(ed|ing)$/.test(n) ? `${pv ? pv + ' ' : ''}${n} ${mo}` : m0);
  ENTER_TECH = !TOP_LOWER && /\b(enter|enters|entered|entering|put in)(?= (?:(?!(?:to|with|and|or|in|into|of|for|from|at|on|through|room|house|building|city|country|car|water|market|race|contest|competition)\b)[a-z-]+ ){0,3}(?:name|names|subject|address|addresses|text|value|values|number|numbers|code|title|url|urls|email|e-mail|password|passwords|passphrase|pin|key|id|query|word|words|comment|comments|description|message|date|data|keyword|keywords|username|nickname|label|tag|tags|amount|price|phone|path|command|systemid|newsgroup|reason|summary|uri|uris|term|terms|string|strings|filename|filenames|server|host|hostname|location|directory|token|serial|license|licence|formula|expression|criteria|pattern|regex|answer|answers|details|information|info|credentials|login|account|domain|port|link|links|note|notes|response|feedback|quantity|coordinates|size|width|height)\b)/i.test(raw); if (ENTER_TECH) raw = raw.replace(/\bput in\b/gi, m0 => m0[0] === 'P' ? 'Enter' : 'enter');
  ADV['with-nothing'] = '아무것도 없이'; ADV['with-nobody'] = '아무도 없이';
  ADV['late-adv'] = '늦게'; ADV['hard-adv'] = '열심히';
  ADV['much-adv'] = '많이'; ADV['muchcmp'] = '훨씬'; ADV['than-nothing'] = '아무것도 없는 것보다'; ADV['than-anything'] = '무엇보다';
  raw = raw.replace(/^do you mind ([a-z]+)ing\b(.*)\?$/i, (m0, v, rest) => `Could you ${v.replace(/(.)\1$/, '$1')}${rest}?`).replace(/^would you mind ([a-z]+)ing\b(.*)\?$/i, (m0, v, rest) => `Could you ${v.replace(/(.)\1$/, '$1')}${rest}?`);
  { const PPP = { written: 'wrote', made: 'made', built: 'built', eaten: 'ate', taken: 'took', drawn: 'drew', sung: 'sang', done: 'did', seen: 'saw', found: 'found', broken: 'broke', stolen: 'stole', given: 'gave', sent: 'sent', bought: 'bought', sold: 'sold', told: 'told', read: 'read', chosen: 'chose', driven: 'drove', thrown: 'threw', caught: 'caught', bitten: 'bit', killed: 'killed' };
    const am = /^(the|a|an|this|that|my|his|her|our|their|these|those) ([a-z]+(?: [a-z]+)?) (was|were) ([a-z]+ed|[a-z]+en|made|built|sung|done|found|sent|bought|sold|told|read|caught|drawn) by (.+?)([.!?])$/i.exec(raw.trim());
    if (am && /^(him|her|them|me|us|you|everyone|[A-Z][a-z]+|(?:a|an|the|my|his|her|our|their) [a-z]+)$/.test(am[5]) && !/^(born|married|tired|interested|surprised|excited|worried|scared|bored|pleased|satisfied|disappointed|covered|filled|made up)$/i.test(am[4])) { const v = PPP[am[4].toLowerCase()] || (/ed$/.test(am[4]) ? am[4] : null); if (v) raw = `${am[5][0].toUpperCase() + am[5].slice(1)} ${v} ${am[1].toLowerCase()} ${am[2]}${am[6]}`; } }
  { const BIG = { thousand: 1e3, million: 1e6, billion: 1e9 }, SM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, a: 1 }, PRE = { 'more than ': ' 이상', 'over ': ' 이상', 'about ': ' 정도', 'almost ': ' 가까이', 'nearly ': ' 가까이' };
    raw = raw.replace(/\b(more than |over |about |almost |nearly )?(\d+|one|two|three|four|five|six|seven|eight|nine|ten|a) (thousand|million|billion)( people)?\b/gi, (m0, pre, n, b, pp) => { const v = (SM[n.toLowerCase()] || +n) * BIG[b.toLowerCase()]; const ko = v >= 1e8 ? `${v / 1e8}억` : v >= 1e4 ? `${v / 1e4}만` : `${v / 1e3}천`; const k = 'big-' + dk(String(v)) + (pre ? '-' + pre.trim().replace(/ /g, '-').toLowerCase() : '') + (pp ? '-p' : ''); NOUN[k] = `${pp ? '사람 ' : ''}${ko}${pp ? '명' : ''}${pre ? PRE[pre.toLowerCase()] : ''}`; return k; }); }
  { const CA = { faster: '더 빨리', slower: '더 천천히', harder: '더 열심히', better: '더 잘', earlier: '더 일찍', later: '더 늦게', louder: '더 크게', 'more slowly': '더 천천히', 'more quickly': '더 빨리', 'more carefully': '더 조심스럽게' };
    raw = raw.replace(/\b(run|runs|ran|drive|drives|drove|swim|swims|swam|walk|walks|walked|work|works|worked|speak|speaks|spoke|talk|talks|talked|study|studies|studied|sing|sings|sang|play|plays|played|get up|got up|come|came|arrive|arrived|cook|cooks|cooked|learn|learns|learned)( \w+)? (faster|slower|harder|better|earlier|later|louder|more slowly|more quickly|more carefully)\b/gi, (m0, v, x, c) => { const k = 'cmpa-' + c.toLowerCase().replace(/ /g, '-'); ADV[k] = CA[c.toLowerCase()]; return `${v}${x || ''} ${k}`; });
    const AP = { fast: '빨리', quickly: '빨리', soon: '빨리', much: '많이', hard: '열심히', early: '일찍', often: '자주', well: '잘', far: '멀리', long: '오래' };
    raw = raw.replace(/\bas (fast|quickly|soon|much|hard|early|often|well|far|long) as (?:you|i|he|she|we|they|it) (?:can|could)\b/gi, (m0, x) => { const k = 'asposs-' + x.toLowerCase(); ADV[k] = '가능한 한 ' + AP[x.toLowerCase()]; return k; });
    raw = raw.replace(/\bas soon as possible\b/gi, () => { ADV['asap'] = '가능한 한 빨리'; return 'asap'; }); }
  raw = raw.replace(/\b(\d+|one|two|three|four|five|ten) more (minutes?|hours?|days?|weeks?|seconds?)\b/gi, (m0, n, u) => { const NWm = { one: 1, two: 2, three: 3, four: 4, five: 5, ten: 10 }; const x = NWm[n.toLowerCase()] || +n; const uk = { minute: '분', hour: '시간', day: '일', week: '주', second: '초' }[u.toLowerCase().replace(/s$/, '')]; const k = `more-${['zero','one','two','three','four','five','six','seven','eight','nine','ten'][x] || 'n'}-${u.toLowerCase().replace(/s$/, '')}`; ADV[k] = `${x}${uk} 더`; return k; });
  raw = raw.replace(/\b(around|about) (\d{1,2})(?::(\d{2}))?(?: o'clock)?\b(?! (people|years|minutes|hours|days|percent|dollars|yen|won))/gi, (m0, a, h, mm) => { const k = `ard-${dk(h)}-${dk(mm || '00')}`; ADV[k] = `${h}시${mm && mm !== '00' ? (mm === '30' ? ' 반' : ' ' + (+mm) + '분') : ''}쯤`; return k; });
  raw = raw.replace(/\bin (\d+|one|two|three|four|five|six|ten|a few) (minutes|hours|days|weeks|months|years|minute|hour|day|week|month|year)\b/gi, (m0, n, u) => { const NWm = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10 }; const x = NWm[n.toLowerCase()] || +n; const uk = { minute: '분', hour: '시간', day: '일', week: '주', month: '달', year: '년' }[u.toLowerCase().replace(/s$/, '')]; const k = `inn-${dk(n.toLowerCase().replace(/ /g, ''))}-${u.toLowerCase()}`; ADV[k] = n.toLowerCase() === 'a few' ? `몇 ${uk} 안에` : `${x}${uk} 안에`; return k; });
  raw = raw.replace(/\b(\d+) (yen|dollars?|won|euros?|pounds?|cents?)\b/gi, (m0, n, u) => { const k = `cur-${dk(n)}-${u.toLowerCase().replace(/s$/, '')}`; NOUN[k] = `${n}${{ yen: '엔', dollar: '달러', won: '원', euro: '유로', pound: '파운드', cent: '센트' }[u.toLowerCase().replace(/s$/, '')]}`; return k; });
  raw = raw.replace(/\b(a|an|one|two|three|four|five) (bottle|bottles|cup|cups|glass|glasses|piece|pieces|slice|slices|bowl|bowls|bag|bags|box|boxes) of ([a-z]+)\b/gi, (m0, n, u, x) => { const nk = nounKo(x.toLowerCase()); if (!nk) return m0; const k = `qty-${n.toLowerCase()}-${u.toLowerCase()}-${x.toLowerCase()}`; NOUN[k] = `${nk} ${{ a: '한', an: '한', one: '한', two: '두', three: '세', four: '네', five: '다섯' }[n.toLowerCase()]} ${{ bottle: '병', bottles: '병', cup: '잔', cups: '잔', glass: '잔', glasses: '잔', piece: '조각', pieces: '조각', slice: '조각', slices: '조각', bowl: '그릇', bowls: '그릇', bag: '봉지', bags: '봉지', box: '상자', boxes: '상자' }[u.toLowerCase()] || '개'}`; return k; });
  raw = raw.replace(/\b(sleep|sleeps|slept|eat|eats|ate|drink|drinks|drank|worry|worries|worried|talk|talks|talked|study|studies|studied|work|works|worked|change|changed|help|helped|care|cared|travel|travelled|traveled|cry|cried|laugh|laughed|read|walk|walked)( \w+)? much\b(?=\s*[.!?,]|\s*$)/gi, (m0, v, x) => `${v}${x || ''} much-adv`);
  { const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 }, TEENS = { eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 }, ONES = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
    raw = raw.replace(/\b(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](one|two|three|four|five|six|seven|eight|nine))?\b/gi, (m0, t, o) => String(TENS[t.toLowerCase()] + (o ? ONES[o.toLowerCase()] : 0))).replace(/\b(eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b/gi, m0 => String(TEENS[m0.toLowerCase()])); }
  raw = raw.replace(/^would you like (?:some |a |an |a cup of |a glass of )?(coffee|tea|water|juice|milk|beer|wine|soda|cola|coke)\?$/i, 'Do you want to drink $1?').replace(/^would you like (?:some |a |an )?(cake|cookies|bread|fruit|pizza|ice cream|dessert|sandwich|snack)\?$/i, 'Do you want to eat $1?').replace(/^I(?:'d| would) like (?:some |a |an |a cup of |a glass of )([a-z ]+)\.$/i, '$1, please.').replace(/\bhave you ever been to\b/gi, m0 => m0[0] === 'H' ? 'Have you ever gone to' : 'have you ever gone to');
  raw = raw.replace(/\b(slept|sleep|sleeps|sleeping|came|come|comes|coming|arrived|arrive|arrives|got up|get up|gets up|woke up|wake up|stayed up|stay up|went to bed|go to bed|worked|work|works|working|left|leave|started|start|finished|finish|got home|get home)( \w+)? late\b(?! (for|at|in|on|to))/gi, (m0, v, x) => `${v}${x || ''} late-adv`).replace(/\b(work|works|worked|working|study|studies|studied|studying|try|tries|tried|trying|train|trained|practice|practiced)( \w+)? hard\b/gi, (m0, v, x) => `${v}${x || ''} hard-adv`);
  { const NWF = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 }; raw = raw.replace(/\bfrom (one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2})(?: o'clock)? to (one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d{1,2})(?: o'clock)?\b/gi, (m0, a, b) => { const x = NWF[a.toLowerCase()] || +a, y = NWF[b.toLowerCase()] || +b; const k = `ft-${['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'][x] || 'n'}-${['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'][y] || 'n'}`; ADV[k] = `${x}시부터 ${y}시까지`; return k; }); }
  raw = raw.replace(/\b(we|they|you) all\b(?! (of|the|right|day|night))/gi, (m0, p) => `${p[0] === p[0].toUpperCase() ? 'All' : 'all'} of ${{ we: 'us', they: 'them', you: 'you' }[p.toLowerCase()]}`);
  raw = raw.replace(/\bwith (nothing|nobody|no one)\b/gi, (m0, x) => /thing/i.test(x) ? 'with-nothing' : 'with-nobody').replace(/\b(wait|waits|waited|waiting|stay|stays|stayed|staying|sleep|sleeps|slept|sleeping|work|works|worked|working|study|studies|studied|studying|walk|walks|walked|walking|live|lived|lives|run|ran|runs|swim|swam|talk|talked|cry|cried|drive|drove) ((?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|a few|several|many) (?:seconds?|minutes?|hours?|days?|weeks?|months?|years?))\b/gi, '$1 for $2');
  let r = raw.replace(/\bwhy would\b/gi, m0 => m0[0] === 'W' ? 'Why do' : 'why do').replace(/\b(\w+)'d (?=(?:been|gone|done|seen|forgotten|eaten|left|taken|given|known|written|told|heard|met|lost|found|got|gotten|made|had|[a-z]+ed)\b)/gi, '$1 had ').replace(/\b(think|thinks|thought|say|says|said|talk|talks|talked|act|acts|acted|behave|behaves|behaved|speak|speaks|spoke|dress|dresses|dressed|live|lives|lived|treat|treats|treated)((?: \w+)?) like (that|this)\b/gi, (m0, v, o, d) => `${v}${o} like-${d.toLowerCase()}`).replace(/\b(it|it's|it is)\s+(looks|look|looked) like rain\b/gi, (m0, a, b) => /ed$/.test(b) ? 'it looked-like-rain' : 'it looks-like-rain').replace(/\b(has|have|had) (stopped|started) (raining|snowing)\b/gi, '$2 $3').replace(/^at what time\b/i, 'When').replace(/\bat what time\b/gi, 'when');
  r = r.replace(/\b(once|twice|three times|four times|five times|\d+ times) (?:a|per|every) (day|week|month|year|hour|minute)\b/gi, (m0, n, u) => { const k = 'fq-' + n.toLowerCase().replace(/\d+/g, d => ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][+d] || 'many').replace(/ /g, '-') + '-' + u.toLowerCase(); ADV[k] = `${FQ_UNIT[u.toLowerCase()]} ${FQ_N[n.toLowerCase()] || n.replace(/ times/, '번')}`; return k; });
  r = r.replace(/\b(to|will|can|please|Please) back up\b(?! (?:to|from|the hill|the stairs))/g, '$1 backup').replace(/\ball day long\b/gi, 'all day').replace(/\b(stay|stays|stayed|staying|sit|sits|sat|stand|stands|stood|hang|hangs|hung) back\b(?! (?:to|from|home))/gi, '$1').replace(/\b(get|gets|got|getting) in front of\b/gi, (m0, g) => ({ get: 'stand', gets: 'stands', got: 'stood', getting: 'standing' })[g.toLowerCase()] + ' in front of');
  r = r.replace(/\b(talk|talks|talked|talking) on the (?:tele)?phone\b/gi, (m0, v) => ({ talk: 'phone', talks: 'phones', talked: 'phoned', talking: 'phoning' })[v.toLowerCase()]);
  r = r.replace(/\b(can't|cannot|can not|couldn't|could not) stand\b(?! (?:up|on|in|there|here|still|by|for|out|back)\b)/gi, '$1 tolerate');
  r = r.replace(/\b(walk|walks|walked|walking|run|ran|running|go|went|going|drive|drove|driving|ride|rode|riding|stroll|strolled|strolling) (down|up|along) the (street|road|path|hall|hallway|corridor|beach|river|avenue)\b/gi, '$1 on the $3');
  if (!PP_DEPTH) { PP_DEPTH++; try {
    const vb = g => [g.replace(/ing$/, ''), g.replace(/ing$/, 'e'), g.replace(/(.)\1ing$/, '$1')].find(x => x.length > 1 && (VERB[x]?.b || WIKI.d[x]?.v));
    const ppb = w => PARTICIPLE[w] || IRREG_PAST[w] || (/ed$/.test(w) && lemma(w) !== w && (VERB[lemma(w)]?.b || WIKI.d[lemma(w)]?.v) ? lemma(w) : null);
    const STOP = w => BE.has(w) || MODAL[w] || ['do', 'does', 'did', 'has', 'have', 'had', "isn't", "aren't", "wasn't", "weren't", "doesn't", "don't", "didn't", "can't", "won't"].includes(w) || /[.,!?;]$/.test(w);
    const re = /\b([Tt]he|[Aa]n?|[Mm]y|[Yy]our|[Hh]is|[Hh]er|[Oo]ur|[Tt]heir|[Tt]his|[Tt]hat|[Tt]hese|[Tt]hose|[Ss]ome|[Mm]any|[Ee]very|[Aa]ny)? ?([A-Za-z]+) ([a-z]{3,}ing|[a-z]{3,}ed|written|made|built|taken|given|sent|sold|bought|left|found|stolen|broken|spoken|known|seen|done|worn|drawn|grown|shown|thrown|hidden|chosen|eaten|forgotten) ((?:[A-Za-z0-9']+ ?){1,7})/g;
    r = r.replace(re, (m0, d, n, p, tail, off, whole) => { const nl = n.toLowerCase(); if (!nounKo(nl) || VERB[nl] && !NOUN[nl] || PRON[nl] || BE.has(nl) || !d && !/^([A-Z][a-z]+s|People|Children|Men|Women)$/.test(n)) return m0; const ws = tail.trim().split(/\s+/); let e = ws.findIndex(STOP); if (e < 0) e = ws.length; const phrase = ws.slice(0, e).join(' '); if (!phrase || e === ws.length && !/[.!?]$/.test(r.trim()) && false) return m0; const isIng = /ing$/.test(p); const base = isIng ? vb(p.toLowerCase()) : ppb(p.toLowerCase()); if (!base || nounKo(p.toLowerCase()) && !isIng && !PARTICIPLE[p.toLowerCase()]) return m0; if (!isIng && !/^(by|in|on|at|outside|inside|from|with|for|yesterday|last|here|there|into|to)$/i.test(ws[0])) return m0; if (!isIng) { const before = tokens(whole.slice(0, off)).filter(x => !/[.,!?]/.test(x)); const mainAfter = e < ws.length && !/[.,!?;]$/.test(ws[e]) && STOP(ws[e]); const verbBefore = before.some((x, q) => BE.has(x) || IRREG_PAST[x] || MODAL[x] || q > 0 && verbLike(x, before[q + 1])); if (!mainAfter && !verbBefore) return m0; } if (isIng && !/^(there|here|in|on|at|next|by|with|from|to|for|around|outside|inside|near|under|over|behind|beside|across|along|the|a|an|my|your|his|her|our|their|this|some)$/i.test(ws[0])) return m0; if (e === 0 || e >= ws.length && ws.length > 6) return m0;
      let adn = isIng ? sentence(`${base} ${phrase}`, 0, { conn: 'adn', inf: true }) : sentence(`it was ${p} ${phrase}`.replace(/^it was /, 'was '), 0, { conn: 'adn', inf: true, passiveAdn: true });
      if (!isIng && (!adn || /[a-z]{3,}/.test(adn))) { const v0 = VERB[base]?.b || WIKI.d[base]?.v?.[0]; const pre = sentence(phrase, 0, { conn: 'adn', inf: true }); adn = null; }
      if (!adn || /[a-z]{3,}/.test(adn) || !/[가-힣]$/.test(adn)) return m0; adn = adn.replace(/(^| )서는$/, '$1서 있는').replace(/(^| )앉는$/, '$1앉아 있는').replace(/(^| )눕는$/, '$1누워 있는');
      const key = 'npp' + dk(PP_SEQ++); NOUN[key] = `${adn} ${nounKo(nl)}`; return `${d ? d + ' ' : ''}${key} ${ws.slice(e).join(' ')}`.replace(/\s+$/, ''); });
  } finally { PP_DEPTH--; } }
  r = r.replace(/\bover there\b/gi, () => { ADV['overthere'] = '저기'; return 'overthere'; });
  r = r.replace(/\bevery (summer|winter|spring|autumn|fall|weekend|morning|evening|night|year|month|week)\b/gi, (m0, x) => { const k = 'every-' + x.toLowerCase(); ADV[k] = { summer: '매년 여름', winter: '매년 겨울', spring: '매년 봄', autumn: '매년 가을', fall: '매년 가을', weekend: '주말마다', morning: '매일 아침', evening: '매일 저녁', night: '매일 밤', year: '매년', month: '매달', week: '매주' }[x.toLowerCase()]; return k; });
  r = r.replace(/\b([Aa]) (friend|colleague|cousin|classmate|neighbor|neighbour|relative) of (mine|yours|his|hers|ours|theirs)\b/g, (m0, a, n, p) => `${({ mine: 'my', yours: 'your', his: 'his', hers: 'her', ours: 'our', theirs: 'their' })[p]} ${n}`);
  r = r.replace(/\b(turn|turns|turned|go|goes|went|move|moves|moved|keep|stay|look|looked|swipe|scroll) (left|right)\b(?! (?:now|away|after|before|here|there)\b)/gi, (m0, v, d) => { const k = 'dir-' + d.toLowerCase(); ADV[k] = d.toLowerCase() === 'left' ? '왼쪽으로' : '오른쪽으로'; return `${v} ${k}`; });
  r = r.replace(/\btill\b/g, 'until').replace(/\bTill\b/g, 'Until'); r = r.replace(/\bfrom (\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) until (\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi, 'from $1 to $2');
  r = r.replace(/\banything (I|you|he|she|we|they) (want|wants|like|likes)\b(?! to\b)/g, 'whatever $1 $2').replace(/\b(everything|all|anything) (I|you|we|he|she|they) (can|could)\b(?=\s*(?:[.!?,]|$|to\b))/g, '$1 $2 $3 do');
  r = r.replace(/\bto not ([a-z]+)\b/g, 'not to $1').replace(/\b(get|gets|got|getting|gotten) used to\b/gi, (m0, g) => ({ get: 'adapt', gets: 'adapts', got: 'adapted', getting: 'adapting', gotten: 'adapted' })[g.toLowerCase()] + ' to').replace(/\b(whenever|wherever|whatever) (I|you|he|she|they|we) (like|likes|want|wants|wish|wishes)\b/gi, (m0, w) => { const k = 'wev-' + w.toLowerCase(); ADV[k] = { whenever: '원할 때 언제든', wherever: '원하는 곳 어디든', whatever: '원하는 건 뭐든' }[w.toLowerCase()]; return k; });
  r = r.replace(/\b(than|as) (I|he|she|we|they|you) (am|is|are|was|were|do|does|did|can|could)\b(?=\s*(?:[.!?,]|$))/g, (m0, w, p) => `${w} ${({ I: 'me', he: 'him', she: 'her', we: 'us', they: 'them', you: 'you' })[p]}`).replace(/\b([Ff]ar|[Ww]ay|[Mm]uch|[Aa] lot) (better|worse|more|less|[a-z]+er)\b(?= than|\s*[.!?]|$| ([a-z]+))/g, (m0, f, c, nx) => /^(more|less)$/.test(c) && (!nx || nx === 'than' || adjBase(nx) && !nounKo(nx)) || /^(better|worse|[a-z]+er)$/.test(c) && !/^(never|ever|over|under|after|other|either|neither|rather|together|whether|water|paper|number|order|answer|father|mother|brother|sister|teacher|computer|weather|letter|matter|summer|winter|dinner|corner|power|flower|finger|tower|river|silver|danger|anger|hunger|offer|later|soccer|player|user|owner|driver|writer|reader|leader|member|manager|server|folder|filter|printer|monster|soldier|lawyer|partner|daughter)$/.test(c) ? `muchcmp ${c}` : m0).replace(/\bthan (nothing|anything)\b/g, (m0, x) => x === 'nothing' ? 'than-nothing' : 'than-anything');
  r = r.replace(/\b(than|as) (?:it|they|he|she|this|that) (?:used to be|was before|were before)\b/gi, (m0, w) => `${w} before`).replace(/\b(than|as) (I|we) (thought|expected|imagined)\b/g, (m0, w, S, v) => `${w} ${S} ${v}`);
  r = r.replace(/\b([Aa])ll the ([a-z]+s|people|children|men|women)\b(?! (?:time|way|same|best|more|rest)\b)/g, (m0, a, n) => nounKo(n) ? `${a}ll of the ${n}` : m0);
  r = r.replace(/\b([a-z]+) most of\b/g, (m0, v) => (VERB[v] || IRREG_PAST[v] || coreBase(v) || /ed$/.test(v)) && !BE.has(v) ? `${v} mostof` : m0);
  r = r.replace(/\b(listen|listens|listened|listening) to (me|him|her|us|them|you)\b(?! (?:sing|play|talk|speak|read|say))/gi, (m0, v, p) => `${v} to ${({ me: 'my', him: 'his', her: 'her', us: 'our', them: 'their', you: 'your' })[p.toLowerCase()]} words`);
  r = r.replace(/\b([Pp])retty ([a-z]+)\b(?=\s*(?:[.,!?;]|$|and\b|but\b|to\b|for\b|at\b|in\b|with\b|that\b|now\b|today\b))/g, (m0, p, x) => adjBase(x) && !nounKo(x) ? `${p === 'P' ? 'Q' : 'q'}uite ${x}` : m0).replace(/\b([Pp])retty (much|well|soon|good|bad|sure|hard|fast|easy|often|quickly|close)\b/g, (m0, p, x) => `${p === 'P' ? 'Q' : 'q'}uite ${x}`);
  r = r.replace(/\b([Tt]he) (only |first |last |same )?one who\b/g, (m0, t, a) => `${t} ${a || ''}person who`).replace(/\b(Anyone|anyone|Anybody|anybody|Someone|someone|Somebody|somebody|Everyone|everyone|Everybody|everybody) who\b/g, (m0, w) => { const l = w.toLowerCase(), cap = w[0] === w[0].toUpperCase(); const x = /^any/.test(l) ? 'any person' : /^some/.test(l) ? 'a person' : 'all the people'; return (cap ? x[0].toUpperCase() + x.slice(1) : x) + ' who'; });
  { const hm = /\b(how many times) (?:a|per|every) (day|week|month|year)\b/i.exec(r); if (hm) { const k = 'fq-' + hm[2].toLowerCase(); ADV[k] = FQ_UNIT[hm[2].toLowerCase()]; r = r.replace(hm[0], hm[1]).replace(/\s*([?.!])?\s*$/, ` ${k}$1`); } }
  return r;
}
const ELLIP = { "can't": ['못 한다', '못 해', '못 해요'], can: ['할 수 있다', '할 수 있어', '할 수 있어요'], "don't": ['안 그렇다', '안 그래', '안 그래요'], "didn't": ['안 그랬다', '안 그랬어', '안 그랬어요'], "won't": ['안 할 것이다', '안 할 거야', '안 할 거예요'], do: ['그렇다', '그래', '그래요'], did: ['그랬다', '그랬어', '그랬어요'], will: ['할 것이다', '할 거야', '할 거예요'] };
function sentence(raw, style, opt = {}) {
  if (!opt.conn) { const sp = /^(.+?) ((?:will |'ll |would |want to |wants to |don't want to |do not want to )?)(spend|spends|spent|spending) ((?:the |my |his |her |our |their |your |all |most of |a lot of |so much |too much |much |the rest of |a |an |every |each |many |several |two |three |four |five )*(?:[a-z]+ )?(?:time|day|days|hours?|life|lives|weekends?|evenings?|nights?|mornings?|afternoons?|summer|winter|vacation|holidays?|years?|months?|weeks?|minutes?))\s+([a-z]+ing)\b(.*?)([.!?]?)$/i.exec(raw.trim());
    if (sp) { const g = sp[5].toLowerCase(); const vb = [g.replace(/ing$/, ''), g.replace(/ing$/, 'e'), g.replace(/(.)\1ing$/, '$1'), g.replace(/ying$/, 'ie')].find(x => x.length > 1 && (VERB[x]?.b || WIKI.d[x]?.v)); if (vb) { const sub = sentence(`${vb}${sp[6]}`.trim(), style, { conn: 'myeonseo', inf: true }); const sv = { spend: 'send', spends: 'sends', spent: 'sent', spending: 'sending' }[sp[3].toLowerCase()]; const main = sentence(`${sp[1]} ${sp[2]}${sv} ${sp[4]}${sp[7] || '.'}`.replace(/\s+/g, ' '), style);
      if (sub && main && /[가-힣]/.test(sub + main) && !/[a-z]{3,}/.test((sub + main).replace(/[A-Z][A-Za-z]*/g, '')) && /보내|보냈/.test(main)) { const m = /^(\S+[은는이가])\s+(.*)$/.exec(main); return m ? `${m[1]} ${sub} ${m[2]}` : `${sub} ${main}`; } } } }
  if (!opt.conn) { const nh = /^(I|We|You|He|She|They|Tom|Mary)(?:'ve| have|'s| has) never been (here|there)( before)?([.!]?)$/.exec(raw.trim()); if (nh) { const p0 = PRON[nh[1].toLowerCase()]; const sj = p0 ? josa(style === 2 && p0.pol || p0.ko, J.topic) + ' ' : nh[1] === 'Tom' ? '톰은 ' : nh[1] === 'Mary' ? '메리는 ' : ''; return `${sj}${nh[2] === 'here' ? '여기' : '거기'} ${nh[2] === 'here' ? '와' : '가'} 본 적이 ${['없다.', '없어', '없어요'][style]}`; }
    const nb = /^(I|We|You|He|She|They|Tom|Mary)(?:'ve| have|'s| has) never been (so |this |that |more |as )?([a-z]+)(?: (?:of|about|with|at|in) ([a-z ]+?))?([.!]?)$/.exec(raw.trim()); if (nb && adjBase(nb[3]) && !nounKo(nb[3])) { const deg = nb[2] ? ({ 'so ': '이렇게 ', 'this ': '이렇게 ', 'that ': '그렇게 ', 'more ': '더 ', 'as ': '이렇게 ' })[nb[2]] : ''; let obj = ''; if (nb[4]) { const tk = tokens(nb[4]), np = readNP(tk, 0, { style }); if (np && np.end >= tk.length && !/[a-z]{3,}/.test(np.ko)) obj = (np.pron ? ({ you: '네가', him: '그가', her: '그녀가', them: '그들이', me: '내가', us: '우리가', it: '그게' })[np.pron] || josa(np.ko, J.subj) : josa(np.ko, J.subj)) + ' '; } return `${obj}${deg}${attrib(adjBase(nb[3]))} 적이 ${['없었다.', '없었어', '없었어요'][style]}`; } }
  if (!opt.conn) { const dq = /^(Are|Is) (you|he|she|they|we|Tom|Mary) (almost |just |finally )?(?:done|finished|through) ([a-z]+ing)\b(.*?)\?$/.exec(raw.trim()); if (dq) { const g = dq[4], vb = [g.replace(/ing$/, ''), g.replace(/ing$/, 'e'), g.replace(/(.)\1ing$/, '$1')].find(x => x.length > 1 && (VERB[x]?.b || WIKI.d[x]?.v)); if (vb) { const r = sentence(`Did ${dq[2]} ${vb}${dq[5]}?`, style); if (r && /[가-힣]/.test(r) && !/[a-z]{3,}/.test(r)) return r.replace(/(\S+)\?$/, `${dq[3] && /almost/.test(dq[3]) ? '거의 다' : '다'} $1?`); } }
    const d2q = /^(Is|Was|Are|Were) ((?:the|this|that|my|your|our|his|her|their) [a-z]+(?: [a-z]+)?|it|everything) (?:all |finally |already )?(done|finished|over|complete|completed)\?$/i.exec(raw.trim());
    const d2 = d2q ? [d2q[0], d2q[2], d2q[1], d2q[3], '?'] : /^((?:the|this|that|my|your|our|his|her|their) [a-z]+(?: [a-z]+)?|it|everything|all) (is|was|are|were) (?:all |finally |already )?(done|finished|over|complete|completed)([.!?]?)$/i.exec(raw.trim()); if (d2) { const tk = tokens(d2[1]).filter(x => !/[.,!?]/.test(x)), np = /^(it)$/i.test(d2[1]) ? { ko: '', end: 1 } : /^(everything|all)$/i.test(d2[1]) ? { ko: '다', end: 1 } : readNP(tk, 0, { style }); if (np && np.end >= tk.length && !/[a-z]{3,}/.test(np.ko) && !/사람|남자|여자|아이|친구/.test(np.ko)) { const past = /^(was|were)$/i.test(d2[2]); const q = d2[4] === '?'; const head = np.ko ? (np.ko === '다' ? '다 ' : josa(np.ko, J.subj) + ' ') : ''; return head + (q ? ['끝났니?', '끝났어?', '끝났어요?'] : ['끝났다.', '끝났어', '끝났어요'])[style]; } }
    const d1 = /^(?:(I|We|You|He|She|They)(?:'m|'re|'s| am| are| is)|(Are|Is) (you|he|she|they|we)) (?:all |almost )?(?:done|finished)([.!?]?)$/.exec(raw.trim()); if (d1) { const q = !!d1[2]; return q ? ['다 했니?', '다 했어?', '다 했어요?'][style] : ['다 했다.', '다 했어', '다 했어요'][style]; } }
  if (!opt.conn) { const dn = /^(I|We|You|He|She|They|Tom|Mary)(?:'m|'re|'s| am| are| is| was| were) (almost |just |finally |already )?(?:done|finished|through) ([a-z]+ing)\b(.*?)([.!]?)$/.exec(raw.trim()); if (dn) { const g = dn[3], vb = [g.replace(/ing$/, ''), g.replace(/ing$/, 'e'), g.replace(/(.)\1ing$/, '$1')].find(x => x.length > 1 && (VERB[x]?.b || WIKI.d[x]?.v)); if (vb) { const ps = Object.keys(IRREG_PAST).find(k => IRREG_PAST[k] === vb && !/_/.test(k)) || (/e$/.test(vb) ? vb + 'd' : /[^aeiou]y$/.test(vb) ? vb.slice(0, -1) + 'ied' : vb + 'ed'); const r = sentence(`${dn[1]} ${ps}${dn[4]}.`, style); if (r && /[가-힣]/.test(r) && !/[a-z]{3,}/.test(r)) { const adv = dn[2] && /almost/.test(dn[2]) ? '거의 다 ' : '다 '; return r.replace(/(\S+)([.!]?)$/, `${adv}$1$2`); } } } }
  if (!opt.conn) { const pcm = /^(?:Having ([a-z]+|been [a-z]+)|([A-Z][a-z]+ing))\b([^,]*),\s+(.+)$/.exec(raw.trim()); if (pcm && !/^(Nothing|Something|Anything|Everything|Evening|Morning|Building|Spring|King|Ring|Thing|Wedding|Meeting)$/.test(pcm[2] || '')) { const R = pcm[4], rt = tokens(R).filter(x => !/[.,!?]/.test(x)); if (rt.length >= 2 && (clauseStart(rt) || isImpStart(rt))) { let vbase = null; if (pcm[1]) { const w = pcm[1].split(' ').pop(); vbase = PARTICIPLE[w] || IRREG_PAST[w] || lemma(w); } else { const g = pcm[2].toLowerCase(); vbase = [g.replace(/ing$/, ''), g.replace(/ing$/, 'e'), g.replace(/(.)\1ing$/, '$1')].find(x => x.length > 1 && (VERB[x]?.b || WIKI.d[x]?.v)); } if (vbase && (VERB[vbase]?.b || WIKI.d[vbase]?.v)) { const cl = sentence(`${vbase}${pcm[3].replace(/^ (down|up|along) the (street|road|path|hall|hallway|corridor|beach|river|avenue)\b/, ' on the $2')}`, style, { conn: pcm[1] || /^(be|feel|know|have|want|need|like|love|hate|think|believe|see|hear|realize|understand|fear|wish|hope|remember|forget|lack|own|seem|look|sound|taste|smell)$/.test(vbase) ? 'seo' : 'myeonseo', inf: true }); const r = sentence(R, style); if (cl && r && /[가-힣]/.test(cl + r) && !/[a-z]{3,}/.test((cl + r).replace(/[A-Z][A-Za-z]*/g, ''))) return `${cl} ${r}`; } } } }
  if (!opt.conn) { const iw = /^If I were (you|him|her|them|Tom),?\s+(.+)$/.exec(raw.trim()) || /^(.+?),?\s+if I were (you|him|her|them|Tom)([.!?]?)$/.exec(raw.trim()); if (iw) { const first = /^If/.test(raw.trim()); const who = (first ? iw[1] : iw[2]).toLowerCase(); const rest = first ? iw[2] : iw[1] + (iw[3] || '.'); const r = sentence(rest.charAt(0).toUpperCase() + rest.slice(1), style); if (r && /[가-힣]/.test(r) && !/[a-z]{3,}/.test(r)) return `내가 ${({ you: '너', him: '그', her: '그녀', them: '그들', tom: '톰' })[who]}라면 ${r}`; } }
  if (!opt.conn) { const sh = /^(?:(What|Where|When|How|Which|Who) )?(?:should|shall) (I|we) ([a-z].*?)\?$/i.exec(raw.trim()); if (sh && verbInfo(tokens(preEn(sh[3]))[0] || '')) { const cl = sentence(preEn(sh[3]), style, { conn: 'adnf', inf: true }); if (cl && /[ㄹ을를갈볼할줄쓸살알올팔칠될][가-힣]*$|[가-힣]$/.test(cl) && !/[a-z]{3,}/.test(cl)) { const lc = cl.charCodeAt(cl.length - 1) - 0xac00; if (lc >= 0 && lc % 28 === 8) { const wk = sh[1] ? ({ what: '뭘', where: '어디서', when: '언제', how: '어떻게', which: '어느 것을', who: '누구를' })[sh[1].toLowerCase()] + ' ' : ''; return `${wk}${cl}까${style === 2 ? '요' : ''}?`; } } } }
  if (!opt.conn) { const it = /^(Is|Was) it true(?: that)? ((?:I|you|he|she|we|they|it|Tom|Mary|[A-Z][a-z]+|the [a-z]+)(?:'[a-z]+)? .+?)\?$/.exec(raw.trim()); if (it && clauseStart(tokens(preEn(it[2])))) { const cl = sentence(preEn(it[2]), style, { conn: 'adn', keepSubj: true, noSplit: true }); if (cl && /[가-힣]$/.test(cl) && !/[a-z]{3,}/.test(cl)) return `${cl} 게 ${it[1] === 'Was' ? ['사실이었니?', '사실이었어?', '사실이었어요?'][style] : ['사실이니?', '사실이야?', '사실이에요?'][style]}`; } }
  if (!opt.conn) { const ia = /^(.+?) (?:is|are|has been|have been) (?:now |(not) )?(inactive|active|enabled|disabled|unavailable|available)([.!]?)$/i.exec(raw.trim()); if (ia && ia[2] && ia[3].toLowerCase() !== 'available') ia.length = 0; else if (ia) { const iaNot = !!ia[2]; ia.splice(2, 1); const tk0 = tokens(ia[1]).filter(x => !/[.,!?]/.test(x)); if (tk0.length === 1 && unkWord(tk0[0])) { const v0 = iaNot ? '사용할 수 없' : { available: '사용할 수 있', unavailable: '사용할 수 없' }[ia[2].toLowerCase()]; if (v0) return `${josa(tk0[0], J.obj)} ${v0}${ia[3] ? (style === 0 ? '다.' : style === 1 ? '어.' : '어요.') : '음'}`; } const tk = tokens(ia[1]).filter(x => !/[.,!?]/.test(x)), np = readNP(tk, 0, { style }); if (np && np.end >= tk.length && !/[a-z]{3,}/.test(np.ko) && !np.pron && !/사람|남자|여자|아이|친구|학생|선생님|소년|소녀|톰|메리/.test(np.ko)) { const v = { inactive: '비활성화되었다', disabled: '비활성화되었다', active: '활성화되었다', enabled: '활성화되었다', unavailable: '사용할 수 없다', available: iaNot ? '사용할 수 없다' : '사용할 수 있다' }[ia[2].toLowerCase()]; const f = ia[3] ? (style === 0 ? v + '.' : style === 1 ? v.replace(/었다$/, '었어').replace(/있다$/, '있어').replace(/없다$/, '없어') : v.replace(/었다$/, '었어요').replace(/있다$/, '있어요').replace(/없다$/, '없어요')) : v.replace(/되었다$/, '됨').replace(/있다$/, '있음').replace(/없다$/, '없음'); return `${josa(np.ko, /available/i.test(ia[2]) ? J.obj : J.subj)} ${f}`; } }
    const nth = /^nothing (?:else )?to ([a-z].*?)([.!]?)$/i.exec(raw.trim()); if (nth && verbInfo(tokens(nth[1])[0] || '')) { const cl = sentence(preEn(nth[1]), style, { conn: 'adnf', inf: true }); if (cl && /[가-힣]$/.test(cl) && !/[a-z]{3,}/.test(cl)) return `${cl} 것 ${nth[2] ? ['없다.', '없어', '없어요'][style] : '없음'}`; }
    const wh = /^whether (.+?)([.!]?)$/i.exec(raw.trim()); if (wh && clauseStart(tokens(wh[1]))) { const cl = sentence(preEn(wh[1]), style, { conn: 'neunji', keepSubj: true, noSplit: true }); if (cl && /지$/.test(cl) && !/[a-z]{3,}/.test(cl)) return `${cl} 여부${wh[2] ? ['이다.', '야', '예요'][style] : ''}`; }
    const nt = /^((?:the |a |an )?[a-z]+(?: [a-z]+)?) to ([a-z]+)((?: [a-z]+){0,5})([.!]?)$/i.exec(raw.trim()); if (nt && !/^(no|nothing|not|never|how|what|where|when|why|who|which|whether|if)\b/i.test(nt[1]) && !BE.has(nt[1].split(' ').at(-1)) && !verbLike(tokens(nt[1])[0], tokens(nt[1])[1]) && verbInfo(nt[2]) && !PREP[nt[2]] && (!nounKo(nt[2].toLowerCase()) || /^ (for|the|a|an|your|my|all|this|these|it|them|with|from|in|on|into)\b/i.test(nt[3])) && !/^(back|switch|go|move|jump|return|progress|skip|navigate)$/i.test(nt[1].split(' ')[0])) { const tk = tokens(nt[1]).filter(x => !/[.,!?]/.test(x)), np = readNP(tk, 0, { style }); if (np && np.end >= tk.length && !np.pron && !/[a-z]{3,}/.test(np.ko)) { const cl = sentence(preEn(`to ${nt[2]}${nt[3]}`).replace(/^to /, ''), style, { conn: 'adnf', inf: true }); if (cl && /[가-힣]$/.test(cl) && !/[a-z]{3,}/.test(cl)) return `${cl} ${np.ko}${nt[4] ? ['이다.', '이야', '이에요'][style].replace(/^이/, lastSyll(np.ko).jong ? '이' : '') : ''}`; } } }
  if (!opt.conn && /^no match(es)?[.!]?$/i.test(raw.trim())) return /[.!]$/.test(raw.trim()) ? ['일치하는 항목이 없다.', '일치하는 항목이 없어', '일치하는 항목이 없어요'][style] : '일치하는 항목 없음';
  if (!opt.conn) { const no = /^no ([a-z][a-z -]*?)(?: (for|to|in|on|with|available|found|selected|specified)( [^.!?]*)?)?([.!]?)$/i.exec(raw.trim()); if (no && !/^(one|way|thanks|idea|matter|doubt|more|longer|wonder|kidding)\b/i.test(no[1]) && no[1].split(' ').length <= 4) { const tk = tokens(no[1]).filter(x => !/[.,!?]/.test(x)), np = readNP(tk, 0, { style }); if (np && np.end >= tk.length && !/[a-z]{3,}/.test(np.ko)) { let pre = ''; const p = (no[2] || '').toLowerCase(), rest = (no[3] || '').trim(); if (p === 'for' && rest) { const t2 = tokens(rest).filter(x => !/[.,!?]/.test(x)), n2 = readNP(t2, 0, { style }); if (n2 && n2.end >= t2.length && !/[a-z]{3,}/.test(n2.ko)) pre = `${n2.ko}에 대한 `; else pre = null; } else if (p === 'to' && rest && verbInfo(tokens(preEn('to ' + rest).replace(/^to /, ''))[0] || '')) { const c = sentence(preEn('to ' + rest).replace(/^to /, ''), style, { conn: 'adnf', inf: true }); pre = c && !/[a-z]{3,}/.test(c) ? c + ' ' : null; } else if (['available', 'found', 'selected', 'specified'].includes(p) && !rest) { pre = { selected: '선택된 ', specified: '지정된 ', available: '사용 가능한 ', found: '' }[p]; } else if (p) pre = null; if (pre !== null) { const lab = !no[4]; return `${pre}${np.ko} ${lab ? '없음' : ['없다.', '없어', '없어요'][style]}`.replace(/^\s+/, ''); } } } }
  if (!opt.conn) { const un = /^((?:error|warning|fatal error)\s*:\s*)?(?:unable to|could not|couldn't|cannot|can not|can't)\s+([a-z][^.!?]*?)([.!]?)$/i.exec(raw.trim()); if (un && verbInfo(tokens(un[2])[0] || '') && !PRON[tokens(un[2])[0]] && !/^[a-z]+ (and|or) [a-z]+\b/i.test(un[2])) { const cl = sentence(un[2], style, { conn: 'adnf', inf: true }); const past = false; if (cl && /[가-힣]$/.test(cl) && !/[a-z]{3,}/.test(cl.replace(/[A-Z][A-Za-z0-9]*/g, ''))) return `${un[1] ? ({ error: '오류', warning: '경고', 'fatal error': '치명적 오류' }[un[1].replace(/\s*:\s*$/, '').toLowerCase()] || '오류') + ': ' : ''}${cl} 수 ${!un[3] ? '없음' : past ? ['없었다.', '없었어', '없었어요'][style] : ['없다.', '없어', '없어요'][style]}`; } }
  if (!opt.conn) { const hw = /^(What|Who|Where|Why|How|When|Which)(?: in the world| on earth| the hell| the heck)\b\s*(.*)$/.exec(raw.trim()); if (hw) { const r = sentence(`${hw[1]} ${hw[2]}`.trim(), style); if (r && /[가-힣]/.test(r)) return '대체 ' + r; }
    const hl = /^How (long|many (?:more )?(hours|minutes|days|weeks|months|years)) (will|would|does|did|is|was)(?: it| this| that)? (?:going to )?take(?: (?:me|you|him|her|us|them))?(?: to ([a-z].+?))?\?$/i.exec(raw.trim()); if (hl) { const unit = hl[2] ? { hours: '몇 시간', minutes: '몇 분', days: '며칠', weeks: '몇 주', months: '몇 달', years: '몇 년' }[hl[2].toLowerCase()] + (/more/.test(hl[1]) ? ' 더' : '') : '얼마나'; const tn = /^(did|was)$/i.test(hl[3]) ? 'past' : /^(will|would)$/i.test(hl[3]) ? 'fut' : 'pres'; const pre = hl[4] ? sentence(hl[4], style, { conn: 'adn', inf: true }) + ' 데 ' : ''; if (!hl[4] || pre && !/[a-z]{3,}/.test(pre)) return `${pre}${unit} ${tn === 'past' ? ['걸렸니?', '걸렸어?', '걸렸어요?'][style] : tn === 'fut' ? ['걸릴까?', '걸릴까?', '걸릴까요?'][style] : ['걸리니?', '걸려?', '걸려요?'][style]}`; }
    const hm = /^How many more ([a-z]+) (.+)$/.exec(raw.trim()); if (hm) { const r = sentence(`How many ${hm[1]} ${hm[2]}`, style); if (r && /(며칠|몇 [가-힣]+)/.test(r) && !/[a-z]{3,}/.test(r)) return r.replace(/(며칠|몇 [가-힣]+?)([이가을를])?(?=[\s?])/, (m0, x, j) => j ? `${x}${j} 더` : `${x} 더`); }
    const hu = /^How much ([a-z]+) (.+)$/.exec(raw.trim()); if (hu && nounKo(hu[1]) && !VERB[hu[1]]) { const r = sentence(`How many ${hu[1]} ${hu[2]}`, style); const mm = r && /^(\S+?) 몇 개([이가을를])\s/.exec(r); if (mm) return r.replace(mm[0], `${josa(mm[1], /[이가]/.test(mm[2]) ? J.subj : J.obj)} 얼마나 `); } }
  if (!opt.conn) { const tn = /^There(?:'s| is| was) nothing (?:that )?((?:I|you|we|he|she|they|Tom|Mary) .+?)([.!?]?)$/.exec(raw.trim()); const tv = /^There(?:'s| is| was) nothing (?:else )?to ([a-z].+?)([.!?]?)$/.exec(raw.trim()); if (tv && verbInfo(tokens(tv[1])[0] || '')) { const past = /^There was/.test(raw.trim()); const cl = sentence(tv[1], style, { conn: 'adnf', inf: true }); if (cl && /[가-힣]$/.test(cl) && !/[a-z]{3,}/.test(cl)) return `${cl} 게 ${past ? ['없었다.', '없었어', '없었어요'][style] : ['없다.', '없어', '없어요'][style]}`; }
    if (tn && clauseStart(tokens(tn[1]))) { const past = /^There was/.test(raw.trim()); const cl = sentence(tn[1], style, { conn: 'adn', keepSubj: true, noSplit: true, rel: true }); if (cl && /[가-힣]$/.test(cl) && !/[a-z]{3,}/.test(cl)) return `${cl} 게 ${past ? ['없었다.', '없었어', '없었어요'][style] : ['없다.', '없어', '없어요'][style]}`; } }
  if (!opt.conn) { const na = /^Not (?:all|every)(?: of)? (.+?) (is|are|was|were|can|could|do|does|did|will|have|has|like|likes|liked|know|knew|want|wanted|need|needed)\b(.*?)([.!?]?)$/.exec(raw.trim()); if (na && na[1].split(/\s+/).length <= 4) { const past = /^(was|were|did|could|liked|knew|wanted|needed)$/.test(na[2]); const cl = sentence(`All ${/^(the|my|your|his|her|our|their|these|those|them|us|you)\b/.test(na[1]) ? 'of ' : ''}${na[1]} ${na[2]}${na[3]}`, style, { conn: 'adn', keepSubj: true, noSplit: true, tense: past ? 'past' : undefined }); if (cl && /^모든 /.test(cl) && !/[a-z]{3,}/.test(cl)) return `${cl.replace(/^모든 (\S+?)[은는]/, (m0, n) => '모든 ' + josa(n, J.subj))} ${past ? ['것은 아니었다.', '건 아니었어', '건 아니었어요'][style] : ['것은 아니다.', '건 아니야', '건 아니에요'][style]}`; } }
  { const el = /^(I|you|You|he|He|she|She|we|We|they|They|[A-Z][a-z]+) (can't|cannot|can not|don't|doesn't|didn't|won't|will not|do not|does not|did not|can|do|does|did|will)\s*([.!]?)$/.exec(raw.trim()); if (el && !opt.conn && !/^(It|This|That|There|What|Who|How|Why|Where|When|Yes|No)$/.test(el[1])) { const w = el[1].toLowerCase(), a = el[2].toLowerCase().replace(/^cannot$|^can not$/, "can't").replace(/^(doesn't|do not|does not)$/, "don't").replace(/^did not$/, "didn't").replace(/^will not$/, "won't").replace(/^does$/, 'do'); const p = PRON[w]; const sk = p ? (style === 2 && p.pol || p.ko) : (NAME[w] || nounKo(w)); if (sk && ELLIP[a] && !/[a-z]/i.test(sk)) { const head = josa(sk, J.topic), v = ELLIP[a][style]; return opt.conn ? `${head} ${v.replace(/(다|어|아|야|요)$/, '').replace(/ 그렇$/, ' 그렇')}` + '고' : `${head} ${v}${style === 0 ? '.' : ''}`; } } }
  if (!opt.conn) { CAPS = new Set((raw.match(/\b[A-Z][a-z]+\b/g) || []).map(w => w.toLowerCase())); ACRS = new Map((raw.match(/\b[A-Z][A-Z0-9]{1,6}s?\b/g) || []).filter(w => !/^(I|OK|A)$/.test(w)).map(w => [w.toLowerCase(), w])); }
  if (!opt.conn) raw = preEn(raw);
  if (!opt.conn) { const ia = /^(Is|Was) (that|this|it) (all|everything|the only thing) (.+)\?$/.exec(raw.trim()); if (ia && clauseStart(tokens(ia[4]))) { const r = sentence(`${ia[2][0].toUpperCase() + ia[2].slice(1)} ${ia[1].toLowerCase()} ${ia[3]} ${ia[4]}?`, style); if (r && /[가-힣]/.test(r) && !/[a-z]{3,}/.test(r)) return r; } }
  if (!opt.conn) { const at = /^([A-Z][a-z]+), (isn't|wasn't) (it|that)\?$/.exec(raw.trim()); if (at && adjBase(at[1].toLowerCase())) { const r = sentence(`It ${at[2] === 'wasn\'t' ? 'was' : 'is'} ${at[1].toLowerCase()}, ${at[2]} it?`, style); if (r && /[가-힣]/.test(r)) return r; } }
  if (!opt.conn) { const fa = /^([A-Za-z]+(?:-[a-z]+)*),\s+(.+)$/.exec(raw.trim()); if (fa && ADV[fa[1].toLowerCase()] && !/^(then|so|well|yes|no|please|oh|okay|ok|however|also|still)$/i.test(fa[1]) && isImpStart(tokens(fa[2])) && !PRON[tokens(fa[2])[0]]) { const r = sentence(fa[2], style, opt); if (r && /[가-힣]/.test(r)) return `${ADV[fa[1].toLowerCase()]} ${r}`; } }
  if (!opt.conn) { const pp = /^(.*?),?\s*please([.!?]?)\s*$/i.exec(raw.trim()); if (pp && pp[1] && PHRASE[norm(pp[1])]) { const v = PHRASE[norm(pp[1])]; return Array.isArray(v) ? v[style] : v; } }
  if (!opt.conn) {
    const NW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, 'a quarter': 15, half: 30, 'twenty-five': 25 };
    const tm = /^it'?s ((?:a )?quarter|half|[a-z-]+|\d+) (to|past) ([a-z]+|\d+)[.!]?$/i.exec(raw.trim());
    if (tm) { const mi = NW[tm[1].toLowerCase().replace(/^quarter$/, 'a quarter')] ?? +tm[1], hr = NW[tm[3].toLowerCase()] ?? +tm[3]; if (mi && hr) { const t0 = tm[2].toLowerCase() === 'to' ? `${hr}시 ${mi}분 전` : mi === 30 ? `${hr}시 반` : `${hr}시 ${mi}분`; return t0 + ['이다', '이야', '이에요'][style] + '.'; } }
    const nb = /^there(?:'s| is| was) (nobody|no one)( here| there| in the room| at home)?[.!]?$/i.exec(raw.trim()); if (nb) { const w = (nb[2] || '').trim().toLowerCase(); const loc = { here: '여기 ', there: '거기 ', 'in the room': '방에 ', 'at home': '집에 ' }[w] || ''; const pst = /was/i.test(raw); return `${loc}아무도 ${pst ? ['없었다', '없었어', '없었어요'][style] : ['없다', '없어', '없어요'][style]}`; }
    const df = /^what(?:'s| is) the difference between ([a-z ]+?) and ([a-z ]+?)\?$/i.exec(raw.trim());
    if (df) { const nk = x => x.trim().split(/\s+/).filter(w => !['a', 'an', 'the'].includes(w.toLowerCase())).map(w => nounKo(w.toLowerCase()) || (/^[A-Z]/.test(w) ? w : null)); const A = nk(df[1]), B = nk(df[2]); if (A.every(Boolean) && B.every(Boolean)) { const a = A.join(' '), b = B.join(' '); return `${a}${josa(a, J.and).slice(a.length)} ${b}의 차이는 ${['무엇인가', '뭐야', '뭐예요'][style]}?`; } }
  }
  { const nl = /^\s*([A-Za-z]+(?:\s*,\s*[A-Za-z]+)+)\s*([.!]?)\s*$/.exec(raw); if (nl) { const it = nl[1].split(/\s*,\s*/); if (it.every(x => NATIVE_NUM[x.toLowerCase()])) return it.map(x => NATIVE_NUM[x.toLowerCase()]).join(', ') + (nl[2] || ''); } }
  if (!opt.conn) SENT_TECH = FORCE_TECH || DOC_TECH || TOP_LOWER || ENTER_TECH || techCount(raw) >= 1;
  // 제목 꼴: 문장부호 없는 짧은 줄. "Step 1: X" → 1단계: X, "Installing the App" → 앱 설치, "Opening a File" → 파일 열기
  if (!opt.conn && !/[.!?]\s*$/.test(raw.trim()) && raw.trim().split(/\s+/).length <= 8 && !PHRASE[norm(raw)]) {
    const st = /^step (\d+)\s*[:.-]\s*(.+)$/i.exec(raw.trim());
    if (st) return `${st[1]}단계: ${heading(st[2], style) || sentence(st[2], style)}`;
    const hd = heading(raw.trim(), style); if (hd) return hd;
  }
  if (!opt.conn) { const ns = numberSentence(raw, style); if (ns) return ns;
    const said = /^it is (said|believed|thought|known|reported) that (.+?)([.!?]?)$/i.exec(raw.trim());
    if (said && clauseStart(tokens(said[2]))) { const o2 = { style, tense: 'pres', mood: 'decl', neg: false }; return tidy([sentence(said[2], style, { conn: 'dago', keepSubj: true, noSplit: true }), { said: '하다', believed: '믿어지다', thought: '여겨지다', known: '알려져 있다', reported: '보도되다' }[said[1].toLowerCase()] === '하다' ? finish('하다', o2) : finish({ believed: '믿어지다', thought: '여겨지다', known: '알려져 있다', reported: '보도되다' }[said[1].toLowerCase()], o2)], said[3] || '.', o2); }
    const isth = /^((?:the|my|our|your|his|her|their|one|another|the only|the main|the real) (?:[a-z]+ ){0,2}?(?:news|problem|thing|point|truth|fact|idea|trouble|question|answer|plan|hope|result|rule|difference|advantage|disadvantage|catch|issue|bad news|good news|funny thing|important thing|worst part|best part))(?: is|'s| was) that (.+?)([.!?]?)$/i.exec(raw.trim());
    if (isth && clauseStart(tokens(isth[2]))) { const tn = tokens(isth[1]).filter(x => !/[.,!?]/.test(x)), np = readNP(tn, 0, { style }); const cl = np && np.end >= tn.length && sentence(isth[2], style, { conn: 'dago', keepSubj: true, noSplit: true }); if (cl && /고$/.test(cl)) { const o2 = { style, tense: /\bwas$/i.test(isth[0].slice(0, isth[1].length + 4)) ? 'past' : 'pres', mood: 'decl', neg: false }; return tidy([josa(np.ko, J.topic), cl.replace(/고$/, '는'), copula('것', o2)], isth[3] || '.', o2); } }
    const itadj = /^it(?: is|'s|) ([a-z]+) that (.+?)([.!?]?)$/i.exec(raw.trim());
    if (itadj && adjBase(itadj[1].toLowerCase()) && clauseStart(tokens(itadj[2]))) { const o2 = { style, tense: 'pres', mood: 'decl', neg: false }; return tidy([sentence(itadj[2], style, { conn: 'adn', keepSubj: true, noSplit: true }) + ' 것은', finish(adjBase(itadj[1].toLowerCase()), { ...o2, adj: true })], itadj[3] || '.', o2); }
    const much = /^there(?: is|'s) (?:so much|a lot|so many things|many things) (?:that )?(.+?)([.!?]?)$/i.exec(raw.trim());
    if (much && clauseStart(tokens(much[1]))) { const o2 = { style, tense: 'pres', mood: 'decl', neg: false }; return tidy([sentence(much[1], style, { conn: 'adn', keepSubj: true, noSplit: true, dropSubj: /^i\b/i.test(much[1]) }) + ' 게', finish('많다', { ...o2, adj: true })], much[2] || '.', o2); }
    const tov = /^to ([a-z][^,]+),\s*(.+)$/i.exec(raw.trim());
    if (tov && verbInfo(tokens(tov[1])[0] || '')) { SENT_TECH = SENT_TECH || techCount(raw) >= 1; return `${sentence(tov[1], style, { conn: SENT_TECH ? 'ryeomyeon' : 'wihae', inf: true })} ${sentence(tov[2], style)}`; }
    const thk = /^thanks to (.+?)[.!]?$/i.exec(raw.trim());
    if (thk) { const tk = tokens(thk[1]).filter(x => !/[.,!?]/.test(x)), np = readNP(tk, 0, { style }); if (np && np.end >= tk.length) return `${np.ko}에게 ${['감사드린다', '고마워', '감사드립니다'][style]}${/!\s*$/.test(raw) ? '!' : '.'}`; }
    const seeD = /^see (.+?) for (?:more )?(?:details|information|more)[.!]?$/i.exec(raw.trim());
    if (seeD) { const tk = tokens(seeD[1]).filter(x => !/[.,!?]/.test(x)), np = readNP(tk, 0, { style }); if (np && np.end >= tk.length) return `자세한 내용은 ${josa(np.ko, J.obj)} ${['참고하세요.', '참고해', '참고하세요'][style]}`; }
    const ms = /^make sure (?:that )?(.+?)[.!]?$/i.exec(raw.trim());
    if (ms && clauseStart(tokens(ms[1]))) return `${sentence(ms[1], style, { conn: 'neunji', keepSubj: true, noSplit: true })} ${['확인하세요.', '확인해', '확인하세요'][style]}`;
    const nt = /^(?:note|please note) that (.+?)[.!]?$/i.exec(raw.trim());
    if (nt && clauseStart(tokens(nt[1]))) return `${sentence(nt[1], style, { conn: 'adn', keepSubj: true, noSplit: true })} 점에 ${['유의하세요.', '유의해', '유의하세요'][style]}`;
    const fm = /^for more (?:information|details)(?: about ([^,]+))?,?\s*(?:see|refer to|check|read)\s+(.+?)[.!]?$/i.exec(raw.trim());
    if (fm) { const tk = tokens(fm[2]).filter(x => !/[.,!?]/.test(x)), np = readNP(tk, 0, { style }); if (np) return `${fm[1] ? (readNP(tokens(fm[1]), 0, { style })?.ko || fm[1]) + '에 대한 ' : ''}자세한 내용은 ${josa(np.ko, J.obj)} ${['참고하세요.', '참고해', '참고하세요'][style]}`; }
    const lk = /^it (?:looks|seems|sounds) (?:like|as if|that) (.+?)([.!?]?)$/i.exec(raw.trim());
    if (lk && clauseStart(tokens(lk[1]))) { const o2 = { style, tense: 'pres', mood: lk[2] === '?' ? 'q' : 'decl', neg: false }; return tidy([sentence(lk[1], style, { conn: 'adn', keepSubj: true, noSplit: true }) + ' 것', finish('같다', { ...o2, adj: true })], lk[2] || '.', o2); }
    const tag = /^(.+?),\s*(?:(?:is|are|was|were|do|does|did|can|could|will|would|have|has|should)(?:n't| not)?\s+(?:it|you|he|she|they|we|i|there)|right|huh|eh)\?$/i.exec(raw.trim());
    if (tag && tag[1].split(/\s+/).length >= 2) return sentence(tag[1] + '.', style === 0 ? 1 : style, opt).replace(/[.]$/, '') + ['', ', 그렇지?', ', 그렇죠?'][style === 0 ? 1 : style];
    const tk0 = /^it (took|takes|will take)(?: (me|you|him|her|us|them))? (.+?) to ([a-z].+?)([.!?]?)$/i.exec(raw.trim());
    if (tk0) { const tn = tokens(tk0[3]).filter(x => !/[.,!?]/.test(x)), np = readNP(tn, 0, { style });
      if (np && np.end >= tn.length) { const cl = sentence(tk0[4], style, { conn: 'adn', inf: true }); const o2 = { style, tense: /took/i.test(tk0[1]) ? 'past' : /will/i.test(tk0[1]) ? 'fut' : 'pres', mood: tk0[5] === '?' ? 'q' : 'decl', neg: false }; return tidy([cl + ' 데', josa(np.ko, J.subj), finish('걸리다', o2)], tk0[5] || '.', o2); } }
    const wlm = /^would you like me to (.+?)\?$/i.exec(raw.trim());
    if (wlm) { const cl = sentence(wlm[1], style, { conn: 'gi', inf: true }).replace(/기$/, ''); return `${aeo(cl.split(' ').pop() + '다').length ? cl.replace(/(\S+)$/, x => aeo(x + '다')) : cl} ${['드릴까?', '줄까?', '드릴까요?'][style]}`; }
    const wdw = /^why don't (we|you) (.+?)\?$/i.exec(raw.trim());
    if (wdw) { const cl = sentence(wdw[2], style, { conn: 'adn', inf: true }); return `${cl} 게 ${['어떠니?', '어때?', '어때요?'][style]}`; }
    const mind = /^(?:do|would) you mind if i\s+(.+?)\?$/i.exec(raw.trim());
    if (mind) return sentence('Can I ' + mind[1].replace(/^(\w+)ed\b/, (m0, v) => (VERB[v] ? v : VERB[v + 'e'] ? v + 'e' : m0)) + '?', style, opt); }
  for (const w of raw.toLowerCase().match(/[a-z]+/g) || []) morph(w);
  if (!opt.conn) { const m = MEMORY.get(norm(raw)) || MEMORY.get(memKey(raw)); if (m?.[style]) return m[style]; if (!/[.!?]\s*$/.test(raw) && UI_MEM.has(memKey(raw))) return UI_MEM.get(memKey(raw)); }
  if (!opt.conn && !opt.noSplit) {
    const sp = splitClauses(raw);
    if (sp) {
      const endP = /[?!.]$/.test(raw.trim()) ? raw.trim().slice(-1) : '';
      const s1 = subjOf(tokens(sp.first)), s2 = subjOf(tokens(sp.second)), same = s1 && s1 === s2;
      const first = sentence(sp.first.replace(/[.,!?]+$/, ''), style, { conn: sp.conn, keepSubj: !!(s1 && s2 && !same) });
      let secRaw = sp.second.replace(/[,]+$/, '').replace(/[.!?]*$/, '') + endP;
      if (sp.shared && /\b(will|'ll|going to)\b/i.test(sp.first) && verbLike(tokens(secRaw)[0], tokens(secRaw)[1])) secRaw = 'will ' + secRaw;
      const second = sentence(secRaw, style, { noImp: !!sp.shared, dropSubj: same, keepSubj: !!(s1 && s2 && !same) });
      return first + ' ' + second;
    }
  }
  if (!opt.conn) { CAPS = new Set((raw.match(/\b[A-Z][a-z]+\b/g) || []).map(w => w.toLowerCase())); ACRS = new Map((raw.match(/\b[A-Z][A-Z0-9]{1,6}s?\b/g) || []).filter(w => !/^(I|OK|A)$/.test(w)).map(w => [w.toLowerCase(), w])); }
  SENT_MED = DOC_MED || medCount(raw) >= 1;
  SENT_TECH = FORCE_TECH || DOC_TECH || TOP_LOWER || ENTER_TECH || techCount(raw) >= 1;
  SENT_VULG = !SENT_MED && (DOC_VULG || sentVulgar(raw, hasPlain));
  const key = norm(raw);
  if (MEMORY.has(key) && !opt.conn && MEMORY.get(key)[style]) return MEMORY.get(key)[style];
  if (!opt.conn) { const tp = fromTemplate(raw, style); if (tp) return tp; }
  const endP = opt.conn ? '' : /[?!]$/.test(raw.trim()) ? raw.trim().slice(-1) : (/\.$/.test(raw.trim()) ? '.' : '');
  const voc = /^(.+?),\s*([A-Z][a-z]+)\s*([?.!]?)$/.exec(raw.trim());
  if (voc && !opt.conn && (NAME[voc[2].toLowerCase()] || !WIKI.d[voc[2].toLowerCase()])) { const nm = NAME[voc[2].toLowerCase()] || voc[2]; return `${nm}, ${sentence(voc[1] + voc[3], style, opt)}`; }
  if (!opt.conn) { const cm = /^([^,;"]{1,60}?),\s+([^;"]+)$/.exec(raw.trim()); if (cm) { const L = cm[1].trim(), R = cm[2].trim(), lt = tokens(L).filter(x => !/[.,!?]/.test(x)), rt = tokens(R).filter(x => !/[.,!?]/.test(x)), l0 = lt[0] || '', r0 = rt[0] || '';
    const rOk = rt.length >= 2 && (clauseStart(rt) || isImpStart(rt) || WH[r0] && rt.length >= 3 || (BE.has(r0) || MODAL[r0] || ['do', 'does', 'did', 'have', 'has'].includes(r0)) && /\?$/.test(R)) && !CONJ[r0] && !['and', 'but', 'so', 'or', 'then', 'which', 'who'].includes(r0);
    const PERS = /^(mom|mommy|mum|dad|daddy|mother|father|sir|madam|honey|darling|guys|everyone|everybody|kids|children|boys|girls|teacher|doctor|grandma|grandpa|son|ladies and gentlemen)$/i;
    const nmL = lt.length <= 2 && (PERS.test(L) || lt.length === 1 && /^[A-Z]/.test(L) && NAME[l0]);
    if (nmL && rOk) { const nk = NAME[l0] || nounKo(L.toLowerCase()) || nounKo(l0); const r = sentence(R, style); if (nk && r && /[가-힣]/.test(r)) return `${nk}, ${r}`; }
    const TADV = /^(nowadays|these days|today|yesterday|tomorrow|recently|lately|sometimes|usually|later|tonight|last night|this morning|every day|someday|at first|in the end|at last|this year|last year|next year|every morning|every year|once upon a time|long ago|back then|in the past|in the future)$/i;
    const ppL = (/^(in|on|at|during|after|before|since|by|from|throughout|within|under|among|near|across|around|without|despite|with|for|over|on top of|in front of)$/i.test(l0) && lt.length >= 2 && lt.length <= 7 && !hasVerb(lt.slice(1)) || TADV.test(L) || lt.length === 1 && /-/.test(l0) && ADV[l0.toLowerCase()]) && !/^(for example|for instance|in fact|by the way|in addition|in conclusion|in other words|on the other hand|after all|at least|in general|for now|in any case|of course|in short)$/i.test(L);
    if (ppL && rOk && !TADV.test(L) === !TADV.test(L)) { const e = /[.!?]$/.test(R) ? R.slice(-1) : ''; const body = R.replace(/[.!?]$/, ''); const r = sentence(`${body} ${L[0].toLowerCase() + L.slice(1)}${e}`, style); if (r && /[가-힣]/.test(r) && !/[a-z]{3,}/.test(r.replace(/[A-Z][A-Za-z]*/g, ''))) return r; }
    if (!nmL && !ppL && lt.length >= 2 && hasVerb(lt) && clauseStart(lt) && rOk && !CONJ[l0] && !SUBORD.has(l0) && !WH[l0] && !/^(yes|no|well|oh|ok|okay|so|and|but|please)$/i.test(l0)) { const a1 = sentence(L + '.', style).replace(/[.]$/, ''), b1 = sentence(R, style); if (a1 && b1 && /[가-힣]/.test(a1) && /[가-힣]/.test(b1)) return `${a1}, ${b1}`; }
  } }
  // 쉼표로 나뉜 말: 앞이 관용구이거나 뒤가 부르는 말(you + 명사)이면 나눠서 옮긴다
  const parts = raw.split(/\s*,\s*/);
  if (parts.length > 1 && (PHRASE[norm(parts[0])] || /^\s*you\s+[a-z]+[.!?]*$/i.test(parts.at(-1)))) {
    return parts.map((p, i) => {
      const m = /^\s*you\s+([a-z]+)([.!?]*)$/i.exec(p);
      if (i && m) { const n = nounKo(m[1].toLowerCase()); if (n) return `이 ${josa(n, J.voc)}${m[2]}`; }
      if (!i && /^(no|yes|yeah|nope|yep)$/i.test(p.trim())) return ({ no: ['아니', '아니', '아니요'], nope: ['아니', '아니', '아니요'], yes: ['응', '응', '네'], yeah: ['응', '응', '네'], yep: ['응', '응', '네'] })[p.trim().toLowerCase()][style];
      return sentence(p + (i < parts.length - 1 ? '' : ''), style);
    }).join(', ');
  }
  // X, please. / Please X(명사구) → X 주세요
  const pl = /^(?:please,?\s+(.+?)|(.+?),?\s+please)[.!]?$/i.exec(raw.trim());
  if (pl && !opt.conn) {
    const tk = tokens(pl[1] || pl[2]).filter(x => !/[.,!?]/.test(x)), np = readNP(tk, 0, { style });
    if (np && np.end >= tk.length && !verbLike(tk[0], tk[1])) return np.ko + [' 부탁한다.', ' 줘', ' 주세요'][style];
  }
  // 나이: X is 20 years old → X는 20살이다
  const age = /^(.+?)(?:\s+(am|is|are|was|were)|'(s|m|re))\s+(\d+|[a-z]+(?:[ -][a-z]+)?)\s+years?\s+old([?.!]?)$/i.exec(raw.trim());
  if (age) { age[2] = age[2] || 'is'; const n = numOf(age[4]); age.splice(3, 1); if (n == null) age[3] = null; else age[3] = String(n); }
  if (age && age[3] && !opt.conn) {
    const tk = tokens(age[1]).filter(x => !/[.,!?]/.test(x)), np = readNP(tk, 0, { style });
    if (np && np.end >= tk.length) {
      const o2 = { style, tense: /was|were/i.test(age[2]) ? 'past' : 'pres', mood: age[4] === '?' ? 'q' : 'decl', neg: false };
      const drop = style !== 0 && ['i', 'you'].includes(np.pron);
      return tidy([drop ? '' : josa(np.ko, J.topic), copula(age[3] + '살', o2)], age[4] === '?' ? '?' : age[4] === '!' ? '!' : '.', o2);
    }
  }
  const exc = /^how\s+([a-z]+)\s+(.+?)\s+(?:is|are|was|were)\s*!$/i.exec(raw.trim());
  if (exc && adjBase(exc[1].toLowerCase()) && !opt.conn) { const tk = tokens(exc[2]), np = readNP(tk, 0, { style }); if (np && np.end >= tk.length) return `${josa(np.ko, J.topic)} 정말 ${stemOf(adjBase(exc[1].toLowerCase()))}${['구나!', '네!', '네요!'][style]}`; }
  const exc2 = /^what\s+an?\s+(.+?)\s*!$/i.exec(raw.trim());
  if (exc2 && !opt.conn) { const tk = tokens(exc2[1]), np = readNP(tk, 0, { style }); if (np && np.end >= tk.length) return `정말 ${np.ko}${lastSyll(np.ko).jong ? '이' : ''}${['구나!', '네!', '네요!'][style]}`; }
  const mind = /^(?:do|would) you mind if i\s+(.+?)\?$/i.exec(raw.trim());
  if (mind && !opt.conn) return sentence('Can I ' + mind[1].replace(/^(\w+)ed\b/, (m0, v) => (VERB[v] ? v : VERB[v + 'e'] ? v + 'e' : m0)) + '?', style, opt);
  const hm = /^how much (?:is|are|was)\s+(.+?)\?$/i.exec(raw.trim());
  if (hm && !opt.conn) { const tk = tokens(hm[1]).filter(x => !/[.,!?]/.test(x)); let np = readNP(tk, 0, { style }); let extra = ''; if (np && PREP[tk[np.end]]) { const n2 = readNP(tk, np.end + 1, { style }); if (n2 && n2.end >= tk.length) { extra = n2.ko + { to: '까지 ', for: ' ', in: '의 ', of: '의 ' }[tk[np.end]] || ''; np = { ...np, end: n2.end }; } } if (np && np.end >= tk.length) return `${extra}${josa(np.ko, J.topic)} ${['얼마니?', '얼마야?', '얼마예요?'][style]}`; }
  const sry = /^(?:i(?:'m| am) )?(?:so |very |really )?sorry (?:for |about )?(.+?)[.!]?$/i.exec(raw.trim());
  if (sry && !opt.conn && !/^(sorry)$/i.test(raw.trim())) { const r = sry[1], tk = tokens(r).filter(x => !/[.,!?]/.test(x));
    let ko = null;
    if (/ing$/.test(tk[0]) && (coreBase(tk[0]) || tk[0] === 'being' || verbInfo(tk[0]))) ko = sentence(r.replace(/^being\b/i, 'be'), style, { conn: 'seo', inf: true });
    else if (clauseStart(tk)) ko = sentence(r, style, { conn: 'seo', keepSubj: true, dropSubj: /^i\b/i.test(r) });
    else { const np = readNP(tk, 0, { style }); if (np && np.end >= tk.length) ko = np.ko + josa(np.ko, J.subj).slice(np.ko.length); }
    if (ko) return `${ko} ${['미안하다.', '미안해', '죄송합니다'][style]}`; }
  const thx = /^thank(?:s| you)(?: (?:so|very) much)? for\s+(.+?)[.!]?$/i.exec(raw.trim());
  if (thx && !opt.conn) { const tk = tokens(thx[1]).filter(x => !/[.,!?]/.test(x)); let np = /ing$/.test(tk[0]) && coreBase(tk[0]) ? { ko: sentence(thx[1], style, { conn: 'seo', inf: true }).replace(/([가-힣])서$/, (m0, c) => /^(줘|주어|드려)$/.test(m0.slice(-3, -1)) ? m0 : c + (style === 2 ? ' 주셔서' : ' 줘서')), end: tk.length, v: true } : readNP(tk, 0, { style }); if (np && np.end < tk.length && !np.v) { const r = sentence(thx[1], 0).replace(/[.]$/, ''); if (!/[a-z]/i.test(r)) np = { ko: r, end: tk.length }; } if (np && np.end >= tk.length) return np.v ? `${np.ko} ${['고맙다.', '고마워', '감사합니다'][style]}` : `${np.ko} ${['고맙다.', '고마워', '감사합니다'][style]}`; }
  const hab = /^(?:how|what) about\s+(.+?)\?$/i.exec(raw.trim());
  if (hab && !opt.conn) { hab[1] = hab[1].replace(/^(some|any) (more )?/i, ''); const tk = tokens(hab[1]).filter(x => !/[.,!?]/.test(x)); const np = /ing$/.test(tk[0]) && coreBase(tk[0]) ? { ko: sentence(hab[1], style, { conn: 'adn', inf: true }) + ' 건', end: tk.length } : readNP(tk, 0, { style }); if (np && np.end >= tk.length) return `${np.pron ? josa(np.ko, J.topic) : np.ko} ${['어떠니?', '어때?', '어때요?'][style]}`; }
  if (['ok', 'okay', 'alright', 'all right'].includes(key) && endP === '?') return ['괜찮니?', '괜찮아?', '괜찮아요?'][style];
  const keyX = (() => { let x = key.replace(/[‘’]/g, "'"); for (const [re, r] of CONTR) x = x.replace(re, r); return x.replace(/\s+/g, ' ').trim(); })();
  if (!PHRASE[key] && PHRASE[keyX] && !opt.conn) return PHRASE[keyX][style] + (endP === '!' && !/[!?]$/.test(PHRASE[keyX][style]) ? '!' : '');
  if (PHRASE[key] && !opt.conn) return PHRASE[key][style] + (endP === '!' && !/[!?]$/.test(PHRASE[key][style]) ? '!' : '');
  const colon = /:\s*$/.test(raw.trim());
  const listRaw = raw.replace(/,\s+(?=[^,]+,?\s+(?:and|or)\s)/g, ' andlist ');
  const t0 = tokens(listRaw).filter(x => !/[.,!?]/.test(x));
  const listPos = new Set(t0.map((x, j) => (x === 'andlist' ? j : -1)).filter(j => j >= 0));
  const t = t0.map(x => (x === 'andlist' ? 'and' : x));
  if (!t.length) return raw;
  if (endP === '?' && t.indexOf('please') > 1) t.splice(t.indexOf('please'), 1);
  let modalPerf = null;
  for (let k = 0; k < t.length; k++) {
    const h = t[k + 1] === 'not' ? k + 2 : k + 1;
    if (['should', 'could', 'must', 'might', 'would'].includes(t[k]) && t[h] === 'have' && t[h + 1] && (PARTICIPLE[t[h + 1]] || /ed$|en$/.test(t[h + 1]))) { modalPerf = t[k]; t.splice(h, 1); if (t[h] === 'been') t.splice(h, 1, 'be'); break; }
    if (['have', 'has'].includes(t[k]) && (t[k + 1] === 'been' && t[k + 2] === 'to' || ['never', 'ever'].includes(t[k + 1]) && t[k + 2] === 'been' && t[k + 3] === 'to')) { t[t.indexOf('been', k)] = 'gone'; break; }
    if (['have', 'has', 'had'].includes(t[k]) && (t[k + 1] === 'been' || ['never', 'just', 'already', 'not', 'always'].includes(t[k + 1]) && t[k + 2] === 'been')) { const b = t.indexOf('been', k); t.splice(b, 1); t[k] = ['i', 'he', 'she', 'it'].includes(t[k - 1]) || !PRON[t[k - 1]] ? 'was' : 'were'; break; }
  }
  if (t.length === 1 && !hasPlain(t[0]) && vSense(t[0], 'i')) return vSense(t[0], 'i') + (endP === '!' ? '!' : '');
  const ctx = { style };
  const o = { style, tense: 'pres', mood: endP === '?' ? 'q' : 'decl', neg: false, conn: opt.conn, inf: !!opt.inf, rel: !!opt.rel, colon: !opt.conn && colon };
  let pleaseImp = false, there = false;
  ctx.listPos = listPos;
  let i = 0, wh = null, subj = null, front = [], back = [], obj = null, comp = null, pred = null, aux = [], vinfo = null, infSubj = null; const loose = [];
  const infOK = k => t[k] === 'to' && t[k + 1] && (t[k + 1] === 'be' || verbInfo(t[k + 1]) || PHRASAL[t[k + 1] + ' ' + t[k + 2]]) && (VERB[lemma(t[k + 1])] || PHRASAL[t[k + 1] + ' ' + t[k + 2]] || t[k + 1] === 'be' || !NOUN[t[k + 1]] && !WIKI.d[t[k + 1]]?.n && !CAPS.has(t[k + 1])) && !(['work', 'school', 'bed', 'sleep', 'church', 'play'].includes(t[k + 1]) && ['go', 'come', 'get', 'went', 'came', 'got', 'going'].includes(t[k - 1]));
  const joinFrom = k => t.slice(k).join(' ').replace(/ _s\b/g, "'s").replace(/_/g, ' ');
  const relOK = np => !np.pron || /thing$|one$|body$/.test(np.pron);
  const relAt = k => {                             // the book (that) I bought → 내가 산 책
    if (['that', 'who', 'which', 'whom'].includes(t[k]) && t[k + 1]) { const gap = verbLike(t[k + 1], t[k + 2]) || BE.has(t[k + 1]) || !!MODAL[t[k + 1]] || !!coreBase(t[k + 1]) || ['do', 'does', 'did', 'have', 'has', 'had'].includes(t[k + 1]); return sentence(joinFrom(k + 1), style, { conn: 'adn', inf: gap, keepSubj: true, rel: true }); }
    if (['where', 'when'].includes(t[k]) && t[k + 1] && clauseStart(t.slice(k + 1))) return sentence(joinFrom(k + 1), style, { conn: 'adn', keepSubj: true });
    if (['i', 'you', 'he', 'she', 'we', 'they'].includes(t[k]) && clauseStart(t.slice(k))) return sentence(joinFrom(k), style, { conn: 'adn', keepSubj: true });
    return null;
  };
  const negInf = k => t[k] === 'not' && infOK(k + 1);
  const infClause = (k, conn, neg = false) => sentence((neg ? 'never ' : '') + t.slice(k).join(' ').replace(/ _s\b/g, "'s").replace(/_/g, ' '), style, { conn, inf: true });
  // 감탄·호칭 앞머리
  while (t[i] && ['oh', 'hey', 'well', 'wow', 'yes', 'no', 'please', 'so', 'and', 'but', 'okay'].includes(t[i]) && (t.length > i + 2 || t[i] === 'please' && t.length === i + 2 && verbInfo(t[i + 1] || '') && !PRON[t[i + 1]])) {
    front.push({ oh: '아,', hey: '야,', well: '음,', wow: '와,', yes: style === 2 ? '네,' : '응,', no: style === 2 ? '아니요,' : '아니,', please: '제발', so: '그래서', and: '그리고', but: '하지만', okay: '좋아,' }[t[i]]); i++;
  }
  while (t[i] && ADV[t[i]] && /_/.test(t[i]) && t.length > i + 2) { back.push(ADV[t[i]]); i++; }
  while (t[i] && ADV[t[i]] && (/ly$/.test(t[i]) || ['however', 'therefore', 'instead'].includes(t[i]) || ['maybe', 'perhaps', 'actually', 'suddenly', 'finally', 'sometimes', 'usually', 'recently', 'then', 'now', 'today', 'yesterday', 'tomorrow', 'anyway', 'probably', 'still', 'later', 'soon', 'tonight', 'nowadays', 'lately', 'someday', 'once', 'again'].includes(t[i])) && (PRON[t[i + 1]] || CAPS.has(t[i + 1]) || ['the', 'my', 'your', 'his', 'her', 'our', 'their', 'there'].includes(t[i + 1])) && t.length > i + 2) { back.push(ADV[t[i]]); i++; }
  if (['who', 'what', 'where'].includes(t[i]) && BE.has(t[i + 1])) {
    const np = readNP(t, i + 2, ctx);
    if (np && np.end >= t.length) {
      if (['was', 'were'].includes(t[i + 1])) o.tense = 'past';
      const head = (style !== 0 && np.pron === 'you') ? '' : josa(np.ko, J.topic) + ' ';
      return tidy([...front, head + copula({ who: '누구', what: '뭐', where: '어디' }[t[i]], { ...o, mood: 'q' })], '?', { ...o, mood: 'q' });
    }
  }
  let whObj = null;
  // What color is your car? / What language was that? / Whose car is this? / What does this mean?
  { const m = /^(what|which|whose)\s+(?:kind of\s+|sort of\s+)?([a-z]+)\s+(is|are|was|were)\s+(.+?)\?$/i.exec(raw.trim().replace(/['’]s\b/, ' is'));
    if (m && nounKo(m[2].toLowerCase()) && !opt.conn) { const tk = tokens(m[4]).filter(x => !/[.,!?]/.test(x)), np = readNP(tk, 0, ctx);
      if (np && np.end >= tk.length) { const head = { what: '무슨', which: '어느', whose: '누구' }[m[1].toLowerCase()], o2 = { ...o, tense: /was|were/i.test(m[3]) ? 'past' : 'pres', mood: 'q' };
        const sj = { 이것: '이건', 그것: '그건', 저것: '저건' }[np.ko] && style === 1 ? { 이것: '이건', 그것: '그건', 저것: '저건' }[np.ko] : josa(np.ko, J.topic);
        return tidy([...front, sj, copula(`${head} ${nounKo(m[2].toLowerCase())}`, o2)], '?', o2); } }
    const mm = /^what (?:does|do|did) (.+?) mean\?$/i.exec(raw.trim());
    if (mm && !opt.conn) { const tk = tokens(mm[1]).filter(x => !/[.,!?]/.test(x)), np = readNP(tk, 0, ctx); if (np && np.end >= tk.length) { const o2 = { ...o, mood: 'q', tense: /did/i.test(raw) ? 'past' : 'pres' }; return tidy([...front, ({ 이것: '이게', 그것: '그게', 저것: '저게' }[np.ko] || josa(np.ko, J.subj)), copula('무슨 뜻', o2)], '?', o2); } }
    const hw = /^how(?: is|'s| are| was) (.+?)\?$/i.exec(raw.trim());
    if (hw && !opt.conn) { const tk = tokens(hw[1]).filter(x => !/[.,!?]/.test(x)), np = readNP(tk, 0, ctx); if (np && np.end >= tk.length && !np.pron) { const o2 = { ...o, mood: 'q', tense: /was/i.test(raw) ? 'past' : 'pres' }; return tidy([...front, josa(np.ko, J.topic), finish('어떻다', { ...o2, adj: true })], '?', o2); } } }
  if (t[0] === 'what' && ['kind', 'sort', 'type'].includes(t[1]) && t[2] === 'of') t.splice(1, 2);
  if (t[0] === 'what' && ['kind_of', 'sort_of'].includes(t[1])) t.splice(1, 1);
  if (WH[t[i]] && ['what', 'which'].includes(t[i]) && nounKo(t[i + 1] || '') && !BE.has(t[i + 1]) && !MODAL[t[i + 1]] && !['do', 'does', 'did'].includes(t[i + 1]) && ['do', 'does', 'did', 'can', 'will', 'would', 'should'].includes(t[i + 2])) { wh = 'howadv'; o.mood = 'q'; whObj = { ko: `${t[i] === 'what' ? '무슨' : '어느'} ${nounKo(t[i + 1])}` }; i += 2; }
  if (WH[t[i]]) { wh = t[i]; i++; o.mood = 'q'; if (wh === 'how' && ['much', 'many'].includes(t[i])) { wh = 'howmuch'; i++; }
    else if (wh === 'how' && { long: 1, often: 1, far: 1, fast: 1 }[t[i]]) { front.push({ long: '얼마나 오래', often: '얼마나 자주', far: '얼마나 멀리', fast: '얼마나 빨리' }[t[i]]); wh = 'howadv'; i++; }
    if (wh === 'howmuch') { const np = readNP(t, i, ctx); if (np && !np.pron && ['are', 'is', 'were', 'was'].includes(t[np.end]) && t[np.end + 1] === 'there') { const unit = /사람|남자|여자|아이|친구|학생/.test(np.ko) ? '명' : '개'; there = true; obj = { ko: `${np.ko.replace(/들$/, '')}이 몇 ${unit}`.replace(/([^가-힣])이 /, '$1이 '), thereRaw: true }; if (['was', 'were'].includes(t[np.end])) o.tense = 'past'; i = np.end + 2; wh = 'howadv'; }
      else if (np && !np.pron && ['do', 'does', 'did', 'can', 'will', 'are', 'is', 'have', 'has'].includes(t[np.end])) {
      const unit = /사람|남자|여자|아이|친구|학생|소년|소녀|형제|자매/.test(np.ko) ? '명' : /개$|고양이|새|동물/.test(np.ko) ? '마리' : /책/.test(np.ko) ? '권' : '개'; whObj = ['times', 'days', 'hours', 'years'].includes(t[i]) ? (back.push({ times: '몇 번', days: '며칠', hours: '몇 시간', years: '몇 년' }[t[i]]), null) : { ko: `${np.ko.replace(/들$/, '')} 몇 ${unit}`, raw: false }; i = np.end; wh = 'howadv'; }
      else if (np && !np.pron && t[np.end] && (verbInfo(t[np.end]) && !nounKo(t[np.end]) || BE.has(t[np.end]) && t[np.end + 1] && verbInfo(t[np.end + 1]))) { const unit = /사람|아이|친구|학생|남자|여자/.test(np.ko) ? '명' : '개'; subj = { ko: `${np.ko.replace(/들$/, '')} 몇 ${unit}`, howSubj: true }; i = np.end; wh = 'howadv'; } }
  }
  // let us + 동사
  if (t[i] === 'let' && t[i + 1] === 'us') { o.mood = 'let'; i += 2; }
  // 의문 도치: do/does/did/조동사/be + 주어
  let inverted = false;
  let negModalQ = false; if (!opt.inf && MODAL[t[i]] && t[i + 1] === 'not' && (PRON[t[i + 2]] || t[i + 2] === 'there') && endP === '?') { t.splice(i + 1, 1); negModalQ = true; }
  if (opt.inf) { /* to부정사 절: 주어 없이 동사부터 */ }
  else if (o.mood === 'let') { /* let's do …: do 는 본동사 */ }
  else if (['do', 'does', 'did'].includes(t[i]) && t[i + 1] === 'not' && PRON[t[i + 2]] && endP === '?') { if (t[i] === 'did') o.tense = 'past'; o.neg = true; i += 2; inverted = true; o.mood = 'q'; }
  else if (t[i] === 'do' && t[i + 1] === 'not' && t[i + 2] === 'you' && endP !== '?') { t.splice(i + 2, 1); }
  else if (['do', 'does', 'did'].includes(t[i]) && t[i + 1] && !(t[i] === 'do' && endP !== '?' && ['it', 'that', 'this', 'them', 'me', 'us', 'him', 'her', 'something', 'anything', 'everything'].includes(t[i + 1])) && (PRON[t[i + 1]] || readNP(t, i + 1, ctx))) { if (t[i] === 'did') o.tense = 'past'; i++; inverted = true; o.mood = 'q'; o.doInv = true; }
  else if ((BE.has(t[i]) || ['has', 'have'].includes(t[i])) && endP === '?' && !PRON[t[i + 1]] && t[i + 1] !== 'there' && !WH[t[i + 1]] && (() => { const np = readNP(t, i + 1, ctx); return np && np.end < t.length && np.end > i + 1 && (adjBase(t[np.end]) || readNP(t, np.end, ctx) || PREP[t[np.end]] || ADV[t[np.end]] && /^(at_home|here|there|outside|inside|upstairs|downstairs|home|abroad|next_door|nearby)$/.test(t[np.end]) || /ing$/.test(t[np.end]) || PARTICIPLE[t[np.end]] || /ed$/.test(t[np.end])); })()) { aux.push(t[i]); i++; inverted = true; o.mood = 'q'; }
  else if (MODAL[t[i]] && endP === '?' && !PRON[t[i + 1]] && t[i + 1] !== 'there' && (() => { const np = readNP(t, i + 1, ctx); return np && t[np.end] && (verbInfo(t[np.end]) || BE.has(t[np.end])); })()) { aux.push(t[i]); i++; inverted = true; o.mood = 'q'; }
  else if ((MODAL[t[i]] || BE.has(t[i]) || ['have', 'has', 'had'].includes(t[i]) && (PARTICIPLE[t[i + 2]] || /ed$/.test(t[i + 2] || '') && verbInfo(t[i + 2]) || ['never', 'ever', 'already', 'just'].includes(t[i + 2])) ) && t[i + 1] && (PRON[t[i + 1]] || (t[i + 1] === 'there')) && endP === '?') { aux.push(t[i]); i++; inverted = true; o.mood = 'q'; }
  if (negModalQ) o.neg = true;
  // 명령: 주어 없이 동사로 시작, 또는 don't + 동사
  if (opt.inf) { o.mood = 'imp'; if (t[i] === 'never') { o.neg = true; i++; } }
  else if (front.includes('제발') && endP !== '?' && !wh && !inverted && t[i] !== 'do' && !PRON[t[i]] && verbInfo(t[i] || '')) { o.mood = 'imp'; pleaseImp = true; front.splice(front.indexOf('제발'), 1); }
  else if (t.at(-1) === 'please' && i === 0 && endP !== '?' && !PRON[t[0]] && verbInfo(t[0]) && t[0] !== 'do') { o.mood = 'imp'; pleaseImp = true; t.pop(); }
  else if (o.mood !== 'let' && !wh && !inverted && !opt.noImp) {
    if (t[i] === 'do' && t[i + 1] === 'not' && (t[i + 2] === 'be' || i + 3 >= t.length || !readNP(t, i + 2, ctx)?.pron)) { o.mood = 'imp'; o.neg = true; i += 2; }
    else if (PHRASAL[t[i] + ' ' + t[i + 1]] && !PRON[t[i]] && !POSS[t[i]]) { o.mood = 'imp'; }
    else if (t[i] === 'do' && t[i + 1] === 'not' && verbInfo(t[i + 2] || '')) { o.mood = 'imp'; o.neg = true; i += 2; }
    else if (t[i] === 'never' && verbInfo(t[i + 1] || '') && !PRON[t[i + 1]]) { o.mood = 'imp'; o.neg = true; i += 1; }
    else if (VERB[t[i]] && i === 0 && t.length === 1 && endP !== '?') { o.mood = 'imp'; }
    else if (SENT_TECH && TECH_VERB[t[i]] && !PRON[t[i]] && i === front.length && !BE.has(t[i + 1]) && !MODAL[t[i + 1]] && endP !== '?') { o.mood = 'imp'; }
    else if (VERB[t[i]] && !PRON[t[i]] && !nounKo(t[i]) || (VERB[t[i]] && i === 0 && t.length > 1 && !BE.has(t[1]) && !['can', 'will', 'do'].includes(t[1]))) { o.mood = 'imp'; }
    else if (t[i] === 'be' && adjBase(t[i + 1] || '')) { o.mood = 'imp'; i++; comp = { adj: adjBase(t[i]) }; i++; }
    else if (i === 0 && i === front.length && /^[.!]$/.test(endP) && t.length >= 2 && !PRON[t[0]] && !(CAPS.has(t[0]) && NAME[t[0]]) && (WIKI.d[t[0]]?.v || VERB[t[0]]) && (['the', 'a', 'an', 'your', 'my', 'his', 'her', 'our', 'their', 'this', 'these', 'those', 'some', 'all', 'it', 'them', 'him', 'me', 'us'].includes(t[1]) || /^(asposs-|asap$)/.test(t[1])) && !t.slice(2).some(x => BE.has(x) || MODAL[x]) && !/s$/.test(t[0])) { o.mood = 'imp'; }
  }
  // there is/are

  if (t[i] === 'there' && BE.has(t[i + 1])) { there = true; if (['was', 'were'].includes(t[i + 1])) o.tense = 'past'; i += 2; if (t[i] === 'not' || t[i] === 'no') { o.neg = true; i++; } const np = readNP(t, i, ctx); if (np) { obj = np; i = np.end; const r = i < t.length ? relAt(i) : null; if (r) { obj = { ...np, ko: `${r} ${np.ko}` }; i = t.length; } } }
  else if (aux[0] && BE.has(aux[0]) && t[i] === 'there') { there = true; if (['was', 'were'].includes(aux[0])) o.tense = 'past'; i++; const np = readNP(t, i, ctx); if (np) { obj = np; i = np.end; const r = i < t.length ? relAt(i) : null; if (r) { obj = { ...np, ko: `${r} ${np.ko}` }; i = t.length; } } }
  if (inverted && BE.has(aux[0]) && ['this', 'that', 'it'].includes(t[i]) && t.length - i === 2 && (adjBase(t[i + 1]) || nounKo(t[i + 1]))) { subj = { ko: PRON[t[i]].ko, pron: t[i], drop: t[i] === 'it' }; comp = adjBase(t[i + 1]) ? { adj: adjBase(t[i + 1]) } : { noun: nounKo(t[i + 1]) }; i = t.length; }
  // 주어
  if (o.mood !== 'imp' && o.mood !== 'let' && !there && !subj) {
    if (wh && (BE.has(t[i]) || verbInfo(t[i] || '') && !PRON[t[i]] && !['do', 'does', 'did'].includes(t[i]))) { subj = { wh: true }; }
    else if (opt.noImp && verbLike(t[i], t[i + 1])) { /* and 뒤 공유 주어: 주어 없이 동사부터 */ }
    else if (/ing$/.test(t[i] || '') && coreBase(t[i]) && !NOUN[t[i]] && t.slice(i + 1).some(x => BE.has(x) || MODAL[x] || ['does', 'did'].includes(x))) {
      const k = t.findIndex((x, n) => n > i && (BE.has(x) || MODAL[x] || ['does', 'did'].includes(x)));      // Playing tennis is fun → 테니스를 하는 것은
      subj = { ko: sentence(t.slice(i, k).join(' ').replace(/ _s\b/g, "'s").replace(/_/g, ' '), style, { conn: 'adn', inf: true }) + ' 것' }; i = k;
    }
    else { let np = readNP(t, i, ctx); if (np && inverted && !np.pron && np.end >= t.length && t.length - i >= 2 && verbInfo(t.at(-1))) np = readNP(t.slice(0, -1), i, ctx) || np; if (np) { subj = np; i = np.end; if (np.neg) o.neg = true; } }
  }
  if (subj && !subj.wh && !subj.pron && ['who', 'that', 'which'].includes(t[i]) && t[i + 1]) {
    const gap = verbLike(t[i + 1], t[i + 2]) || BE.has(t[i + 1]) || !!MODAL[t[i + 1]] || !!coreBase(t[i + 1]) || !!IRREG_PAST[t[i + 1]];
    let k = i + 1;
    const isMain = x => BE.has(t[x]) || MODAL[t[x]] || ['do', 'does', 'did', 'has', 'have', 'had'].includes(t[x]) || (verbLike(t[x], t[x + 1]) || coreBase(t[x] || '')) && !NOUN[t[x]];
    if (gap) { k++; if (BE.has(t[k - 1]) && (adjBase(t[k] || '') || readNP(t, k, ctx))) { const n2 = readNP(t, k, ctx); k = adjBase(t[k]) && !n2 ? k + 1 : n2 ? n2.end : k + 1; } else { const n2 = t[k] && !isMain(k) ? readNP(t, k, ctx) : null; if (n2) { k = n2.end; const n3 = t[k] && !isMain(k) ? readNP(t, k, ctx) : null; if (n3) k = n3.end; } } while (t[k] && (PREP[t[k]] || ADV[t[k]]) && !isMain(k)) { const n3 = PREP[t[k]] ? readNP(t, k + 1, ctx) : null; k = n3 ? n3.end : k + 1; } }
    else { const n2 = readNP(t, k, ctx); if (n2) { k = n2.end; while (t[k] && (MODAL[t[k]] || t[k] === 'not')) k++; if (t[k]) k++; if (t[k] && !isMain(k) && !PREP[t[k]] && !ADV[t[k]]) { const n4 = readNP(t, k, ctx); if (n4 && n4.end < t.length && isMain(n4.end)) k = n4.end; } while (t[k] && (PREP[t[k]] || ADV[t[k]]) && !isMain(k)) { const n3 = PREP[t[k]] ? readNP(t, k + 1, ctx) : null; k = n3 ? n3.end : k + 1; } } }
    if (k > i + 1 && k < t.length && isMain(k)) { const rel = sentence(t.slice(i + 1, k).join(' ').replace(/_/g, ' '), style, gap ? { conn: 'adn', inf: true, noSplit: true, rel: true } : { conn: 'adn', keepSubj: true, noSplit: true }); subj = { ...subj, ko: `${rel} ${subj.ko}` }; i = k; }
  }
  if (subj?.pron) ctx.sp = subj.pron; else if (subj && !subj.wh && !/들$|와 |과 /.test(subj.ko)) ctx.sp = '3';
  if (o.mood === 'imp' && !opt.inf) ctx.sp = 'you';
  // 주어 뒤 전치사구: the man in the room is… / nobody in his class could…
  if (subj && !subj.wh && (!subj.pron || subj.neg || ['everything', 'something', 'anything', 'nothing', 'everyone', 'someone'].includes(subj.pron)) && ['in', 'at', 'on', 'of', 'from', 'with', 'about', 'to', 'near', 'under', 'behind', 'for', 'inside', 'outside', 'between', 'beside'].includes(t[i])) {
    const np = readNP(t, i + 1, ctx), nx = np && t[np.end];
    if (np && nx && (BE.has(nx) || MODAL[nx] || ['do', 'does', 'did', 'has', 'have', 'had'].includes(nx) || verbLike(nx, t[np.end + 1]) || coreBase(nx))) {
      const link = subj.neg ? (t[i] === 'of' ? ' 중 ' : '에서 ') : { in: '에 있는 ', at: '에 있는 ', on: ' 위에 있는 ', of: '의 ', from: '에서 온 ', with: josa(np.ko, J.obj).slice(np.ko.length) + ' 가진 ', about: '에 대한 ', to: '의 ', near: ' 근처에 있는 ', under: ' 아래에 있는 ', behind: ' 뒤에 있는 ', for: '을 위한 ', inside: ' 안에 있는 ', outside: ' 밖에 있는 ', between: ' 사이에 있는 ', beside: ' 옆에 있는 ' }[t[i]];
      subj = { ...subj, ko: np.ko + link + subj.ko }; i = np.end;
    }
  }
  // 조동사·be·부정
  while (t[i] && !(t[i] === 'do' && (o.mood === 'let' || o.mood === 'imp' || o.doInv) && t[i + 1] !== 'not') && (MODAL[t[i]] || BE.has(t[i]) || t[i] === 'not' || ['do', 'does', 'did', 'have', 'has', 'had'].includes(t[i]) && (t[i + 1] === 'not' || PARTICIPLE[t[i + 1]] || ['have', 'has', 'had'].includes(t[i]) && (/ed$/.test(t[i + 1] || '') && !!verbInfo(t[i + 1]) || ['never', 'ever', 'already', 'just', 'always', 'not'].includes(t[i + 1]) && (PARTICIPLE[t[i + 2]] || /ed$/.test(t[i + 2] || ''))) || t[i + 1] === 'to' || verbInfo(t[i + 1] || '') && ['do', 'does', 'did'].includes(t[i]) || ['have', 'has'].includes(t[i]) && t[i + 1] === 'to' ) || ADV[t[i]] && (t[i + 1] === 'not' || BE.has(t[i + 1]) || verbInfo(t[i + 1] || '')) && !['home', 'here', 'there', 'today', 'tomorrow', 'yesterday', 'now', 'well', 'hard', 'fast'].includes(t[i]))) {
    if (t[i] === 'not') o.neg = true;
    else if (t[i] === 'never') { o.neg = true; back.push('절대'); }
    else if (['hardly', 'barely', 'rarely', 'seldom'].includes(t[i])) { o.neg = true; back.push('거의'); }
    else if (ADV[t[i]]) back.push(ADV[t[i]]);
    else if (['have', 'has', 'had'].includes(t[i]) && t[i + 1] === 'to') { aux.push('must'); if (t[i] === 'had') o.tense = 'past'; i++; }
    else aux.push(t[i]);
    i++;
  }
  if (aux.includes('did')) o.tense = 'past';
  if (aux.some(a => ['was', 'were'].includes(a))) o.tense = 'past';
  if (aux.some(a => MODAL[a] === 'will')) o.tense = 'fut';
  if (aux.some(a => ['have', 'has', 'had'].includes(a))) o.tense = 'past';
  let beAux = aux.find(a => BE.has(a));
  // going to + 동사 → 미래
  if (beAux && t[i] === 'going' && t[i + 1] === 'to' && verbInfo(t[i + 2] || '')) { if (['was', 'were'].includes(beAux)) { o.intend = true; o.tense = 'past'; } else o.tense = 'fut'; i += 2; beAux = null; }
  // be + -ing → 진행
  let prog = false;
  if (beAux && /ing$/.test(t[i] || '') && verbInfo(t[i]) && !ADJ[t[i]]) prog = true;
  // 술어
  let passive = false;
  const isPP = w => !!w && !!verbInfo(w) && (/ed$|en$/.test(w) || !!PARTICIPLE[w]) && !adjBase(w);
  if (beAux && !prog && isPP(t[i])) passive = true;
  if (beAux && !prog && !isPP(t[i])) {
    const a = adjBase(t[i] || '');
    if (t[i] === 'as' && adjBase(t[i + 1] || '') && t[i + 2] === 'as') { const a2 = adjBase(t[i + 1]); const np = readNP(t, i + 3, ctx); if (np && !clauseStart(t.slice(i + 3))) { back.push(np.ko + '만큼'); comp = { adj: a2 }; i = np.end; } else { comp = { adj: a2 }; i += 2; if (clauseStart(t.slice(i + 1))) { back.push(sentence(joinFrom(i + 1), style, { conn: 'adn', keepSubj: true }) + ' 것만큼'); i = t.length; } } }
    else if (t[i] === 'never' && adjBase(t[i + 1] || '')) { o.neg = true; back.push('절대'); i++; }
    else if (t[i] && ADV[t[i]] && (adjBase(t[i + 1] || '') || ADV[t[i + 1]] && adjBase(t[i + 2] || '') || ['most', 'more', 'less'].includes(t[i + 1]) && adjBase(t[i + 2] || ''))) { while (ADV[t[i]] && !adjBase(t[i]) && !['most', 'more', 'less'].includes(t[i])) { back.push(ADV[t[i]]); i++; } }
    if (t[i] === 'the' && (t[i + 1] === 'most' && adjBase(t[i + 2] || '') && (!t[i + 3] || PREP[t[i + 3]]) || /est$/.test(t[i + 1] || '') && adjBase(t[i + 1]) && (!t[i + 2] || PREP[t[i + 2]]))) i++;
    if (['most', 'more', 'less'].includes(t[i]) && adjBase(t[i + 1] || '') && (!t[i + 2] || PREP[t[i + 2]] || t[i + 2] === 'than')) { back.push({ most: '가장', more: '더', less: '덜' }[t[i]]); i++; }
    if (t[i] === 'full' && t[i + 1] === 'of' && readNP(t, i + 2, ctx)) { const np = readNP(t, i + 2, ctx); back.push(josa(np.ko, J.subj)); comp = { adj: '가득하다' }; i = np.end; }
    else { const OFA = { afraid: ['무섭다', 'subj'], scared: ['무섭다', 'subj'], frightened: ['무섭다', 'subj'], terrified: ['무섭다', 'subj'], proud: ['자랑스럽다', 'subj'], ashamed: ['부끄럽다', 'subj'], aware: ['알고 있다', 'obj'] }[t[i]]; if (OFA && t[i + 1] === 'of' && !/ing$/.test(t[i + 2] || '')) { const np = readNP(t, i + 2, ctx); if (np && np.end >= t.length) { back.push(josa(np.ko, J[OFA[1]])); comp = { adj: OFA[0] }; i = np.end; } } }
    if (['pretty', 'quite', 'fairly', 'rather', 'really', 'very', 'so', 'too', 'extremely', 'slightly', 'somewhat', 'completely', 'totally', 'terribly', 'incredibly', 'awfully', 'seriously', 'badly', 'deeply', 'highly', 'unusually'].includes(t[i]) && adjBase(t[i + 1] || '') && !nounKo(t[i + 2] || '')) { back.push({ pretty: '꽤', quite: '꽤', fairly: '꽤', rather: '좀', really: '정말', very: '아주', so: '너무', too: '너무', extremely: '매우' }[t[i]]); i++; }
    if (comp?.adj || comp?.noun) { /* 이미 읽음 */ }
    else if (['good', 'bad', 'poor', 'great'].includes(t[i]) && t[i + 1] === 'at' && t[i + 2]) { const g = t[i] === 'good' || t[i] === 'great'; let tgt; if (/ing$/.test(t[i + 2]) && coreBase(t[i + 2])) { tgt = { ko: stemOf(VERB[coreBase(t[i + 2])].b) + '기를' }; i += 3; const n2 = readNP(t, i, ctx); if (n2) { tgt = { ko: josa(n2.ko, J.obj) + ' ' + tgt.ko.replace(/를$/, '') + '를' }; i = n2.end; } } else { const n2 = readNP(t, i + 2, ctx); tgt = n2 ? { ko: josa(n2.ko, J.obj) } : null; i = n2 ? n2.end : i + 2; } if (tgt) { obj = { ko: tgt.ko, raw: true }; vinfo = { en: 'good_at', b: g ? (o.neg ? '잘 못하다' : '잘하다') : '못하다' }; o.neg = false; beAux = null; } }
    else if (t[i] === 'from' && readNP(t, i + 1, ctx) && (['i', 'you', 'he', 'she', 'we', 'they'].includes(subj?.pron) || subj && !subj.pron && /사람|남자|여자|친구|학생|선생님|톰|메리|존|가족/.test(subj.ko)) && readNP(t, i + 1, ctx).end >= t.length) { const np = readNP(t, i + 1, ctx); comp = { noun: np.ko + ' 출신' }; i = np.end; }
    else if (/^\d+$/.test(t[i] || '') && i === t.length - 1 && !(['i', 'you', 'he', 'she', 'we', 'they'].includes(subj?.pron) || subj && /사람|남자|여자|아이|친구|학생|톰|메리|존|뮤리엘|[A-Z]/.test(subj.ko))) { comp = { noun: t[i] }; i++; }
    else if (/^\d+$/.test(t[i] || '') && i === t.length - 1 || /^\d+$/.test(t[i] || '') && TIME.has(t[i + 1]) && i + 2 === t.length) { comp = { noun: t[i] + '살' }; i++; }
    else if (t[i] === 'all' && t[i + 1] && clauseStart(t.slice(i + 1))) { comp = { noun: sentence(joinFrom(i + 1), style, { conn: 'adn', keepSubj: true, noSplit: true }) + ' 전부' }; i = t.length; }
    else if (t[i] === 'why' && t[i + 1] && clauseStart(t.slice(i + 1))) { comp = { noun: sentence(joinFrom(i + 1), style, { conn: 'adn', keepSubj: true, noSplit: true }) + ' 이유' }; i = t.length; }
    else if (t[i] === 'what' && t[i + 1] && (VERB[lemma(t[i + 1])] || coreBase(t[i + 1]) || IRREG_PAST[t[i + 1]]) && !PRON[t[i + 1]]) { comp = { noun: sentence(joinFrom(i + 1), style, { conn: 'adn', inf: true, noSplit: true }) + ' 거' }; i = t.length; }
    else if (t[i] === 'what' && t[i + 1] && clauseStart(t.slice(i + 1))) { comp = { noun: sentence(joinFrom(i + 1), style, { conn: 'adn', keepSubj: true, noSplit: true }) + ' 거' }; i = t.length; }
    else if (wh === 'howadv' && front.includes('얼마나 멀리') && (!t[i] || PREP[t[i]] || t[i] === 'from')) { front.splice(front.indexOf('얼마나 멀리'), 1, '얼마나'); comp = { adj: '멀다' }; if (subj?.pron === 'it') subj = { ...subj, drop: true }; }
    else if (infOK(i) && subj && !subj.wh) { comp = { noun: infClause(i + 1, 'adn') + ' 것' }; i = t.length; }
    else if (adjBase(t[i] || '') && !(t[i + 1] && nounKo(t[i + 1]) && !PREP[t[i + 1]] && !ADV[t[i + 1]])) { comp = { adj: adjBase(t[i]) }; i++; }
    else if (PREP[t[i]]) { comp = { loc: true }; }
    else if (t[i] && (ADV[t[i]] && ['here', 'there', 'home'].includes(t[i]))) { comp = { loc: true }; }
    else if (t[i] === 'against' && readNP(t, i + 1, ctx)) { const np = readNP(t, i + 1, ctx); vinfo = { en: 'oppose', b: '반대하다', op: ['에', '에'] }; obj = np; i = np.end; beAux = null; }
    else if (t[i] && i === t.length - 1 && !readNP(t, i, ctx) && !verbInfo(t[i]) && !ADV[t[i]] && /^[a-z-]{4,}$/.test(t[i])) { comp = { noun: t[i] }; i++; }
    else { const np = readNP(t, i, ctx); if (np) { comp = { noun: np.ko }; i = np.end; const r = relOK(np) && i < t.length ? relAt(i) : null; if (r) { comp = { noun: `${r} ${np.ko}` }; i = t.length; } } else if (!there) comp = { loc: true }; }
  } else if (t[i] || o.mood === 'imp') {
    while (t[i] && ADV[t[i]] && !VERB[t[i]] && t[i + 1] && (VERB[t[i + 1]] || coreBase(t[i + 1]) || IRREG_PAST[t[i + 1]] || verbInfo(t[i + 1]) && !nounKo(t[i + 1]))) { back.push(ADV[t[i]]); i++; }
    VERB_CTX = !!opt.inf || !!subj; vinfo = verbInfo(t[i] || ''); VERB_CTX = false;
    if (!vinfo && PHRASAL[t[i] + ' ' + t[i + 1]]) vinfo = { en: t[i], b: '' };
    if (vinfo && !aux.length && !vinfo.past && ['read', 'put', 'cut', 'set', 'hit', 'let', 'hurt', 'quit', 'shut', 'cost', 'spread', 'bet', 'burst', 'cast'].includes(t[i]) && subj && (['he', 'she', 'it', 'this', 'that'].includes(t[i - 1]) || CAPS.has(t[i - 1]) && NAME[t[i - 1]] || NOUN[t[i - 1]] && !/s$/.test(t[i - 1]) || /\b(yesterday|ago|last)\b/.test(t.join(' ')))) vinfo = { ...vinfo, past: true };
    if (vinfo) { if (vinfo.past && !aux.length) o.tense = 'past'; i++; const ph = phrasal(vinfo, t, i); if (ph) { vinfo = ph.v; i = ph.end; } }
    if (vinfo && vinfo.en === 'go' && /ing$/.test(t[i] || '') && coreBase(t[i])) { const v2 = VERB[coreBase(t[i])]; back.push(stemOf(v2.b) + (lastSyll(stemOf(v2.b)).jong && lastSyll(stemOf(v2.b)).jong !== 'ㄹ' ? '으러' : '러')); i++; }
    if (vinfo && ['look', 'seem', 'sound', 'feel', 'become', 'get', 'taste', 'smell', 'stay'].includes(vinfo.en)) {
      let k = i; const adv = []; while (ADV[t[k]] && adjBase(t[k + 1] || '')) { adv.push(ADV[t[k]]); k++; }
      const a = t[k] && !PREP[t[k]] && !NOUN[t[k]] ? adjBase(t[k]) : null;
      if (a && !(vinfo.en === 'get' && readNP(t, k + 1, ctx))) {
        back.push(...adv); i = k + 1;
        const b = ['look', 'seem'].includes(vinfo.en) ? aeo(a) + ' 보이다' : vinfo.en === 'sound' ? stemOf(a) + '게 들리다' : ['become', 'get'].includes(vinfo.en) ? aeo(a) + '지다' : a;
        vinfo = { en: vinfo.en, b, past: vinfo.past, noobj: true };
      }
    }
    const cmpN = t[i] && t[i + 1] && (WIKI.d[`${t[i]} ${lemma(t[i + 1])}`]?.n || WIKI.d[`${t[i]} ${t[i + 1]}`]?.n);
    if (vinfo && !cmpN && (['stop', 'keep', 'enjoy', 'finish', 'like', 'love', 'start', 'begin', 'hate', ...Object.keys(GER_LEAD)].includes(vinfo.en) || vinfo.en === 'look' && vinfo.b === '기대하다') && /ing$/.test(t[i] || '') && verbInfo(t[i]) && !NOUN[t[i]]) {
      const v2 = verbInfo(t[i]); const lead = vinfo.b === '기대하다' ? 'lookfwd' : vinfo.en, lp = vinfo.past; i++; vinfo = { ...v2, lead, past: lp };
      const ph = phrasal(vinfo, t, i); if (ph) { vinfo = { ...ph.v, lead }; i = ph.end; }
    }
    if (vinfo && !cmpN && vinfo.op && !vinfo.lead && /ing$/.test(t[i] || '') && verbInfo(t[i]) && !NOUN[t[i]] && !PRON[t[i]]) {
      const v2 = verbInfo(t[i]); const keep = { b: vinfo.b, op: vinfo.op, past: vinfo.past }; i++; vinfo = { ...v2, lead: 'opGer', keep, past: keep.past };
    }
    // want to / need to / like to / try to + 동사
    if (vinfo && t[i] === 'to' && verbInfo(t[i + 1] || '') && !PRON[t[i + 1]] && !POSS[t[i + 1]] && DET[t[i + 1]] === undefined && !CAPS.has(t[i + 1])) {
      const v2 = verbInfo(t[i + 1]); i += 2;
      const lead = vinfo.en; vinfo = { ...v2, lead };
      const ph = phrasal(vinfo, t, i); if (ph) { vinfo = { ...ph.v, lead }; i = ph.end; }
      if (passive && lead === 'allow') { vinfo.lead = 'allowed'; passive = false; }
    }
  }
  if (comp?.adj === '확실하다' && t[i] && (t[i] === 'that' ? clauseStart(t.slice(i + 1)) : clauseStart(t.slice(i)) || ['if', 'whether'].includes(t[i]) || WH[t[i]] && clauseStart(t.slice(i + 1)))) {
    const k = ['that', 'if', 'whether'].includes(t[i]) ? i + 1 : i;
    const whh = WH[t[k]] ? { what: '뭐', who: '누구', where: '어디', when: '언제', why: '왜', how: '어떻게', which: '어느 것' }[t[k]] : null;
    const rest2 = t.slice(k + 1);
    const cl = whh && rest2.length === 2 && PRON[rest2[0]] && BE.has(rest2[1]) ? `${{ it: '그게', this: '이게', that: '저게', he: '그가', she: '그녀가', they: '그들이' }[rest2[0]] || PRON[rest2[0]].ko} ${whh}${['was', 'were'].includes(rest2[1]) ? (lastSyll(whh).jong ? '이었는지' : '였는지') : '인지'}` : (whh ? whh + ' ' : '') + sentence(joinFrom(whh ? k + 1 : k), style, o.neg || whh ? { conn: 'neunji', keepSubj: true, noSplit: true } : { conn: 'dago', keepSubj: true, noSplit: true });
    comp = null; obj = { ko: cl, raw: true }; vinfo = { en: 'sure', b: o.neg ? '모르겠다' : '확신하다' }; o.neg = false; i = t.length;
  }
  // 목적어·전치사구·부사
  if (vinfo && ['find', 'realize', 'notice', 'learn', 'discover'].includes(vinfo.en) && t[i] === 'that' && clauseStart(t.slice(i + 1))) { obj = { ko: sentence(joinFrom(i + 1), style, { conn: 'dago', keepSubj: true, noSplit: true }).replace(/고$/, '는 것을'), raw: true }; vinfo = { ...vinfo, b: vinfo.en === 'realize' ? '깨닫다' : '알게 되다' }; i = t.length; }
  if (vinfo && ['think', 'say', 'know', 'believe', 'hope', 'wish', 'guess', 'hear', 'feel', 'tell', 'remember', 'forget', 'understand', 'explain', 'admit', 'promise'].includes(vinfo.en) && !vinfo.lead) {
    let k = i, to = null;
    if (vinfo.en === 'tell' && t[k] === 'her' && (t[k + 1] === 'that' && clauseStart(t.slice(k + 2)) || clauseStart(t.slice(k + 1)) && PRON[t[k + 1]] && !OBJ_PRON.has(t[k + 1]))) { to = { ko: style === 2 ? '그분' : '그녀', end: k + 1 }; k = k + 1; }
    else if (vinfo.en === 'tell' && PRON[t[k]] && !infOK(k + 1)) { to = readNP(t, k, ctx); k = to.end; }
    else if (vinfo.en === 'tell' && CAPS.has(t[k]) && NAME[t[k]] && t[k + 1] === 'that') { to = readNP(t, k, ctx); k = to.end; }
    if (['remember', 'forget', 'understand', 'explain', 'admit', 'promise'].includes(vinfo.en) && t[k] !== 'that') k = -1;
    if (t[k] === 'that' && clauseStart(t.slice(k + 1))) k++;
    if (k >= 0 && (k > i || !to) && t[k] && clauseStart(t.slice(k)) && !(t[k] === 'that' && k === i) && (PRON[t[k]] && !OBJ_PRON.has(t[k]) && !['this', 'that', 'it', 'something', 'everything', 'nothing', 'anything'].includes(t[k]) || k > i || CAPS.has(t[k]) || ['the', 'my', 'your', 'his', 'her', 'there', 'it', 'this'].includes(t[k]) && k === i && t.length - k >= 3)) {
      if (['hope', 'wish'].includes(vinfo.en)) { obj = { ko: sentence(joinFrom(k), style, { conn: 'myeon', keepSubj: true }), raw: true }; vinfo = { ...vinfo, b: '좋겠다', wish: true }; }
      else if (['know', 'remember', 'forget', 'understand'].includes(vinfo.en)) obj = { ko: sentence(joinFrom(k), style, { conn: 'dago', keepSubj: true, dropSubj: !!subj?.pron && t[k] === subj.pron }).replace(/고$/, '는 것을'), raw: true };
      else if (['think', 'guess', 'believe'].includes(vinfo.en) && subj?.pron === 'i' && !vinfo.past && o.neg && aux.some(a => ['do', 'does'].includes(a))) { obj = { ko: sentence(joinFrom(k), style, { conn: 'adn', keepSubj: true, dropSubj: t[k] === 'i' }) + ' 것', raw: true }; vinfo = { en: 'think', b: '같지 않다', adj: true }; subj = { ...subj, drop: true }; o.neg = false; }
      else if (['think', 'guess', 'believe'].includes(vinfo.en) && subj?.pron === 'i' && !vinfo.past && !o.neg && !aux.length) { obj = { ko: sentence(joinFrom(k), style, { conn: 'adn', keepSubj: true, dropSubj: t[k] === 'i' }) + ' 것', raw: true }; vinfo = { en: 'think', b: '같다' }; subj = { ...subj, drop: true }; }
      else obj = { ko: (to ? to.ko + '에게 ' : '') + sentence(joinFrom(k), style, { conn: 'dago', keepSubj: true, dropSubj: !!subj?.pron && t[k] === subj.pron }), raw: true };
      i = t.length;
    }
  }
  if (vinfo && ['wonder', 'know', 'ask', 'tell', 'see', 'check'].includes(vinfo.en) && ['if', 'whether'].includes(t[i]) && clauseStart(t.slice(i + 1))) {
    obj = { ko: sentence(joinFrom(i + 1), style, { conn: 'neunji', keepSubj: true, noSplit: true }), raw: true }; i = t.length;
  }
  if (vinfo && ['tell', 'show', 'ask', 'teach'].includes(vinfo.en) && PRON[t[i]] && (OBJ_PRON.has(t[i]) || ['you', 'her'].includes(t[i])) && WH[t[i + 1]] && t[i + 2]) { back.push((style === 2 && PRON[t[i]].pol || PRON[t[i]].ko) + '에게'); i++; }
  if (vinfo && ['tell', 'show', 'ask'].includes(vinfo.en) && !PRON[t[i]] && t[i]) { const np = readNP(t, i, ctx); if (np && WH[t[np.end]] && t[np.end + 1]) { back.push(np.ko + '에게'); i = np.end; } }
  if (vinfo && WH[t[i]] && !obj && ['know', 'tell', 'see', 'wonder', 'ask', 'understand', 'remember', 'forget', 'believe', 'guess', 'say', 'explain', 'show'].includes(vinfo.en) && !infOK(i + 1) && t[i + 1]) {
    let k = i, to = null;
    const whk = t[k], rest = joinFrom(k);
    if (/^what is going on/.test(rest)) { obj = { ko: '무슨 일인지', raw: true }; i = t.length; }
    else {
      const gap = verbLike(t[k + 1], t[k + 2]) || BE.has(t[k + 1]) || !!MODAL[t[k + 1]] || !!coreBase(t[k + 1]) || !!IRREG_PAST[t[k + 1]];
      if (gap || clauseStart(t.slice(k + 1))) {
        const cl = sentence(joinFrom(k + 1), style, gap ? { conn: 'neunji', inf: true, noSplit: true } : { conn: 'neunji', keepSubj: true, noSplit: true });
        const head = gap ? { who: '누가', what: '뭐가', which: '어느 것이' }[whk] || WH[whk] : { what: '뭘', who: '누구를', where: BE.has(t.at(-1)) || ['live', 'lives', 'lived', 'stay', 'stays'].includes(t.at(-1)) ? '어디에' : '어디서', when: '언제', why: '왜', how: '어떻게', which: '어느 것을' }[whk];
        obj = { ko: `${head} ${cl}`, raw: true }; i = t.length;
      }
    }
  }
  if (vinfo && t[i] === 'what' && !obj && !wh && t[i + 1] && !['know', 'tell', 'see', 'wonder', 'ask', 'understand', 'remember', 'forget', 'believe', 'guess', 'explain', 'show'].includes(vinfo.en)) {
    const gap = verbLike(t[i + 1], t[i + 2]) || BE.has(t[i + 1]) || !!MODAL[t[i + 1]] || !!coreBase(t[i + 1]) || !!IRREG_PAST[t[i + 1]] || ['had', 'has', 'needs'].includes(t[i + 1]);
    if (gap || clauseStart(t.slice(i + 1))) { obj = { ko: sentence(joinFrom(i + 1), style, gap ? { conn: 'adn', inf: true, noSplit: true } : { conn: 'adn', keepSubj: true, noSplit: true }) + ' 것' }; i = t.length; }
  }
  if (vinfo && WH[t[i]] && infOK(i + 1)) {            // know what to do → 뭘 해야 할지 알다
    obj = { ko: `${{ what: '뭘', how: '어떻게', where: '어디로', when: '언제', who: '누구를', which: '어느 것을' }[t[i]] || ''} ${infClause(i + 2, 'halji')}`.trim(), raw: true }; i = t.length;
  }
  let turnAge = null;
  if (vinfo && vinfo.en === 'turn' && (NUMW[t[i]] !== undefined || /^\d+$/.test(t[i] || '')) && (i === t.length - 1 || ADV[t[i + 1]] || TIME.has(t[i + 1]) || t[i + 1] === 'last')) { turnAge = /^\d+$/.test(t[i]) ? t[i] : String(NUMW[t[i]]); i++; }
  if (vinfo && ['click', 'press', 'tap', 'select', 'choose', 'hit'].includes(vinfo.en) && t[i] === 'the' && CAPS.has(t[i + 1]) && /^(button|key|tab|menu|link|option|icon)$/.test(t[i + 2] || '') && SENT_TECH) i++;
  if (vinfo && ['click', 'press', 'tap', 'select', 'choose', 'hit'].includes(vinfo.en) && (CAPS.has(t[i]) || t[i] === 'ok' && /\bOK\b/.test(CUR_RAW || '')) && SENT_TECH && !PRON[t[i]] && !['the', 'a', 'an'].includes(t[i])) { const w0 = t[i]; const lbl = BTN_KO[w0] || TECH_NOUN[w0] || (TECHN[w0]?.n && !/기$/.test(TECHN[w0].n) ? TECHN[w0].n : null) || (TECH_VERB[w0] ? TECH_VERB[w0].replace(/하다$/, '') : null) || w0[0].toUpperCase() + w0.slice(1); obj = { ko: `[${lbl}]` }; i++; if (/^(button|key|tab|menu|link|option|icon)$/.test(t[i] || '')) { obj.ko += ' ' + ({ button: '버튼', key: '키', tab: '탭', menu: '메뉴', link: '링크', option: '옵션', icon: '아이콘' }[t[i]]); i++; } }
  if (vinfo && !vinfo.noobj && t[i] && !PREP[t[i]] && !ADV[t[i]] && !readNP(t, i, ctx) && /^[a-z]{3,}$/.test(t[i]) && !FUNC.has(t[i]) && !WH[t[i]] && !BE.has(t[i]) && !MODAL[t[i]] && !verbInfo(t[i]) && !adjBase(t[i]) && !/ly$/.test(t[i]) && (i === t.length - 1 || PREP[t[i + 1]])) { obj = { ko: t[i] }; i++; }
  if (vinfo && !vinfo.noobj && t[i] && !PREP[t[i]] && !ADV[t[i]]) {
    const np = readNP(t, i, ctx);
    if (np && np.unit && /전에$/.test(np.ko)) { back.push(np.ko); i = np.end; }
    else if (np && /^(지난|다음|이번) /.test(np.ko) && /(방학|휴가|여름|겨울|봄|가을|주말|주|달|해|밤|시간|학기)$/.test(np.ko)) { back.push(np.ko + '에'); i = np.end; }
    else if (np) { obj = np; i = np.end; if (np.neg) o.neg = true; }
    if (np && !np.unit && relOK(np) && i < t.length) { const r = relAt(i); if (r) { obj = { ...np, ko: `${r} ${np.ko}` }; i = t.length; } }
    const ni = np && negInf(i);
    if (ni) i++;
    if (np && ['see', 'hear', 'watch', 'feel', 'notice', 'saw', 'heard'].includes(vinfo.en) && t[i] && VERB[t[i]] && !NOUN[t[i]] || np && ['see', 'hear', 'watch', 'feel'].includes(vinfo.en) && /ing$/.test(t[i] || '') && coreBase(t[i])) { const who = { 나: '내가', 너: '네가', 저: '제가' }[np.ko] || josa(np.ko, J.subj); obj = { ko: `${who} ${sentence(joinFrom(i), style, { conn: 'adn', inf: true })} 것` }; i = t.length; }
    if (np && vinfo.en === 'make' && t[i] && adjBase(t[i]) && !nounKo(t[i]) && i === t.length - 1) { obj = { ...np }; back.push(stemOf(adjBase(t[i])) + '게'); vinfo = { ...vinfo, b: '하다' }; i++; }
    if (np && vinfo.en === 'help' && t[i] && VERB[t[i]] && !NOUN[t[i]] && !PREP[t[i]]) { const who = { 나: '내가', 너: '네가', 저: '제가' }[np.ko] || josa(np.ko, J.subj); obj = { ko: `${who} ${sentence(joinFrom(i), style, { conn: 'gi', inf: true }).replace(/기$/, '도록')}`, raw: true }; i = t.length; }
    if (np && ['make', 'let'].includes(vinfo.en) && t[i] && VERB[t[i]] && !NOUN[t[i]]) { if (vinfo.en === 'let' && o.mood === 'imp' && !o.neg) pleaseImp = true; const who = { 나: '내가', 너: '네가', 저: '제가' }[np.ko] || josa(np.ko, J.subj); obj = { ko: `${who} ${sentence(joinFrom(i), style, { conn: 'ge', inf: true })}`, raw: true }; vinfo = { ...vinfo, b: '하다' }; i = t.length; }
    if (np && !np.unit && (!np.pron || /thing$/.test(np.pron)) && infOK(i) && (vinfo.have || (['need', 'find', 'buy', 'get', 'bring'].includes(vinfo.en) && !PRON[t[i - 1]] || ['need', 'want', 'find', 'get'].includes(vinfo.en) && /thing$/.test(np.pron || '')))) { obj = { ...np, pron: null, ko: `${infClause(i + 1, 'adnf')} ${np.pron ? '것' : np.ko}` }; i = t.length; }
    if (np && !np.unit && infOK(i) && ['want', 'need', 'expect', 'like', 'help', 'allow', 'tell', 'ask', 'wait', 'advise', 'warn', 'order', 'remind', 'encourage', 'beg', 'urge', 'teach', 'force'].includes(vinfo.en)) {     // want Tom to go → 톰이 가기를 원하다
      const who = { 나: '내가', 너: '네가', 저: '제가' }[np.ko] || josa(np.ko, J.subj);
      if (['tell', 'ask', 'advise', 'warn', 'order', 'remind', 'encourage', 'beg', 'urge', 'teach', 'force'].includes(vinfo.en)) { obj = { ko: `${np.ko}에게 ${infClause(i + 1, 'rago', ni)}`, raw: true }; if (vinfo.en === 'ask') vinfo = { ...vinfo, b: '부탁하다' }; }
      else obj = { ko: `${who} ${infClause(i + 1, 'gi', ni)}` };
      i = t.length;
    }
    // 목적어를 사이에 둔 구동사: turn the light off
    if (np && t[i] && PHRASAL[vinfo.en + ' ' + t[i]]?.sep && !(t[i + 1] && (['the', 'a', 'an'].includes(t[i + 1]) || DET[t[i + 1]] !== undefined || POSS[t[i + 1]] || /^\d+$/.test(t[i + 1])))) { const p = PHRASAL[vinfo.en + ' ' + t[i]]; vinfo = { ...vinfo, b: p.b, op: p.op }; i++; }
    // 이중 목적어: give me the book
    if (np && (np.pron && !['everything', 'something', 'anything', 'nothing', 'it', 'this', 'that', 'these', 'those', 'all'].includes(np.pron) || CAPS.has(t[i - 1]) && NAME[t[i - 1]] || /사람|남자|여자|친구|아이|선생님|엄마|아빠|어머니|아버지/.test(np.ko)) && ['give', 'show', 'send', 'tell', 'teach', 'buy', 'bring', 'lend', 'pass', 'offer', 'ask', 'get', 'make', 'pay', 'write', 'hand', 'sell', 'cook', 'find', 'leave', 'grant'].includes(vinfo.en) && t[i] && !PREP[t[i]] && !/self$|selves$/.test(t[i])) { const np2 = readNP(t, i, ctx); if (np2?.unit) { back.push(np2.ko); i = np2.end; } else if (np2) { back.push(josa(np.ko, ['에게', '에게'])); obj = np2; i = np2.end; } }
  }
  while (i < t.length) {
    const w = t[i];
    { const hm = /^(\d+)h(\d+)(am|pm)?$/.exec(t[i + 1] || ''); if (['at', 'by', 'until', 'before', 'after'].includes(w) && hm) { back.push((hm[3] === 'pm' ? '오후 ' : hm[3] === 'am' ? '오전 ' : '') + hm[1] + '시' + (hm[2] !== '00' ? ' ' + (+hm[2]) + '분' : '') + { at: '에', by: '까지', until: '까지', before: ' 전에', after: ' 후에' }[w]); i += 2; continue; } }
    if (['at', 'until', 'by', 'before', 'after'].includes(w) && /^\d+$/.test(t[i + 1] || '') && +t[i + 1] <= 24 && (t[i + 2] === 'oclock' || ['am', 'pm'].includes(t[i + 2]) || !t[i + 2] || /^[.,!?]$/.test(t[i + 2]))) {
      const tl = ['oclock', 'am', 'pm'].includes(t[i + 2]); back.push((t[i + 2] === 'pm' ? '오후 ' : t[i + 2] === 'am' ? '오전 ' : '') + t[i + 1] + { at: '시에', until: '시까지', by: '시까지', before: '시 전에', after: '시 후에' }[w]); i += tl ? 3 : 2; continue;
    }
    if (['in', 'since', 'until', 'by', 'from'].includes(w) && /^(1[0-9]|20)\d\d$/.test(t[i + 1] || '')) { back.push(t[i + 1] + '년' + { in: '에', since: '부터', until: '까지', by: '까지', from: '부터' }[w]); i += 2; continue; }
    if (infOK(i)) {
      if (comp?.noun && subj?.pron === 'it') { subj = { ko: infClause(i + 1, 'adn') + ' 것' }; }
      else if (comp?.adj && back.includes('너무')) { back.splice(back.indexOf('너무'), 1); infSubj = infClause(i + 1, 'gi') + '에는 너무'; if (subj?.pron === 'it') subj = { ...subj, drop: true }; }
      else if (comp?.adj && subj?.pron === 'it' && !/^(어렵다|쉽다|힘들다|편하다|불편하다|좋다)$/.test(comp.adj)) { subj = { ko: infClause(i + 1, 'adn') + ' 것' }; }
      else if (comp?.adj) { infSubj = infClause(i + 1, 'gi'); if (subj?.pron === 'it') subj = { ...subj, drop: true }; }
      else if (o.mood === 'imp' && SENT_TECH) back.unshift(infClause(i + 1, 'ryeomyeon'));
      else if (vinfo && !SENT_TECH && ['go', 'come', 'return', 'run', 'hurry', 'go back', 'come back', 'go out', 'stop'].includes(vinfo.en) || vinfo && /^(가다|오다|돌아오다|돌아가다|나가다|들어오다|들어가다)$/.test(vinfo.b)) back.push(infClause(i + 1, 'reo'));
      else back.unshift(infClause(i + 1, 'wihae'));
      i = t.length; continue;
    }
    if (['without', 'at', 'of', 'in', 'about'].includes(w) && /ing$/.test(t[i + 1] || '') && verbInfo(t[i + 1]) && !(w === 'in' && !t.slice(0, i).some(x => /^(interested|good|bad|skilled|involved)$/.test(x)))) { const gi = sentence(t.slice(i + 1).join(' ').replace(/_/g, ' '), style, { conn: 'gi', inf: true }); if (gi && /기$/.test(gi)) { const st = gi.replace(/기$/, ''); const sn = (k => k >= 0 && k % 28 === 8 ? st.slice(0, -1) + String.fromCharCode(0xac00 + k - 8) : st)(st.charCodeAt(st.length - 1) - 0xac00); back.push(w === 'without' ? st + '지 않고' : w === 'at' ? sn + '는 걸' : w === 'of' ? sn + '는 게' : sn + '는 것에'); i = t.length; continue; } }
    if (w === 'than' && t[i + 2] && clauseStart(t.slice(i + 1)) && !(OBJ_PRON.has(t[i + 1]) && !t[i + 2])) { const cl = sentence(t.slice(i + 1).join(' ').replace(/_/g, ' '), style, { conn: 'adn', keepSubj: true, noSplit: true }); if (cl && /[가-힣]$/.test(cl)) { back.push(cl + ' 것보다'); i = t.length; continue; } }
    if (w === 'for' && /ing$/.test(t[i + 1] || '') && verbInfo(t[i + 1])) { const fr = t.slice(i + 1).join(' ').replace(/_/g, ' ');
      const reason = vinfo && ['thank', 'apologize', 'excuse', 'forgive', 'blame', 'punish', 'praise', 'fire', 'arrest', 'indict', 'scold', 'criticize', 'hate', 'fine', 'sue', 'reward'].includes(vinfo.en) || comp?.adj && /^(미안하다|고맙다|감사하다|죄송하다|부끄럽다|창피하다|유감이다)$/.test(comp.adj);
      if (reason) { let r = sentence(fr, style, { conn: 'seo', inf: true }); if (vinfo?.en === 'thank' && /[가-힣]서$/.test(r) && !/(줘|주어|드려)서$/.test(r)) r = r.replace(/서$/, style === 2 ? ' 주셔서' : ' 줘서'); back.push(r); }
      else if (comp?.adj && !vinfo) back.push(sentence(fr, style, { conn: 'gi', inf: true }) + '에');
      else if (!vinfo && !comp) back.push(sentence(fr, style, { conn: 'wihae', inf: true }).replace(/기 위해$/, '기 위한'));
      else back.push(sentence(fr, style, { conn: 'wihae', inf: true })); i = t.length; continue; }
    if (PREP[w] && !(w === 'over' && /^(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred|thousand|several|half|a)\b/.test(t[i + 1] || ''))) {
      { const NW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }; const n1 = /^\d+$/.test(t[i + 1] || '') ? t[i + 1] : NW[t[i + 1]], n2 = /^\d+$/.test(t[i + 3] || '') ? t[i + 3] : NW[t[i + 3]]; if (w === 'between' && n1 != null && t[i + 2] === 'and' && n2 != null) { const last = String(n1).slice(-1); back.push(`${n1}${[0, 1, 3, 6, 7, 8].includes(+last) ? '과' : '와'} ${n2} 사이${comp ? '의' : '에서'}`); i += 4; continue; } }
      const np = readNP(t, i + 1, ctx);
      if (!np) { if (ADV[w] && (!t[i + 1] || /^[.,!?]$/.test(t[i + 1]) || ADV[t[i + 1]] || TIME.has(t[i + 1]))) back.push(ADV[w]); i++; continue; }
      const pr = PREP[w], person = np.pron && !['it', 'this', 'that', 'these', 'those', 'something', 'everything', 'anything', 'nothing'].includes(np.pron) || /사람|친구|남자|여자|아이|선생님|엄마|아빠|어머니|아버지|형제|자매|가족|동료|소년|소녀|아내|남편|아들|딸/.test(np.ko);
      let ko;
      if (w === 'with') ko = person || CAPS.has(t[i + 1]) && !!NAME[t[i + 1]] && !/^(paris|london|tokyo|seoul|boston|china|japan|korea|america|france|germany|england|australia|canada|italy|spain|russia|india|europe|asia|africa|chicago|beijing|osaka|kyoto|busan|rome|berlin|madrid)$/.test(t[i + 1]) ? josa(np.ko, J.and) : josa(np.ko, J.to);
      else if (w === 'as' && !clauseStart(t.slice(i + 1))) ko = josa(np.ko, J.to);
      else if (w === 'for' && (np.unit || /(반년|나절|\d+분|\d+년 반|\d+시간)$/.test(np.ko))) ko = np.ko + ' 동안';
      else if (w === 'for' && /^(아침|점심|저녁|간식|디저트)$/.test(np.ko)) ko = josa(np.ko, J.to);
      else if (w === 'for' && vinfo && ['thank', 'apologize', 'blame', 'praise', 'forgive', 'punish', 'pay'].includes(vinfo.en)) ko = np.ko + '에 대해';
      else if (w === 'for' && !person && (comp?.adj || /^(봄|여름|가을|겨울|\d+월|크리스마스|주말|생일)$/.test(np.ko))) ko = np.ko + '에';
      else if (w === 'for' && !person && comp?.loc) ko = np.ko + ' 때문에';
      else if (w === 'for' && (comp || vinfo?.adjLink) && person) ko = np.ko + '에게';
      else if (w === 'for' && vinfo && ['leave', 'head'].includes(vinfo.en)) ko = josa(np.ko, J.to);
      else if (w === 'for' && !vinfo && !comp && !t.some((x, k) => BE.has(x) || MODAL[x] || ['do', 'does', 'did', 'have', 'has'].includes(x) || k > 0 && verbLike(x, t[k + 1]) && !nounKo(x))) ko = `${np.ko}${josa(np.ko, J.obj).slice(np.ko.length)} 위한`;
      else if (w === 'for') ko = `${np.ko}${josa(np.ko, J.obj).slice(np.ko.length)} 위해`;
      else if (w === 'with' && /^(nothing|no_one|nobody)$/.test(t[i + 1] || '')) ko = t[i + 1] === 'nothing' ? '아무것도 없이' : '아무도 없이';
      else if (w === 'via') ko = `${np.ko}${josa(np.ko, J.obj).slice(np.ko.length)} 통해`;
      else if (['through', 'across', 'along', 'except'].includes(w)) ko = `${np.ko}${josa(np.ko, J.obj).slice(np.ko.length)} ${pr.post}`;
      else if (w === 'despite') ko = `${np.ko}에도 불구하고`;
      else if (w === 'until') ko = np.ko + '까지'; else if (w === 'since') ko = np.ko + '부터';
      else if (w === 'per') ko = np.ko + '당';
      else if (w === 'to' && back.some(b => /에서$/.test(b)) && t.slice(0, i).includes('from')) ko = np.ko + '까지';
      else if (w === 'to' && vinfo && ['convert', 'change', 'translate', 'switch', 'set', 'export', 'rename', 'turn'].includes(vinfo.en)) ko = josa(np.ko, J.to);
      else if (w === 'into' && (vinfo && ['cut', 'divide', 'split', 'break', 'translate', 'turn', 'change', 'convert', 'make', 'fold', 'tear', 'slice', 'chop', 'sort', 'organize', 'grow', 'develop', 'transform', 'separate', 'classify', 'group', 'shape', 'form', 'roll', 'cut up'].includes(vinfo.en) || /언어|조각|부분|그룹|개|등분|말/.test(np.ko))) ko = josa(np.ko, J.to);
      else if (w === 'between' && t[np.end] === 'and' && readNP(t, np.end + 1, ctx)) { const np2 = readNP(t, np.end + 1, ctx); ko = `${josa(np.ko, J.and)} ${np2.ko}` + (vinfo && ['move', 'navigate', 'switch', 'go'].includes(vinfo.en) ? ' 사이를' : ' 사이의'); np.end = np2.end; }
      else if (w === 'between') ko = np.ko + (vinfo && ['move', 'navigate', 'switch', 'go'].includes(vinfo.en) ? ' 사이를' : ' 사이에');
      else if (w === 'on' && /포트|서버|컴퓨터|기기|브라우저|운영 체제/.test(np.ko)) ko = np.ko + '에서';
      else if (w === 'to' && comp?.adj && /우수|열등|비슷|같|다르/.test(comp.adj)) ko = np.ko + (/비슷|같|다르/.test(comp.adj) ? josa(np.ko, J.and).slice(np.ko.length) : '보다');
      else if (w === 'to') ko = person ? np.ko + '에게' : np.ko + (vinfo?.to || '에');
      else if (w === 'by' && /(버스|차|자동차|기차|열차|비행기|택시|지하철|배|자전거|오토바이|트럭|이메일|전화|우편|편지|팩스)$/.test(np.ko)) ko = josa(np.ko, J.to);
      else if (w === 'by' && passive) ko = np.ko + ({ love: 1, bite: 1, praise: 1, scold: 1, kill: 1, hit: 1, attack: 1, help: 1, teach: 1, punish: 1, warn: 1 }[vinfo?.en] ? '에게' : '에 의해');
      else if (w === 'from') ko = np.ko + (person ? '에게서' : '에서');
      else if ((w === 'in' || w === 'on' || w === 'at') && /^(\d+월( \d+일)?|\d+년(에)?|봄|여름|가을|겨울|아침|오후|저녁|밤|주말|크리스마스|생일|정오|자정|새벽|[월화수목금토일]요일)$/.test(np.ko)) ko = np.ko.replace(/에$/, '') + '에';
      else if ((w === 'in' || w === 'at') && comp?.adj && back.some(b => b === '가장')) ko = np.ko + '에서';
      else if ((w === 'in' || w === 'at') && vinfo && !['live', 'stay'].includes(vinfo.en) && vinfo.b !== '있다') ko = np.ko + '에서';
      else if (w === 'on' && /요일|날|아침|밤/.test(np.ko)) ko = np.ko + '에';
      else if (/^에/.test(pr.p)) ko = np.ko + pr.p;
      else ko = np.ko + (w === 'on' ? (/탁자|책상|침대|바닥|의자|지붕|선반|식탁|소파|접시|머리|어깨|무릎|땅|바위|언덕|산|다리|종이|지도/.test(np.ko) ? ' 위에' : /티비|텔레비전|TV|라디오|인터넷|전화|유튜브|웹사이트|온라인|거리|길|도로|복도|해변|운동장|광장|무대|캠퍼스/.test(np.ko) ? '에서' : '에') : pr.p.startsWith(' ') || /^[가-힣]/.test(pr.p) && !['에', '에서', '처럼', '보다'].includes(pr.p) ? ' ' + pr.p : pr.p);
      back.push(ko); i = np.end;
    } else if (ADV[w]) { back.push(ADV[w]); i++; }
    else if (w === 'too' || w === 'also') { back.push('도'); i++; }
    else if (['myself', 'yourself', 'himself', 'herself', 'ourselves', 'themselves', 'yourselves'].includes(w)) { back.push('직접'); i++; }
    else if (WH[w] && w !== 'what') { i++; }
    else {
      const np = FUNC.has(w) || BE.has(w) || MODAL[w] ? null : readNP(t, i, ctx);
      if (np) { loose.push(np.ko); i = np.end; }
      else { const a = FUNC.has(w) ? null : adjBase(w), v = a || FUNC.has(w) || BE.has(w) || MODAL[w] ? null : verbInfo(w); if (a) loose.push(attrib(a)); else if (v?.b) loose.push(v.b); i++; }
    }
  }
  // 서술어 없이 명사구만 있는 글(제목·목록 항목): 명사구 그대로
  if (subj && !subj.wh && !vinfo && !comp && !there && !beAux && !aux.length && o.mood !== 'imp') return [...front, ...back.filter(b => !/[가-힣]+(에|에서)$/.test(b) || true), subj.ko].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim() + (endP === '?' ? '?' : endP === '!' ? '!' : '');
  // ---- 한국어 조립 ----
  const out = [...front.filter(Boolean)];
  const timeWords = new Set(['오늘', '내일', '어제', '지금', '오늘 밤', '나중에', '곧', '매일', '매일 아침', '매일 밤', '매주', '매년', '다음 주에', '다음 달에', '내년에', '지난주에', '지난달에', '작년에', '어젯밤에', '오늘 아침에', '오늘 저녁에', '이번 주에', '아침에', '오후에', '저녁에', '밤에', '요즘', '어느 날', '언젠가', '하루 종일', '밤새', '한동안', '지금 당장', '당장', '처음에는', '마침내']);
  const isTime = b => timeWords.has(b) || /^(오전 |오후 )?\d+시에$/.test(b) || /려면$/.test(b);
  const times = back.filter(isTime), rest = back.filter(b => !isTime(b));
  out.push(...times);
  // 주어: 반말·질문에서 나/너는 생략, it 은 생략
  if (subj && !subj.wh) {
    const dropI = opt.dropSubj || SENT_TECH && subj.pron === 'you' || (style !== 0 && ['i', 'you'].includes(subj.pron) && !opt.keepSubj) || subj.drop || (o.mood === 'q' && subj.pron === 'you');
    // 때·면·서 절의 주어는 이/가(내가·네가·제가)
    const subParticle = ['ttae', 'ttaemada', 'jamaja', 'myeon', 'adn', 'dago', 'neunji', 'kkaji', 'jeone', 'hue', 'aneumyeon', 'gi', 'dongan'].includes(o.conn) || (o.conn === 'seo' && opt.keepSubj) || !!subj && /(?:\d|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|스무)\s?(?:명|개|마리)(?: 이상| 미만)?$/.test(subj.ko || '');
    if (subj.howSubj) out.push(subj.ko + '이');
    else if (!dropI && subj.neg) out.push(subj.ko);
    else if (!dropI) out.push(subParticle ? ({ 나: '내가', 너: '네가', 저: '제가' }[subj.ko] || josa(subj.ko, J.subj)) : josa(subj.ko, J.topic));
  }
  if (subj?.wh) out.push(wh === 'who' ? '누가' : wh === 'what' ? '뭐가' : WH[wh]);
  else if (wh === 'where' && t.at(-1) === 'from') out.push('어디에서');
  else if (wh && wh !== 'what' && wh !== 'who' && wh !== 'howadv') out.push(wh === 'howmuch' ? '얼마나' : WH[wh]);
  const advs = rest.filter(b => !/(에|에서|에게|에게서|으로|로|함께|위해|대해|처럼|보다|없이|위에|아래에|후에|전에|근처에|뒤에|안으로|옆에)$/.test(b));
  const pps = rest.filter(b => !advs.includes(b));
  out.push(...pps, ...loose);
  if (there) {
    const thing = comp?.noun || obj?.ko || '무언가';
    out.push(...advs.map(a => (a === '여기' ? '여기에' : a === '거기' ? '거기에' : a)));
    out.push(obj?.thereRaw ? thing : josa(thing, J.subj), finish(o.neg ? '없다' : '있다', { ...o, neg: false, adj: true }));
    return tidy(out, endP, o);
  }
  if (wh === 'what' && !subj?.wh && (vinfo || beAux)) out.push(vinfo ? '뭘' : '');
  let havePre = '', haveBase = null;
  if (vinfo?.have && obj && !obj.raw) {
    const BODY = /^(발|손|눈|코|입|귀|머리|머리카락|이|다리|팔|얼굴|목소리|키|혈압|피부)$/;
    const SICK = { 두통: ['머리가', '아프다'], 감기: ['감기에', '걸리다'], 추위: ['감기에', '걸리다'], 열: ['열이', '있다'], 복통: ['배가', '아프다'], 치통: ['이가', '아프다'], 기침: ['기침이', '나다'] };
    const words = obj.ko.split(' ');
    if (SICK[obj.ko]) { havePre = SICK[obj.ko][0] + ' '; haveBase = SICK[obj.ko][1]; obj = null; }
    else if (/^많은 /.test(obj.ko)) { obj = { ...obj, ko: obj.ko.replace(/^많은 /, '') }; haveBase = '많다'; vinfo = { ...vinfo, needs: true }; }
    else if (words.length === 2 && BODY.test(words[1])) { const ab = Object.values(ADJ).find(v => attrib(v) === words[0]); if (ab) { havePre = josa(words[1], J.subj) + ' '; haveBase = ab; obj = null; } }
  }
  if (whObj && !obj) obj = whObj;
  if (vinfo?.have && (obj && /^(아침|점심|저녁|밥|식사)$/.test(obj.ko) || back.some(b => /^(아침|점심|저녁)으로$/.test(b)))) vinfo = { ...vinfo, have: false, b: '먹다' };
  if (opt.conn === 'adn' && opt.inf !== true && obj && !obj.raw && ['me', 'you', 'him', 'her', 'us', 'them'].includes(obj.pron) && vinfo && ['give', 'show', 'send', 'lend', 'buy', 'bring', 'teach', 'pass', 'hand', 'offer', 'write', 'sell'].includes(vinfo.en)) { out.push(obj.ko + '에게'); obj = null; }
  if (obj && !obj.raw && (obj.pron && !['everything', 'something', 'anything', 'nothing', 'it', 'this', 'that', 'these', 'those', 'all'].includes(obj.pron) || !obj.pron && (NAME_KO.has(obj.ko) || /^(사람|친구|엄마|아빠|어머니|아버지|선생님|남자|여자|아이|부모님|형|누나|오빠|언니|동생|아내|남편|사장님|의사|경찰)$/.test(obj.ko.split(' ').at(-1)))) && vinfo && ['tell', 'call_phone', 'lie', 'talk', 'reply', 'apologize'].includes(vinfo.en) && !vinfo.op) { out.push(obj.ko + '에게'); obj = null; }
  if (obj && !obj.raw && obj.pron === 'it' && vinfo && !vinfo.op && !o.conn) obj = null;
  if (obj && !obj.raw && /self$|selves$/.test(obj.pron || '') && vinfo?.refl) obj = null;
  if (vinfo?.en === 'hide' && !obj && vinfo.b === '숨기다') vinfo = { ...vinfo, b: '숨다' };
  if (vinfo?.en === 'take' && obj && !obj.raw && /(분|시간|초|일|주|개월|년)$/.test(obj.ko)) { obj = { ko: josa(obj.ko, J.subj), raw: true }; }
  if (obj?.raw) out.push(obj.ko);
  else if (obj && ['nothing', 'anything', 'anyone', 'nobody', 'anybody'].includes(obj.pron)) { out.push(['anyone', 'nobody', 'anybody'].includes(obj.pron) ? '아무도' : '아무것도'); if (['anything', 'anyone', 'anybody'].includes(obj.pron) && o.mood === 'q' && !o.neg) out[out.length - 1] = obj.pron === 'anything' ? '뭔가' : '누군가'; }
  else if (obj) out.push(vinfo?.op && !(SENT_TECH && TECH_VERB[vinfo.en] && vinfo.en === 'enter') ? obj.ko + (vinfo.op[0] === vinfo.op[1] ? vinfo.op[0].replace(/^(?=[^에의])/, ' ').replace(/^ (?=[가-힣])/, '') : josa(obj.ko, vinfo.op).slice(obj.ko.length)) : josa(obj.ko, vinfo?.have ? J.subj : vinfo?.needs ? J.subj : J.obj));
  out.push(...advs);
  let predicate;
  const cmodal = comp && !vinfo ? aux.map(a => MODAL[a]).find(m => ['may', 'can', 'must', 'should'].includes(m)) : null;
  if (cmodal && (comp.adj || comp.noun) && !infSubj) {
    const b = comp.adj ? (o.neg ? stemOf(comp.adj) + '지 않다' : comp.adj) : null, o2 = { ...o, neg: false, tense: aux.includes('could') ? 'past' : 'pres' };
    const adnF = comp.adj ? adnFuture(b) : (o.neg ? josa(comp.noun, J.subj) + ' 아닐' : comp.noun + '일');
    const must = comp.adj ? aeo(b) + '야 ' : josa(comp.noun, J.subj) + ' 되어야 ';
    predicate = cmodal === 'may' ? adnF + '지도 ' + finish('모르다', o2) : cmodal === 'can' ? adnF + ' 수 ' + finish('있다', { ...o2, adj: true }) : must + finish('하다', o2);
    if (cmodal === 'must' && comp.adj && !o.neg && (modalPerf === 'must' || /^(피곤하다|배고프다|목마르다|지치다|졸리다|춥다|덥다|바쁘다|행복하다|자랑스럽다|신나다|슬프다|외롭다|지루하다|놀라다|실망하다|걱정되다|틀리다|맞다|부자이다|미치다|힘들다|기쁘다|좋다|아프다)$/.test(comp.adj))) predicate = modalPerf === 'must' ? past(comp.adj) + '음이 ' + finish('틀림없다', o2) : finish(stemOf(comp.adj) + '겠다', o2);
  }
  else if (comp?.noun && o.mood === 'imp' && !o.conn) predicate = josa(comp.noun, J.subj) + ' ' + finish('되다', o);
  else if (comp?.noun) predicate = copula(comp.noun, o);
  else if (comp?.adj) predicate = (infSubj ? infSubj + ' ' : '') + finish(o.neg && o.mood !== 'imp' ? stemOf(comp.adj) + '지 않다' : comp.adj, { ...o, neg: o.mood === 'imp' ? o.neg : false, adj: true });
  else if (comp?.loc) predicate = finish(o.neg ? '없다' : '있다', { ...o, neg: false, adj: true });
  else if (vinfo) {
    let base = vinfo.b;
    if (vinfo?.en === 'play' && obj?.ko && !passive) { if (/테니스|골프|피아노|기타|탁구|배드민턴|드럼/.test(obj.ko)) base = '치다'; else if (/축구|야구|농구|배구|게임|카드|체스|하키/.test(obj.ko)) base = '하다'; else if (/바이올린|첼로/.test(obj.ko)) base = '켜다'; }
    if (passive && ['marry', 'born', 'go', 'finish'].includes(vinfo.en)) { if (vinfo.en !== 'born' && !aux.some(a => ['was', 'were'].includes(a))) o.tense = 'past'; if (vinfo.en === 'born') o.tense = 'past'; }
    else if (passive && !vinfo.lead && { tell: 1, give: 1, ask: 1, teach: 1, invite: 1, love: 1, help: 1, praise: 1, scold: 1, kill: 1, bite: 1, hit: 1, hurt: 1, injure: 1, punish: 1, fire: 1, arrest: 1, catch: 1, steal: 1, rob: 1, warn: 1, attack: 1 }[vinfo.en]) base = { tell: '듣다', give: '받다', ask: '질문을 받다', teach: '배우다', invite: '초대받다', love: '사랑받다', help: '도움을 받다', praise: '칭찬받다', scold: '꾸중을 듣다', kill: '죽임을 당하다', bite: '물리다', hit: '맞다', hurt: '다치다', injure: '다치다', punish: '벌을 받다', fire: '해고되다', arrest: '체포되다', catch: '잡히다', steal: '도난당하다', rob: '강도를 당하다', warn: '경고를 받다', attack: '공격을 받다' }[vinfo.en];
    else if (passive && !vinfo.lead) base = /하다$/.test(base) ? base.replace(/하다$/, '되다') : aeo(base) + '지다';
    if (passive && aux.some(a => ['was', 'were'].includes(a))) o.tense = 'past';
    if (vinfo.en === 'play' && obj && /게임|축구|야구|농구|테니스|경기/.test(obj.ko)) base = '하다';
    if (haveBase) { base = haveBase; if (haveBase === '걸리다') o.tense = 'past'; }
    else if (vinfo.have && obj) base = '있다';
    if (vinfo.en === 'work' && subj && !subj.wh && (['it', 'this', 'that'].includes(subj.pron) || !subj.pron && !/사람|남자|여자|아이|학생|선생님|의사|친구|아버지|어머니|아빠|엄마|톰|메리|존/.test(subj.ko))) base = '작동하다';
    if (!obj && !passive && !vinfo.lead && o.mood !== 'imp' && subj && !subj.wh && ERG_EN.has(vinfo.en) && !(subj.pron && ['i', 'you', 'he', 'she', 'we', 'they'].includes(subj.pron)) && !/사람|남자|여자|아이|학생|선생님|의사|친구|아버지|어머니|아빠|엄마|소년|소녀|가족|팀|우리|그들/.test(subj.ko || '') && !NAME_KO.has(subj.ko) && ERG_KO[base]) base = ERG_KO[base];
    if (vinfo.inner && obj) base = vinfo.inner;
    if (vinfo.en === 'miss' && obj && /비행기|버스|기차|기회|수업|마감|열차|지하철|전화/.test(obj.ko)) base = '놓치다';
    if (SENT_TECH && vinfo.en === 'pass' && !obj) base = '통과하다';
    if (SENT_TECH && !obj && ['run', 'start', 'stop', 'load', 'update', 'install', 'save', 'open', 'close', 'display', 'show'].includes(vinfo.en) && subj && !subj.pron && !passive && /하다$/.test(base)) base = base.replace(/하다$/, '되다');
    if (vinfo.en === 'take' && obj && /(분|시간|초|일|주|개월|년|잠시)이?$/.test(obj.ko)) { base = '걸리다'; }
    if (vinfo.en === 'do' && obj?.ko === '최선') { base = '다하다'; }
    if (vinfo.en === 'know' && subj?.pron === 'i' && o.neg && o.tense === 'pres' && o.mood === 'decl' && !aux.some(a => MODAL[a])) { base = '모르겠다'; o.neg = false; }
    if (vinfo.en === 'speak' && obj && /어$/.test(obj.ko)) base = '하다';
    const modal = aux.map(a => MODAL[a]).find(Boolean);
    let pre = havePre || '', copN = null;
    if (turnAge) { pre = turnAge + '살이 '; base = '되다'; }
    if (vinfo.lead === 'want' || vinfo.lead === 'like' && false) { pre = aeo(base).length && stemOf(base) + '고 '; base = '싶다'; }
    else if ((vinfo.lead === 'need' || vinfo.lead === 'have') && o.neg) { pre = adnFuture(base) + ' 필요가 '; base = '없다'; o.neg = false; }
    else if (vinfo.lead === 'need' || vinfo.lead === 'have') { pre = aeo(base) + '야 '; base = '하다'; }
    else if (['plan'].includes(vinfo.lead)) { pre = adnFuture(base) + ' '; base = '계획이다'; copN = '계획'; prog = false; }
    else if (['decide', 'promise', 'agree', 'choose'].includes(vinfo.lead)) { pre = stemOf(base) + '기로 '; base = VERB[vinfo.lead].b; }
    else if (['hope', 'expect', 'wish'].includes(vinfo.lead)) { pre = stemOf(base) + '기를 '; base = VERB[vinfo.lead].b; }
    else if (['forget', 'remember'].includes(vinfo.lead)) { pre = stemN(base) + '는 것을 '; base = VERB[vinfo.lead].b; }
    else if (vinfo.lead === 'learn') { pre = stemN(base) + '는 법을 '; base = '배우다'; }
    else if (vinfo.lead === 'tend') { pre = stemN(base) + '는 경향이 '; base = '있다'; }
    else if (vinfo.lead === 'allowed' && o.neg) { pre = (st => { const k = st.charCodeAt(st.length - 1) - 0xac00; return st + (k >= 0 && k % 28 && k % 28 !== 8 ? '으면 ' : '면 '); })(stemOf(base)); base = '안 되다'; o.neg = false; }
    else if (vinfo.lead === 'allowed') { pre = aeo(base) + '도 '; base = '되다'; }
    else if (vinfo.lead === 'try' && o.neg) { const st0 = stemOf(base); const k0 = st0.charCodeAt(st0.length - 1) - 0xac00; pre = st0 + (k0 >= 0 && k0 % 28 && k0 % 28 !== 8 ? '으려고 ' : '려고 '); base = '하다'; }
    else if (vinfo.lead === 'try') { pre = aeo(base) + ' '; base = '보다'; }
    else if (vinfo.lead === 'like' || vinfo.lead === 'love') { pre = stemN(base) + '는 걸 '; base = '좋아하다'; }
    else if (vinfo.lead === 'start' || vinfo.lead === 'begin') { pre = stemOf(base) + '기 '; base = '시작하다'; }
    else if (vinfo.lead === 'stop') { pre = stemN(base) + '는 걸 '; base = '그만두다'; }
    else if (vinfo.lead === 'keep') { pre = '계속 '; }
    else if (vinfo.lead === 'enjoy') { pre = stemN(base) + '는 걸 '; base = '즐기다'; }
    else if (vinfo.lead === 'finish') { pre = stemN(base) + '는 걸 '; base = '끝내다'; }
    else if (vinfo.lead === 'hate') { pre = stemN(base) + '는 걸 '; base = '싫어하다'; }
    else if (vinfo.lead === 'opGer') { const op0 = vinfo.keep.op[0] === vinfo.keep.op[1] ? vinfo.keep.op[0] : vinfo.keep.op[0]; pre = stemN(base) + '는 것' + (/^[을를이가과와]$/.test(op0) ? { 을: '을', 를: '을', 이: '이', 가: '이', 과: '과', 와: '과' }[op0] : op0) + ' '; base = vinfo.keep.b; }
    else if (GER_LEAD[vinfo.lead]) { pre = stemN(base) + '는 것을 '; base = GER_LEAD[vinfo.lead]; }
    else if (vinfo.lead === 'lookfwd') { pre = stemOf(base) + '기를 '; base = '기대하다'; }
    const everNever = aux.some(a => ['have', 'has'].includes(a)) && (t.includes('ever') || t.includes('never')) && !prog && !passive;
    if (everNever) { for (const w of ['한 번이라도', '절대']) { const k = out.indexOf(w); if (k >= 0) out.splice(k, 1); } pre += (base === '보다' ? '본' : /^(있다|되다)$/.test(base) ? connect(base, { ...o, conn: 'adn', tense: 'past', neg: false }) : aeo(base) + ' 본') + ' 적이 '; base = o.neg ? '없다' : '있다'; o.neg = false; o.tense = 'pres'; }
    if (pleaseImp && !o.neg && !/주다$/.test(base)) { pre += aeo(base) + ' '; base = '주다'; }
    if (prog) { pre += /^(서다|앉다|눕다)$/.test(base) ? aeo(base).replace(/^누워$/, '누워') + ' ' : stemOf(base) + '고 '; if (o.neg) { base = '있지 않다'; o.neg = false; } else base = '있다'; }
    if (modal === 'better') { pre += o.neg ? stemOf(base) + '지 않는 게 ' : stemN(base) + '는 게 '; base = '좋다'; o.neg = false; o.tense = 'pres'; }
    if (modalPerf === 'should' && o.neg) { pre += stemOf(base) + '지 말았어야 '; base = '하다'; o.tense = 'past'; o.neg = false; }
    else if (modalPerf === 'should') { pre += past(base) + '어야 '; base = '하다'; o.tense = 'past'; }
    else if (modalPerf === 'must') { pre += past(base) + '음이 '; base = '틀림없다'; o.tense = 'pres'; }
    else if (modalPerf) o.tense = 'past';
    const askee = inverted && o.mood === 'q' ? subj?.pron : null;
    if (aux.includes('shall') && ['i', 'we'].includes(askee)) { predicate = pre + adnFuture(base) + ['까', '까', '까요'][style]; out.push(predicate); return tidy(out, '?', o); }
    if (askee === 'i' && ['can', 'may'].includes(modal) && vinfo.have) base = '가지다';
    if (askee === 'i' && ['can', 'may', 'will'].includes(modal) && vinfo.en === 'help' && obj?.pron === 'you') { obj = null; out.splice(out.findIndex(x => /^(너|당신)을$/.test(x)), 1); predicate = pre + '도와 ' + adnFuture(['드리다', '주다', '드리다'][style]) + ['까?', '까?', '까요?'][style].replace(/^/, ''); out.push(predicate.replace(/ㄹ까/, '까')); return tidy(out, '?', o); }
    if (askee === 'i' && ['can', 'may'].includes(modal) && !o.neg) { pre += aeo(base) + '도 '; base = '되다'; if (o.tense === 'fut') o.tense = 'pres'; }
    else if (askee === 'you' && aux.some(a => ['could', 'would'].includes(a)) && !o.neg && !wh) { pre += (base === '주다' ? '' : aeo(base) + ' ') + '줄 수 '; base = '있다'; o.tense = 'pres'; }
    else if (modal === 'can') { pre += adnFuture(base) + ' 수 '; base = o.neg ? '없다' : '있다'; o.neg = false; if (o.tense === 'fut') o.tense = 'pres'; if (aux.includes('could') && !inverted) o.tense = 'past'; }
    else if ((modal === 'must' || modal === 'should') && !modalPerf) { pre += aeo(base) + '야 '; base = '하다'; }
    else if (modal === 'may' && SENT_TECH && !inverted) { pre += adnFuture(base) + ' 수 '; base = '있다'; if (o.tense === 'fut') o.tense = 'pres'; }
    else if (modal === 'may' && subj?.pron === 'you' && !inverted && o.mood !== 'q' && !aux.includes('might')) { if (o.neg) { pre += (st => { const k = st.charCodeAt(st.length - 1) - 0xac00; return st + (k >= 0 && k % 28 && k % 28 !== 8 ? '으면 ' : '면 '); })(stemOf(base)); base = '안 되다'; o.neg = false; } else { pre += aeo(base) + '도 '; base = '되다'; } if (o.tense === 'fut') o.tense = 'pres'; }
    else if (modal === 'may' && o.neg) { pre += stemOf(base) + '지 ' + adnFuture('않다') + '지도 '; base = '모르다'; o.neg = false; }
    else if (modal === 'may') { pre += adnFuture(base) + '지도 '; base = '모르다'; }
    if (o.neg && o.mood !== 'imp') {
      if (base === '싶다') base = '싶지 않다';
      else if (vinfo.adj || isAdj(base) && !/(있다|없다)$/.test(base)) base = stemOf(base) + '지 않다';
      else if (!pre && !/ /.test(base) && base !== '있다' && base !== '알다' && o.mood !== 'imp') base = stemOf(base) + '지 않다';
      else base = negate(base);
      o.neg = false;
    }
    predicate = copN && !prog ? pre + copula(copN, o) : pre + finish(base, pleaseImp && o.style === 0 ? { ...o, style: 2 } : o);
  } else predicate = '';
  out.push(predicate);
  return tidy(out, endP, o);
}
function tidy(out, endP, o) {
  let s = out.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().replace(/ 둘 다[는은를을이가](?= |$)/g, ' 둘 다').replace(/(^| )모두는(?= )/g, '$1모두').replace(/(^| )(누군가|뭔가|무언가|어딘가)는(?= )/g, '$1$2').replace(/(^| )(?:out|down|up|off|back|away)(?:[을를이가은는에])?(?= |$)/g, '$1').replace(/\s{2,}/g, ' ').replace(/([가-힣]+)[을를] ((?:물|먹이|밥|비료)[을를] (?:주|줘|준|줬|줄))/g, '$1에 $2').replace(/(이야기|농담|거짓말|얘기)([을를]) 말(?=[하해했한할])/g, '$1$2 ').replace(/꿈을 꿈(꿨|꿔|꾼|꿀|꾸)/g, '꿈을 $1').replace(/(왼쪽|오른쪽)으로 ((?:\S+에서 )?)돌(려라|려|렸|린다|리세요|리다|리기|리)/g, (m0, d, mid, e) => `${mid}${d}으로 ${({ 려라: '돌아라', 려: '돌아', 렸: '돌았', 린다: '돈다', 리세요: '도세요', 리다: '돌다', 리기: '돌기', 리: '돌' })[e]}`).replace(/(머리|머리카락|털)[을를] 닦(았|아|는|은|을|다|고|지)/g, (m0, n, e) => `${n}를 빗${({ 았: '었', 아: '어' })[e] || e}`).replace(/삶[을를] 위험을 무릅(썼|써|쓴|쓸|쓰)/g, (m0, v) => '목숨을 ' + ({ 썼: '걸었', 써: '걸어', 쓴: '건', 쓸: '걸', 쓰: '걸' })[v]).replace(/([가-힣]+어)에서 (써진|쓰여진|쓰인|썼|쓴|쓰|말하|말했|말한|이야기하|번역)/g, '$1로 $2').replace(/써진/g, '쓰인').replace(/(^| )나 옆에/g, '$1내 옆에').replace(/(^| )너 옆에/g, '$1네 옆에').replace(/(^| )저 옆에/g, '$1제 옆에').replace(/열심히 (차|찼|때리|때렸|밀|밀었|당기|당겼|누르|눌|던지|던졌|쥐|쥐었|두드리|두드렸)/g, '세게 $1').replace(/(실수|결정|노력|약속)[을를] (?:만|했)?(만들었|만들어|만드는|만든다|만든|만들기|만들|만듭)/g, (m0, n, v) => n + ({ 만들었: '했', 만들어: '해', 만드는: '하는', 만든다: '한다', 만든: '한', 만들기: '하기', 만들: '할', 만듭: '합' })[v]);
  if (o.colon) return s.replace(/[.]$/, '') + ':';
  if (o.style === 1) s = s.replace(/(^| )(이것|그것|저것)은(?= )/g, (m, a, b) => a + b[0] + '건').replace(/(^| )(이것|그것|저것)을(?= )/g, (m, a, b) => a + b[0] + '걸').replace(/(^| )(이것|그것|저것)이(?= )/g, (m, a, b) => a + b[0] + '게');
  s = s.replace(/\?\s*$/, '');
  if (o.mood === 'q' || endP === '?') s += '?';
  else if (endP === '!') s += '!';
  else if (endP === '.' && o.style === 0) s += '.';
  return s.replace(/\s+([?!.,])/g, '$1');
}

// ---------- 바깥에서 쓰는 함수 ----------
let TOP_LOWER = false, FORCE_TECH = false, ENTER_TECH = false;
function alsoWrap(s, st) {
  const m = /^(.*\S)(?:,\s*|\s+)too([.!?]*)\s*$/i.exec(s);
  if (!m || /^(me|you|him|her|us|them|i)$/i.test(m[1].trim()) || ADJ[(m[1].match(/(\w+)$/) || [])[1]?.toLowerCase()] || /\b(much|many|far|way)$/i.test(m[1])) return sentence(s, st);
  const r = sentence(m[1] + m[2], st);
  if (/^\S+?[은는] /.test(r)) return r.replace(/^(\S+?)[은는] /, '$1도 ');
  if (/^\S+?[이가] /.test(r)) return r.replace(/^(\S+?)[이가] /, '$1도 ');
  const pm = /^(I|we|you)\b/i.exec(m[1].trim()); if (pm) { const pr = { i: ['나도', '나도', '저도'], we: ['우리도', '우리도', '저희도'], you: ['너도', '너도', '당신도'] }[pm[1].toLowerCase()][st] || '나도'; if (!r.startsWith(pr.slice(0, -1))) return `${pr} ${r}`; }
  return sentence(s, st);
}
let CUR_SRC = '';
function unkWord(w) { if (/^[a-z]{2,}(?:-[a-z]{2,})+$/.test(w || '') && CUR_SRC.includes(w) && !nounKo(w)) return true; return /^[a-z]{3,}$/.test(w || '') && !/ly$/.test(w) && !/^(un|in|im|non)[a-z]+(able|ible|ed|ful|ive)$/.test(w) && !/(able|ible)$/.test(w) && !nounKo(w) && !FUNC.has(w) && !VERB[lemma(w)] && !WIKI.d[w] && !WIKI.d[lemma(w)] && !ADV[w] && !PREP[w] && !BE.has(w) && !MODAL[w] && !ADJ[w] && !PRON[w] && !WH[w] && !NUMD[w] && !IRREG_PAST[w] && !PARTICIPLE[w] && !coreBase(w) && !/^(down|up|off|out|away|back|over|on|in|about|around|through)$/.test(w); }
const stripUnk = (r, ws) => { let o = r; for (const x of ws) if (unkWord(x)) o = o.split(x).join(''); return o; };
// 리프가 문단을 [[i]]…[[/i]](굵게·링크 등)와 [[xi]](코드·그림 등 통째) 표시로 묶어 넘긴다. 표시를 자리 낱말(Zqpha…)로 바꿔 문장을 번역하고
// 안쪽 글은 따로 번역해 되돌린다. 자리 낱말이 하나라도 사라지면 null → 원문 그대로 돌려줘 리프가 조각 번역으로 물러난다
let markDepth = 0;
const ACRS_RE = /^[a-z]{2,5}id$|^(psid|qid|pid|uid|gid|sid|oid|guid|uuid)$/;
const PH = i => 'Zqph' + 'abcdefghijklmnopqrstuvwxyz'[i % 26] + (i >= 26 ? 'z'.repeat(Math.floor(i / 26)) : '');
function markWrap(text, style) {
  const parts = []; let src = text, guard = 0;
  // 안쪽이 표시 없는 쌍부터 바깥으로
  for (;;) { const m = /\[\[\s*(\d+)\s*\]\]((?:(?!\[\[)[\s\S])*?)\[\[\s*\/\s*\1\s*\]\]|\[\[\s*x(\d+)\s*\]\]/.exec(src); if (!m || ++guard > 60) break; const i = parts.length; parts.push(m[3] != null ? { open: `[[x${m[3]}]]`, inner: null } : { open: `[[${m[1]}]]`, close: `[[/${m[1]}]]`, inner: m[2] }); src = src.slice(0, m.index) + PH(i) + src.slice(m.index + m[0].length); }
  if (!parts.length || /\[\[/.test(src)) return null;
  { const fm = /^\s*Zqph([a-z]+)\s+[a-z]/.exec(src); const fi = fm ? [...parts.keys()].find(q => PH(q) === 'Zqph' + fm[1]) : null; if (fi != null && parts[fi].inner != null && /^[A-Za-z]+$/.test(parts[fi].inner.trim()) && (VERB[parts[fi].inner.trim().toLowerCase()] || TECH_VERB[parts[fi].inner.trim().toLowerCase()])) return null; }
  markDepth++;
  try {
    const st = STYLE[style] ?? 0;
    const inner = parts.map(p => { if (p.inner == null) return null; const t = p.inner; if (!/[A-Za-z]/.test(t)) return t; const lead = /^\s*/.exec(t)[0], trail = /\s*$/.exec(t)[0]; const core = t.trim(); if (/^([A-Za-z]|F\d{1,2}|Ctrl|Control|Alt|Option|Shift|Cmd|Command|Esc|Escape|Enter|Return|Tab|Del|Delete|Backspace|Space|Fn|Home|End|PgUp|PgDn|Insert)$/.test(core) || /^[A-Za-z]+(\s*\+\s*[A-Za-z0-9]+)+$/.test(core)) return t; const phs = core.match(/Zqph[a-z]+/g) || []; const k0 = translate(core, { style }); const k = k0 && /[:.!?]$/.test(core) && !/[:.!?]$/.test(k0) ? k0 + core.slice(-1) : k0; return lead + (k && phs.every(x => k.includes(x)) ? k : core) + trail; });
    for (let i = 0; i < parts.length; i++) if (parts[i].inner != null && /Zqph/.test(inner[i] || '')) inner[i] = inner[i].replace(/Zqph[a-z]+/g, ph => { const j = [...parts.keys()].find(q => PH(q) === ph); return j == null ? ph : parts[j].open + (inner[j] ?? '') + (parts[j].close || ''); });
    let out; { const lm = /^(\s*)(Zqph[a-z]+)(\s+)([\s\S]+)$/.exec(src); const li = lm ? [...parts.keys()].find(q => PH(q) === lm[2]) : null;
      if (lm && li != null && parts[li].inner != null && /[:.!?]\s*$/.test(parts[li].inner)) out = lm[1] + lm[2] + lm[3] + translate(lm[4], { style });
      else out = /^\s*Zqph[a-z]+\s*$/.test(src) ? src : translate(src, { style }); }
    { const restSrc = src.replace(/Zqph[a-z]+/g, '').replace(/[^A-Za-z]/g, ''), restOut = out.replace(/Zqph[a-z]+/g, '').replace(/[^A-Za-z가-힣]/g, ''); if (restSrc.length >= 6 && restOut.length < 2) return null; }
    if (!parts.every((_, i) => out.includes(PH(i)) || inner.some((x, j) => j !== i && x && x.includes(parts[i].open)))) return null;
    for (let i = parts.length - 1; i >= 0; i--) {
      const ph = PH(i); if (!out.includes(ph)) continue;
      const body = parts[i].inner == null ? parts[i].open : parts[i].open + inner[i] + parts[i].close;
      const last = (parts[i].inner == null ? '' : inner[i].replace(/\[\[[^\]]*\]\]/g, '')).trim().slice(-1);
      out = out.replace(new RegExp(`\\[?${ph}\\]?((?:${PAIRS.map(p => p.join('|')).join('|')})(?![가-힣]))?`), (m0, j) => body + (j && last ? josa(last, PAIRS.find(p => p.includes(j))).slice(last.length) : j || ''));
    }
    return out;
  } finally { markDepth--; }
}
// Would you like to V? → V을래?, Will you V? → V을래? (공개 예문 정답 다수결 2026-11-27: 래요 2·싶니 1, 래 2·거야 1)
const offerFix = (src, o, st) => { if (typeof o !== 'string') return o; const t = src.trim(); const yo = st === 2 ? '요' : '';
  if (/^(?:what |where |which )?would you like (to |some |a |an |another |more |the )?[a-z]/i.test(t)) { const m = /^(.*?)([가-힣]+)고 싶(?:니|어|어요|으세요|으십니까|습니까)\?$/.exec(o); if (m) { const x = m[2]; const c = x.charCodeAt(x.length - 1) - 0xac00; const jong = c >= 0 && c < 11172 ? c % 28 : -1; const st2 = jong === 0 ? addJong(x, 'ㄹ') : jong === 8 ? x : x + '을'; if (st2) return `${m[1]}${st2}래${yo}?`; } }
  if (/^will you [a-z]/i.test(t)) { const m = /^(.*?)(\S+[ㄹ을]|\S*[가-힣]) 거(?:니|야|예요|에요|냐|니까|요)\?$/.exec(o); if (m) { const last = m[2]; const c = last.charCodeAt(last.length - 1) - 0xac00; if (c >= 0 && c % 28 === 8) return `${m[1]}${last}래${yo}?`; } }
  return o; };
// 이해·기억 부정은 능력 부정: 이해하지 않아 → 이해하지 못해
const negFix = o => typeof o !== 'string' ? o : o.replace(/(이해하|기억하|알아듣|알아보)지 않(아요|아|는다|았다|았어요|았어|습니다|았습니다|니|나요)/g, (m0, v, e) => `${v}지 못${({ 아요: '해요', 아: '해', 는다: '한다', 았다: '했다', 았어요: '했어요', 았어: '했어', 습니다: '합니다', 았습니다: '했습니다', 니: '하니', 나요: '하나요' })[e]}`);
const askFix = o => typeof o !== 'string' ? o : o.replace(/(^|\s)(너|그|그녀|나|우리|그들|저|당신|선생님|친구|엄마|아빠|사람|톰|메리|누군가|아무|모두|부모님|어머니|아버지)(을|를) (물어보|물어봐|물어볼|물어봤|물어본|물어봅)/g, '$1$2에게 $4').replace(/질문을 물어(봤|봐|볼|본|보)/g, (m0, e) => '질문을 ' + ({ 봤: '했', 봐: '해', 볼: '할', 본: '한', 보: '하' })[e]);
const clearFix = (src, out) => typeof out === 'string' && /\b(sky|skies|weather|water|air|night|day|morning|lake|river|sea)\b[^.?!]*\bclear\b|\bclear (sky|skies|weather|water|air|night|day|morning)\b/i.test(src) ? out.replace(/분명하다/g, '맑다').replace(/분명해요/g, '맑아요').replace(/분명해/g, '맑아').replace(/분명합니다/g, '맑습니다').replace(/분명하니/g, '맑니').replace(/분명했다/g, '맑았다').replace(/분명한/g, '맑은') : out;
const takeFix = (src, out) => typeof out === 'string' && /\b([Tt]ake|takes|took|taken|taking) (me|you|him|her|us|them|Tom|Mary|[A-Z][a-z]+|my \w+|your \w+|his \w+|her \w+|the (?:kids|children|baby|boy|girl|dog|patient)) (to|home|back|out)\b/.test(src) ? out.replace(/가져가/g, '데려가').replace(/가져갔/g, '데려갔').replace(/가져갈/g, '데려갈').replace(/가지고 가/g, '데려가') : out;
const stateFix = (src, out) => { if (typeof out !== 'string') return out; let r = out.replace(/역사 (지우기|삭제|지우|지웠|지워|비우)/, '기록 $1').replace(/(탐색|검색|다운로드|통화|채팅|구매|주문|시청|브라우저) 역사/, '$1 기록').replace(/오래되다(?=[.?!]?$)/, '오래됐다').replace(/오래돼(?=[?!]?$)/, '오래됐어').replace(/오래돼요(?=[?!]?$)/, '오래됐어요').replace(/오래되니\?$/, '오래됐니?');
  const person = /\b(I|you|he|she|we|they|Tom|Mary|man|woman|men|women|grandfather|grandmother|grandpa|grandma|father|mother|dad|mom|teacher|people|parents|uncle|aunt|brother|sister|friend|boss|wife|husband)\b(?:'m|'re|'s| am| are| is| was| were) (?:very |so |too |getting |quite )?(old|lost)\b/i.exec(src);
  if (person && person[2].toLowerCase() === 'old') r = r.replace(/오래됐다(?=[.?!]?$)/, '나이가 많다').replace(/오래됐어(요?)(?=[?!]?$)/, (m0, y) => '나이가 많아' + y).replace(/오래됐니\?$/, '나이가 많니?');
  if (person && person[2].toLowerCase() === 'lost') r = r.replace(/길을 잃어버리다(?=[.]?$)/, '길을 잃었다').replace(/길을 잃어버려(요?)(?=[?!]?$)/, (m0, y) => '길을 잃었어' + y);
  if (/\b(?:is|are|was|were|'s) (?:already |completely )?lost\b/i.test(src) && !/\b(I|you|he|she|we|they|Tom|Mary)\b(?:'m|'re|'s| am| are| is| was| were) lost/i.test(src)) r = r.replace(/길을 잃어버리다(?=[.]?$)/, '없어졌다').replace(/길을 잃어버려(?=[?!]?$)/, '없어졌어').replace(/길을 잃어버려요(?=[?!]?$)/, '없어졌어요').replace(/길을 잃어버렸(?=[다어])/, '없어졌'); return r; };
const wrongFix = (src, out) => { if (typeof out !== 'string') return out; const m = /\b(I|you|he|she|we|they|Tom|Mary|[A-Z][a-z]+|something|everything|it|this|that|nothing)(?: am| are| is|'m|'re|'s) (?:all |completely |totally )?wrong\b(?! (?:with|about|to))/i.exec(src); if (!m || !/틀려|틀리다|틀린다|틀리니|틀려요/.test(out)) return out; const thing = /^(something|everything|it|this|that|nothing)$/i.test(m[1]); const MAP = thing ? [[/틀리다고/g, '잘못됐다고'], [/틀려요/g, '잘못됐어요'], [/틀린다|틀리다/g, '잘못됐다'], [/틀리니/g, '잘못됐니'], [/틀려/g, '잘못됐어']] : [[/틀리다고/g, '틀렸다고'], [/틀려요/g, '틀렸어요'], [/틀린다|틀리다/g, '틀렸다'], [/틀리니/g, '틀렸니'], [/틀려/g, '틀렸어']]; let r = out; for (const [x, y] of MAP) r = r.replace(x, y); return r.replace(/뭔가는 잘못/, '뭔가 잘못'); };
const fullFix = (src, out) => { if (typeof out !== 'string' || !/배부르|배불러|배부릅|배불렀|배부른/.test(out) || !/\bfull\b/i.test(src) || /\b(I|I'm|we|we're|you|you're|he|he's|she|she's|they|they're|Tom|Mary|everyone|everybody)\b/i.test(src.split(/\bfull\b/i)[0])) return out; return out.replace(/배부르지 않다/g, '가득 차지 않았다').replace(/배부르다/g, '가득 찼다').replace(/배불러요/g, '가득 찼어요').replace(/배불러/g, '가득 찼어').replace(/배부릅니다/g, '가득 찼습니다').replace(/배부르니/g, '가득 찼니').replace(/배불렀다/g, '가득 찼었다').replace(/배부른/g, '가득 찬').replace(/배부르게/g, '가득 차게'); };
const emptyGuard = (src, out) => !/[가-힣A-Za-z0-9]/.test(out || '') && /[A-Za-z]/.test(src) ? src : out;
let NUM_DEPTH = 0;
let GER_DEPTH = 0, LBL_DEPTH = 0, PP_DEPTH = 0, PP_SEQ = 0;
const LABEL_ONLY_N = new Set(['page', 'pages', 'article', 'articles']);   // 위키 관례 문서 는 꼬리표에서만, 문장에선 페이지·기사
const ERG_EN = new Set(['open', 'close', 'shut', 'boil', 'break', 'start', 'begin', 'change', 'increase', 'decrease', 'turn', 'melt', 'end', 'finish', 'freeze', 'burn', 'shake', 'spread', 'tear', 'fill', 'empty', 'dry', 'connect', 'update', 'drop', 'roll', 'lock', 'improve', 'expand', 'crack', 'split', 'bend', 'sink', 'spin', 'grow', 'shrink', 'reduce', 'rise', 'raise']);
const ERG_KO = { 열다: '열리다', 닫다: '닫히다', 끓이다: '끓다', 부수다: '깨지다', 깨다: '깨지다', 깨뜨리다: '깨지다', 부서뜨리다: '부서지다', 시작하다: '시작되다', 바꾸다: '바뀌다', 변경하다: '변경되다', 증가시키다: '늘다', 증가하다: '늘다', 감소시키다: '줄다', 늘리다: '늘다', 줄이다: '줄다', 켜다: '켜지다', 끄다: '꺼지다', 녹이다: '녹다', 끝내다: '끝나다', 얼리다: '얼다', 태우다: '타다', 흔들다: '흔들리다', 퍼뜨리다: '퍼지다', 찢다: '찢어지다', 채우다: '차다', 비우다: '비다', 말리다: '마르다', 연결하다: '연결되다', 업데이트하다: '업데이트되다', 떨어뜨리다: '떨어지다', 굴리다: '구르다', 잠그다: '잠기다', 개선하다: '개선되다', 확장하다: '확장되다', 가라앉히다: '가라앉다', 돌리다: '돌다', 올리다: '오르다' };
const stemN = b => { const st = stemOf(b); const k = st.charCodeAt(st.length - 1) - 0xac00; return k >= 0 && k % 28 === 8 ? st.slice(0, -1) + String.fromCharCode(0xac00 + k - 8) : st; };   // 는 앞 ㄹ 탈락: 만들 → 만드
const GER_LEAD = { consider: '고려하다', avoid: '피하다', regret: '후회하다', mind: '꺼리다', quit: '그만두다', practice: '연습하다', practise: '연습하다', deny: '부인하다', imagine: '상상하다', suggest: '제안하다', recommend: '추천하다', postpone: '미루다', delay: '미루다', admit: '인정하다', risk: '무릅쓰다', resist: '참다' };
const NAME_KO = new Set(Object.values(NAME).filter(v => !/^(파리|런던|도쿄|서울|보스턴|중국|일본|한국|미국|프랑스|독일|영국|호주|캐나다|이탈리아|스페인|러시아|인도|유럽|아시아|아프리카|시카고|베이징|오사카|교토|부산|로마|베를린|마드리드)$/.test(v)));
const GER_V = { switch: '전환하다', list: '나열하다', group: '묶다', format: '포맷하다', filter: '필터링하다', copy: '복사하다', search: '검색하다', burn: '굽다', pack: '압축하다', transfer: '전송하다', resize: '크기 조정하다', mount: '마운트하다', backup: '백업하다', query: '조회하다', move: '이동하다', play: '재생하다', write: '기록하다', read: '읽다', print: '인쇄하다', talk: '통신하다', save: '저장하다', load: '불러오다', reload: '다시 불러오다', browse: '탐색하다', process: '처리하다', parse: '분석하다' };
function shouldQFix(text, out) { if (typeof out !== 'string' || !/^Shouldn't\b|^Should\b.*\bnot\b/i.test(text.trim())) return out; return out.replace(/야 안 하니\?$/, '야 하지 않니?').replace(/야 안 해\?$/, '야 하지 않아?').replace(/야 안 해요\?$/, '야 하지 않아요?'); }
const PRINT_PIECE = { 'plain paper': '일반 용지', grayscale: '그레이스케일', 'normal quality': '보통 품질', 'inkjet paper': '잉크젯 용지', color: '컬러', 'black cartr.': '검은색 카트리지', 'color cartr.': '컬러 카트리지', 'coated paper': '코팅 용지', 'high resolution paper': '고해상도 용지', 'transparency film': '투명 필름', letter: '레터', legal: '리갈', draft: '저품질', 'iron-on transfer sheets': '열전사용지', transparencies: '투명', 'professional photo paper': '전문 사진 용지', executive: '규격', 'glossy paper': '매끈한 용지', 'high-gloss paper': '매우 매끈한 용지', 'glossy photo cards': '매끈한 사진 카드', 'high quality': '고품질', 'highest quality': '최고 품질', 'low quality': '낮은 품질', 'photo paper': '사진 용지', a4: 'A4' };
const UNIT_CASE = { kb: 'KB', mb: 'MB', gb: 'GB', tb: 'TB', pb: 'PB', kib: 'KiB', mib: 'MiB', gib: 'GiB', tib: 'TiB', hz: 'Hz', khz: 'kHz', mhz: 'MHz', ghz: 'GHz', ms: 'ms', px: 'px', pt: 'pt', dpi: 'dpi', fps: 'fps', bps: 'bps', kbps: 'kbps', mbps: 'Mbps', gbps: 'Gbps', mah: 'mAh', cm: 'cm', mm: 'mm', km: 'km', kg: 'kg', mg: 'mg', ml: 'ml' };
const UNIT_RE = new RegExp('(?:\\b(up to|at least|more than|less than|fewer than|over|under|about|approximately|around) )?\\b(\\d+(?:[.,]\\d+)?)(\\s?)(' + Object.keys(UNIT_CASE).join('|') + ')\\b(?: (or more|or less|or fewer|or higher|or lower|or above|or below|or later|and up|and above))?', 'gi');
const UNIT_PH = ['Zqxa', 'Zqxe', 'Zqxi', 'Zqxo', 'Zqxu', 'Zqya', 'Zqye', 'Zqyi'];
const UNIT_PRE = { 'up to': '최대 ', 'at least': '최소 ', about: '약 ', approximately: '약 ', around: '약 ' };
const UNIT_POST = { 'or more': ' 이상', 'or higher': ' 이상', 'or above': ' 이상', 'and up': ' 이상', 'and above': ' 이상', 'or later': ' 이상', 'or less': ' 이하', 'or fewer': ' 이하', 'or lower': ' 이하', 'or below': ' 이하' };
function hasJong(ch) { const c = ch.charCodeAt(0) - 0xAC00; return c >= 0 && c <= 11171 && c % 28 !== 0; }
const UNIT_JONG = { px: 'ㄹ', kg: 'ㅁ', mg: 'ㅁ', g: 'ㅁ' };
function fixJosa(str, at) { let b = at; if (str[b - 1] === ')') { const o = str.lastIndexOf('(', b - 1); if (o > 0) { b = o; while (b > 0 && str[b - 1] === ' ') b--; } } while (b > 0 && /[`'"”’\]]/.test(str[b - 1])) b--; const prev = str[b - 1] || ''; let j, rieul; const um = /(?:^|[\d\s])([A-Za-z]{1,4})$/.exec(str.slice(Math.max(0, at - 6), at)); if (um && UNIT_CASE[um[1].toLowerCase()]) { const jj = UNIT_JONG[um[1].toLowerCase()]; j = !!jj; rieul = jj === 'ㄹ'; } else if (/[가-힣]/.test(prev)) { j = hasJong(prev); rieul = j && (prev.charCodeAt(0) - 0xAC00) % 28 === 8; } else if (/[0-9]/.test(prev)) { j = /[013678]/.test(prev); rieul = /[178]/.test(prev); } else if (/[A-Za-z]/.test(prev)) { const wd = (/[A-Za-z]+$/.exec(str.slice(0, b)) || [''])[0]; if (/^[A-Z]+$/.test(wd)) { j = /[LMNR]/.test(prev); rieul = /[LR]/.test(prev); } else { j = /(ng|[lmn])$/i.test(wd); rieul = /l$/i.test(wd); } } else if (prev === '%') { j = false; rieul = false; } else return str; const rest = str.slice(at); const m = /^(이|가|은|는|을|를|과|와|으로|로)(?![가-힣])/.exec(rest) || /^(이|가|은|는|을|를|과|와|으로|로)/.exec(rest); if (!m) return str; const pick = { 이: j ? '이' : '가', 가: j ? '이' : '가', 은: j ? '은' : '는', 는: j ? '은' : '는', 을: j ? '을' : '를', 를: j ? '을' : '를', 과: j ? '과' : '와', 와: j ? '과' : '와', 으로: j && !rieul ? '으로' : '로', 로: j && !rieul ? '으로' : '로' }[m[1]]; if (m[1] === '이' && /^이(다|며|고|지|면|었|라)/.test(rest)) return j ? str : str.slice(0, at) + rest.slice(1); return str.slice(0, at) + pick + rest.slice(m[1].length); }
const LABEL_KO = { note: '참고', notes: '참고', warning: '경고', error: '오류', tip: '팁', tips: '팁', caution: '주의', important: '중요', example: '예', examples: '예', step: '단계', table: '표', figure: '그림', fig: '그림', name: '이름', result: '결과', results: '결과', summary: '요약', source: '출처', sources: '출처', input: '입력', output: '출력', usage: '사용법', description: '설명', status: '상태', date: '날짜', version: '버전', author: '작성자', authors: '작성자', title: '제목', type: '유형', default: '기본값', total: '합계', question: '질문', answer: '답', reason: '이유', solution: '해결', problem: '문제', cause: '원인', fix: '수정', update: '업데이트', page: '쪽', chapter: '장', section: '절', part: '부', size: '크기', location: '위치', path: '경로', file: '파일', email: '이메일', phone: '전화', address: '주소', time: '시간', duration: '길이', category: '분류', tags: '태그', price: '가격', language: '언어', format: '형식', mode: '모드', level: '수준', failed: '실패', success: '성공', done: '완료', info: '정보', debug: '디버그', fatal: '치명적 오류', hint: '힌트', remember: '기억할 것', update: '업데이트', definition: '정의', goal: '목표', goals: '목표', requirements: '요구 사항', prerequisites: '사전 준비', ingredients: '재료', instructions: '안내', see: '참고', 'see also': '함께 보기', 'for example': '예를 들어', 'in short': '요약하면', 'last updated': '마지막 업데이트', 'note that': '참고' };
function labelKo(lab, style) {
  const l = lab.trim(), lo = l.toLowerCase();
  if (LABEL_KO[lo]) return LABEL_KO[lo];
  const nm = /^([A-Za-z]+) (\d+(?:\.\d+)*[a-z]?)$/.exec(l);
  if (nm && LABEL_KO[nm[1].toLowerCase()]) { const k = LABEL_KO[nm[1].toLowerCase()]; return k === '단계' ? nm[2] + '단계' : k === '장' ? nm[2] + '장' : k + ' ' + nm[2]; }
  const sv = SENT_TECH, sf = FORCE_TECH; FORCE_TECH = true; let r; try { r = translate(l, { style: 'plain' }); } finally { SENT_TECH = sv; FORCE_TECH = sf; }
  return r ? r.replace(/[.]$/, '') : null;
}
function colonSplit(text, style) {
  const m = /^\s*([A-Za-z][A-Za-z0-9'&/ -]{0,30}?):\s+(\S.*)$/s.exec(text);
  if (!m || m[1].trim().split(/\s+/).length > 4 || /^(https?|ftp|mailto|file)$/i.test(m[1])) return null;
  const L = labelKo(m[1], style); if (!L || /[a-z]{3,}/.test(L.replace(/[A-Z][A-Za-z0-9]*/g, '')) && !LABEL_KO[m[1].toLowerCase()]) return null;
  const R = /^(true|false|null|undefined|none|nil|yes|no|on|off|\d+(?:\.\d+)?|"[^"]*"|'[^']*'|`[^`]*`)([.,]?)$/i.test(m[2].trim()) && !/^(yes|no|on|off|none)$/i.test(m[2].trim()) ? m[2].trim() : translate(m[2], { style }); if (R == null || R === '') return null;
  return L + ': ' + R;
}
const SND_KO = { laughing: '웃음', laughs: '웃음', laughter: '웃음', chuckles: '킥킥 웃음', chuckling: '킥킥 웃음', giggles: '킥킥 웃음', sighs: '한숨', sighing: '한숨', crying: '울음', cries: '울음', sobbing: '흐느낌', sobs: '흐느낌', screaming: '비명', screams: '비명', gasps: '헉', gasping: '헉', groans: '신음', groaning: '신음', moans: '신음', coughing: '기침', coughs: '기침', sneezes: '재채기', panting: '헐떡임', grunts: '끙', whispering: '속삭임', whispers: '속삭임', shouting: '고함', yelling: '고함', music: '음악', 'music playing': '음악이 흐른다', applause: '박수', cheering: '환호', 'phone rings': '전화벨', 'phone ringing': '전화벨', 'door opens': '문 열리는 소리', 'door closes': '문 닫히는 소리', 'door creaks': '문 삐걱거리는 소리', knocking: '노크 소리', 'knock on door': '노크 소리', footsteps: '발소리', 'dog barking': '개 짖는 소리', 'birds chirping': '새 지저귀는 소리', thunder: '천둥', 'indistinct chatter': '웅성거림', chattering: '웅성거림', silence: '침묵', 'in english': '영어로', 'in korean': '한국어로', 'on phone': '전화로', 'over phone': '전화로', 'on radio': '무전', continues: '계속', 'clears throat': '헛기침', 'speaking foreign language': '외국어', sniffles: '훌쩍임', sniffs: '훌쩍임', 'theme music playing': '주제곡이 흐른다', 'upbeat music playing': '경쾌한 음악이 흐른다', 'tense music playing': '긴장감 있는 음악이 흐른다', 'soft music playing': '잔잔한 음악이 흐른다', explosion: '폭발음', gunshot: '총성', gunshots: '총성', 'siren wailing': '사이렌 소리', 'engine starts': '시동 거는 소리', 'horn honks': '경적 소리' };
const SAY_V = { said: ['말했다', '말했어', '말했어요'], says: ['말한다', '말해', '말해요'], asked: ['물었다', '물었어', '물었어요'], asks: ['묻는다', '물어', '물어요'], replied: ['대답했다', '대답했어', '대답했어요'], answered: ['대답했다', '대답했어', '대답했어요'], whispered: ['속삭였다', '속삭였어', '속삭였어요'], shouted: ['소리쳤다', '소리쳤어', '소리쳤어요'], yelled: ['소리쳤다', '소리쳤어', '소리쳤어요'], cried: ['외쳤다', '외쳤어', '외쳤어요'], added: ['덧붙였다', '덧붙였어', '덧붙였어요'], explained: ['설명했다', '설명했어', '설명했어요'] };
const SAY_S = { he: '그가', she: '그녀가', i: '내가', we: '우리가', they: '그들이', you: '네가' };
function quoteSay(text, style) {
  const st = STYLE[style] ?? 0; const t = text.trim();
  let m = /^["“](.+?)[,.!?]?["”],? (he|she|i|we|they|you|[A-Z][a-z]+) (said|says|asked|asks|replied|answered|whispered|shouted|yelled|cried|added|explained)\.$/i.exec(t);
  let q, subj, v;
  if (m) { const pq = /([!?])["”]/.exec(t); q = m[1] + (pq ? pq[1] : ''); subj = m[2]; v = m[3]; }
  else { m = /^(he|she|i|we|they|you|[A-Z][a-z]+) (said|says|asked|asks|replied|answered|whispered|shouted|yelled|cried|added|explained),? ["“](.+?)["”]\.?$/i.exec(t); if (!m) return null; subj = m[1]; v = m[2]; q = m[3]; }
  if (!SAY_V[v.toLowerCase()]) return null;
  let s0 = SAY_S[subj.toLowerCase()];
  if (!s0) { const n = translate(subj, { style: 'plain' }); if (!n || /[A-Za-z]/.test(n)) return null; const c = n.charCodeAt(n.length - 1) - 0xAC00; s0 = n + (c >= 0 && c % 28 ? '이' : '가'); }
  let qk = translate(/[.!?]$/.test(q) ? q : q + '.', { style }); if (!qk || /[a-z]{3,}/.test(qk.replace(/[A-Z][A-Za-z0-9]*/g, ''))) return null;
  qk = qk.replace(/[.]$/, '');
  return `${s0} "${qk}"라고 ${SAY_V[v.toLowerCase()][st]}${st === 0 ? '.' : ''}`;
}
function unitWrap(text, style, up) {
  if (/(?<![\d.,])\d{1,3}(?:,\d{3})+(?![\d,])/.test(text)) { const nums = []; const t0 = text.replace(/(?<![\d.,])\d{1,3}(?:,\d{3})+(?![\d,])/g, m0 => { nums.push(m0); return m0.replace(/,/g, ''); }); let r = translate(t0, { style }); for (const n of nums) r = r.replace(n.replace(/,/g, ''), n); return r; }
  const reps = []; let k = 0; const LOW = !up && text === text.toLowerCase(); const PH = LOW ? UNIT_PH.map(x => x.toLowerCase()) : UNIT_PH;
  const t2a = text.replace(UNIT_RE, (m0, pre, n, sp, u, post) => { if (k >= UNIT_PH.length) return m0; if (pre && /^(over|under|less than|fewer than)$/i.test(pre)) return m0; let q = n + sp + UNIT_CASE[u.toLowerCase()]; if (pre && /^more than$/i.test(pre)) q += ' 이상'; else if (pre) q = UNIT_PRE[pre.toLowerCase()] + q; if (post) q += UNIT_POST[post.toLowerCase()]; const ph = PH[k++]; reps.push([ph, q]); return ph; });
  const ph2 = q => { if (k >= UNIT_PH.length) return null; const ph = PH[k++]; reps.push([ph, q]); return ph; };
  const inner = x => { const se = /^(?:see|cf\.?) (.+)$/i.exec(x); if (se) { const r2 = translate(se[1], { style: 'plain' }); return r2 && !/[a-z]{3,}/.test(r2.replace(/[A-Z][A-Za-z0-9]*/g, '')) ? r2.replace(/[.]$/, '') + ' 참고' : null; } const sv = SENT_TECH, sf = FORCE_TECH; FORCE_TECH = true; let r; try { r = translate(x, { style: 'plain' }); } finally { SENT_TECH = sv; FORCE_TECH = sf; } return r && !/[a-z]{3,}/.test(r.replace(/[A-Z][A-Za-z0-9]*/g, '').replace(/\b(true|false|null|undefined|nil)\b/g, '')) ? r.replace(/[.]$/, '') : null; };
  let t2v = t2a.replace(/`[^`]+`/g, m0 => ph2(m0) || m0);
  t2v = t2v.replace(/\b[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+\([^()]*\)|\b[A-Za-z_$][\w$]*\([^()]*\)(?=[\s.,;:!?]|$)/g, m0 => /^[a-z]+\(\)$/.test(m0) || /[A-Z._$]|\(\S/.test(m0) || /\(\)$/.test(m0) ? (ph2(m0) || m0) : m0);
  t2v = t2v.replace(/(?<![\w.\/-])[\w-]+(?:\.[\w-]+)*\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|py|java|kt|kts|yml|yaml|xml|html|css|scss|db|txt|sh|go|rs|rb|php|cpp|hpp|swift|toml|ini|cfg|conf|lock|gradle|sql|csv|env|log|pdf|png|jpg|svg|zip|tar|gz)\b/g, m0 => ph2(m0) || m0);
  t2v = t2v.replace(/\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0|[a-z0-9-]+(?:\.[a-z0-9-]+)+):\d{2,5}(?:\/[\w.\/-]*)?/g, m0 => ph2(m0) || m0);
  t2v = t2v.replace(/\b[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+\b|\b[a-z]+(?:[A-Z][a-z0-9]+)+\b/g, m0 => /^(JavaScript|TypeScript|GitHub|GitLab|YouTube|WordPress|PowerShell|PostgreSQL|MySQL|MongoDB|iPhone|iPad|macOS|iOS|LinkedIn|PayPal|WhatsApp|McDonald|McCartney|MacBook)$/.test(m0) ? m0 : (ph2(m0) || m0));
  t2v = t2v.replace(/\b(Spring Boot|Spring|Excel|PowerPoint|Photoshop|Illustrator|Chrome|Firefox|Safari|Xcode|IntelliJ|VS Code|Visual Studio|Gradle|Maven|Docker|Kubernetes|React|Vue|Angular|Django|Flask|Rails|Express|NestJS|Nest|Kotlin|Swift|Rust|Redis|Kafka|Nginx|Jenkins|Terraform|Webpack|Vite|Next\.js|Nuxt|Svelte|Laravel|Electron|Flutter|Jest|Mocha|Babel|ESLint|Prettier|Homebrew|Postman|Slack|Jira|Notion|Figma|Datadog|Sentry|Vercel|Netlify|Heroku|AWS|Azure|GCP)\b(?! (?:season|flower|water|roll|break|cleaning|street|road)\b)/g, (m0, n, off, all) => { const before = all.slice(0, off); if (n === 'Spring' && !/\b(boot|framework|java|kotlin|bean|mvc|app|application|security|data)\b/i.test(all) && !/^\s*$/.test(before) === false) return m0; return ph2(n) || m0; });
  t2v = t2v.replace(/\b(?:an? )?([1-5]\d\d) (error|status code|status|response|code|page|redirect)s?\b/gi, (m0, n, w) => ph2(n + ' ' + { error: '오류', 'status code': '상태 코드', status: '상태', response: '응답', code: '코드', page: '페이지', redirect: '리디렉션' }[w.toLowerCase()]) || m0);
  t2v = t2v.replace(/\b(error|status code|status|HTTP) ([1-5]\d\d)\b/gi, (m0, w, n) => ph2(({ error: '오류', 'status code': '상태 코드', status: '상태', http: 'HTTP' }[w.toLowerCase()]) + ' ' + n) || m0);
  t2v = t2v.replace(/(?<![\w.])(v?\d+(?:\.\d+)*)(?:\+|(?: or (?:later|higher|above|newer|greater)))(?=[\s.,;:!?)]|$)/gi, (m0, n) => ph2(n + ' 이상') || m0);
  t2v = t2v.replace(/\b(Windows|macOS|MacOS|OS X|iOS|iPadOS|watchOS|tvOS|Linux|Android|Ubuntu|Debian|Fedora|CentOS|FreeBSD|ChromeOS|Chrome OS)\b(?: (\d+(?:\.\d+)*|XP|Vista|Server(?: \d{4})?))?/g, (m0, n, v) => ph2(({ Linux: '리눅스', Android: '안드로이드', Ubuntu: '우분투', Debian: '데비안', Fedora: '페도라' }[n] || n) + (v ? ' ' + v : '')) || m0);
  t2v = t2v.replace(/\b(Mr|Mrs|Ms|Miss|Dr|Prof|Mx)\.? ([A-Z][a-z]+(?:-[A-Z][a-z]+)?)\b/g, (m0, h, n) => { const nk = translate(n, { style: 'plain' }); if (!nk || /[A-Za-z]/.test(nk)) return m0; return ph2(nk.replace(/[.]$/, '') + ' ' + ({ Dr: '박사', Prof: '교수' }[h] || '씨')) || m0; });
  t2v = t2v.replace(/\b(?:https?|ftp):\/\/[^\s<>"]+?(?=[.,;:!?)]*(?:\s|$))/gi, m0 => ph2(m0) || m0);
  t2v = t2v.replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, m0 => ph2(m0) || m0);
  t2v = t2v.replace(/(?<![\w])(?:~|\.{1,2})?\/[\w.\-~]+(?:\/[\w.\-~]*)*|\b[A-Z]:\\[\w.\\ -]*\w/g, m0 => { const tl = (/[.,]+$/.exec(m0) || [''])[0]; const c = m0.slice(0, m0.length - tl.length); return /\//.test(c) && c.length > 2 ? ((ph2(c) || c) + tl) : m0; });
  t2v = t2v.replace(/\b(?:Ctrl|Control|Alt|Shift|Cmd|Command|Option|Opt|Win|Super|Meta|Fn)(?:\s?\+\s?(?:Ctrl|Control|Alt|Shift|Cmd|Command|Option|Win|Super|Meta|Fn|F\d{1,2}|Enter|Return|Esc|Escape|Tab|Space|Delete|Del|Backspace|Home|End|PgUp|PgDn|Up|Down|Left|Right|[A-Za-z0-9]|[-=\[\];',./`]))+/gi, m0 => ph2(m0.replace(/\b(ctrl|alt|shift|cmd|win|fn)\b/gi, w => w[0].toUpperCase() + w.slice(1).toLowerCase()).replace(/\+([a-z])$/i, (m, c) => '+' + c.toUpperCase())) || m0);
  t2v = t2v.replace(/\b([A-Z][\w]*(?: [A-Z&][\w]*)*)((?: (?:>|→|›) [A-Z][\w]*(?: [A-Z&][\w]*)*)+)/g, m0 => { const segs = m0.split(/ (?:>|→|›) /); const ko = segs.map(x => LABEL_KO[x.toLowerCase()] || inner(x)); if (!ko.every(Boolean)) return m0; return ph2(ko.join(' > ')) || m0; });
  t2v = t2v.replace(/(["“])([A-Z][\w' -]{0,30})(["”])/g, (m0, a, w, b) => { const ko = LABEL_KO[w.toLowerCase()] || inner(w); return ko ? (ph2('"' + ko + '"') || m0) : m0; });
  let tailParen = '';
  { const em = /^(.*\S) \(([^()]{1,60})\)([.!?]?)$/s.exec(t2v); if (em && !/^\d/.test(em[2]) && em[2].split(/\s+/).length <= 6) { const rp = reps.find(([ph]) => ph === em[2]); const ko = rp ? rp[1] : inner(em[2]); if (ko) { tailParen = ' (' + ko + ')'; if (rp) reps.splice(reps.indexOf(rp), 1); t2v = em[1] + em[3]; } } }
  t2v = t2v.replace(/(?<=([A-Za-z]+)) \(([^()]{1,60})\)(?=[\s.,;:!?]|$)/g, (m0, pw, w) => { if (/^\d/.test(w) || w.split(/\s+/).length > 6) return m0; const lw = pw.toLowerCase(); const isN = NOUN[lw] || TECH_NOUN[lw] || CAPS.has(lw) || /^[A-Z]/.test(pw) || /(tion|ment|ness|ity|er|or|ings?)$/.test(lw) && !VERB[lw]; if (!isN) return m0; const rp = reps.find(([ph]) => ph === w); const ko = rp ? rp[1] : inner(w); return ko ? (ph2('(' + ko + ')') ? ' ' + PH[k - 1] : m0) : m0; });
  const t2aa = t2v;
  const MON = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12, jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
  let t2x = t2aa.replace(/\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})\b/gi, (m0, mo, d, y) => ph2(`${y}년 ${MON[mo.toLowerCase()]}월 ${+d}일`) || m0);
  t2x = t2x.replace(/\b(\d{1,2}) (January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})\b/gi, (m0, d, mo, y) => ph2(`${y}년 ${MON[mo.toLowerCase()]}월 ${+d}일`) || m0);
  t2x = t2x.replace(/(?<![\w.\/-])\d+(?:[-\/]\d+)+(?![\w\/-])/g, m0 => ph2(m0) || m0);
  const ORD_N = { century: '세기', centuries: '세기', place: '위', floor: '층', edition: '판', anniversary: '주년', grade: '학년', birthday: '번째 생일', generation: '세대', time: '번째', times: '번째', attempt: '번째 시도', try: '번째 시도' };
  t2x = t2x.replace(/\b(\d+)(?:st|nd|rd|th) ([a-z]+)\b/gi, (m0, n, w) => ORD_N[w.toLowerCase()] ? (ph2(n + ORD_N[w.toLowerCase()]) || m0) : (ph2(n + '번째') ? `${PH[k - 1]} ${w}` : m0));
  let t2b = t2x.replace(/(?<![\w.])(\d+(?:\.\d+)?)\s?%/g, m0 => ph2(m0) || m0);
  t2b = t2b.replace(/(?<![\w.])v?\d+(?:\.\d+){1,3}(?![\w.]*\d)(?=$|[\s,;:!?)]|\.(?:\s|$))/gi, m0 => ph2(m0) || m0);
  t2b = t2b.replace(/(?<![\w.-])(?![Zz]q[xy][aeiou]\b)[A-Za-z][A-Za-z_]*\d[A-Za-z0-9_]*(?![\w-])/g, m0 => ph2(CASE_FIX[m0.toLowerCase()] && m0 === m0.toLowerCase() ? CASE_FIX[m0.toLowerCase()] : m0) || m0);
  const t2 = t2b;
  if (!reps.length && !tailParen) return null;
  { const dn = /^([Zz]q[xy][aeiou]) (complete|completed|done|finished|remaining|left|used)$/i.exec(t2.trim()); if (dn && reps.length === 1) return reps[0][1] + ' ' + ({ remaining: '남음', left: '남음', used: '사용됨' }[dn[2].toLowerCase()] || '완료'); }
  const fin = tt => { const r = reps.length ? unitFin(tt, reps, style) : translate(tt, { style }); if (r == null && LOW) return unitWrap(text, style, true); if (r == null) return null; return tailParen ? r.replace(/([.!?]?)$/, tailParen + '$1') : r; };
  const t3 = t2.replace(/\b([Zz]q[xy][aeiou]) of (?:the |free )?(memory|ram|disk space|storage|space|data|video memory|swap|disk|cache)\b/gi, (m0, ph, n) => n + ' ' + ph);
  if (t3 !== t2) return fin(t3);
  if (/^(?:[Zz]q[xy][aeiou][\s,/]*)+[.!?]?$/.test(t2.trim())) { let o = t2.trim(); for (const [ph, q] of reps) o = o.replace(ph, q); return o; }
  return fin(t2);
}
function unitFin(t2, reps, style) {
  const techy = reps.some(([, q]) => /^`|:\/\/|@|\/|\+|^[A-Za-z]+\d|\d\.\d/.test(q)); const sf = FORCE_TECH; if (techy) FORCE_TECH = true; let r; try { r = translate(t2, { style }); } finally { FORCE_TECH = sf; }
  for (const [ph, q] of reps) { let i = r.indexOf(ph); if (i < 0) i = r.toLowerCase().indexOf(ph.toLowerCase()); if (i < 0) return null; r = r.slice(0, i) + q + r.slice(i + ph.length); r = fixJosa(r, i + q.length); }
  return r;
}
let GUARD = 0;
export function translate(text, opts = {}) {
  if (typeof text === 'string' && !markDepth && !opts.noMs) { const rc = /^([A-Za-z][a-z]+(?: [a-z]+)?) (who|that|which) ([a-z][a-z ]{2,50})$/.exec(text.trim()); if (rc && !/^(?:I|you|he|she|it|we|they|this|that|there)$/i.test(rc[1])) { const pl = /s$/.test(rc[1]) || /^people$/i.test(rc[1]); const o = translate(`The ${rc[1].toLowerCase()} ${rc[2]} ${rc[3]} ${pl ? 'are' : 'is'} here.`, { style: 'plain', noMs: true }); const m = typeof o === 'string' && /^(.+?)(?:은|는) 여기 있다\.$/.exec(o); if (m && m[1].split(/\s+/).length >= 2 && !/[a-z]{3,}/.test(m[1].replace(/[A-Z][A-Za-z0-9]*/g, '')) && !/^그 /.test(m[1])) return m[1]; } }
  if (typeof text === 'string' && !markDepth) { const cb = /^can() be ([a-z]{3,}ed)$/i.exec(text.trim()); if (cb && !markDepth) { const g = cb[2].toLowerCase(); const lm = [g.replace(/ed$/, ''), g.replace(/d$/, ''), g.replace(/(.)\1ed$/, '$1'), g.replace(/ied$/, 'y'), g.replace(/ped$/, 'p')].find(y => TECH_VERB[y] || VERB[y] || WIKI.d[y]?.v); if (lm) { const sf = FORCE_TECH; FORCE_TECH = true; let v; try { v = translate(lm, { style: 'plain' }); } finally { FORCE_TECH = sf; } v = typeof v === 'string' ? v.replace(/(하세요|하기)$/, '') : ''; if (/^[가-힣]+(?: [가-힣]+)?$/.test(v) && !/[다요]$/.test(v)) return `${v} ${cb[1] ? '불가' : '가능'}`; } } }
  if (typeof text === 'string' && !markDepth) { const nd = /^needs (more )?([a-z][a-z ]{1,30})$/i.exec(text.trim()); if (nd) { const sf = FORCE_TECH; FORCE_TECH = true; let n; try { n = translate(nd[2], { style: 'plain' }); } finally { FORCE_TECH = sf; } if (typeof n === 'string' && /^[가-힣A-Za-z0-9 ]+$/.test(n) && !/[a-z]{3,}/.test(n.replace(/[A-Z][A-Za-z0-9]*/g, '')) && !/(하세요|한다|하다|했다)$/.test(n)) return `${n}${nd[1] ? ' 더' : ''} 필요`; } }
  if (typeof text === 'string' && !markDepth) { const tl = /^(?:Please )?[Tt]ell (him|her|them|me|us|[A-Z][a-z]+) ((?:I|you|he|she|we|they|it)\b.{3,60}?)([.!]?)$/.exec(text.trim()); if (tl) { const who = { him: '그', her: '그녀', them: '그들', me: '나', us: '우리' }[tl[1]] || translate(tl[1], { style: 'plain' }); const cl = translate(tl[2] + '.', { style: 'plain', noMs: true }); if (who && typeof cl === 'string' && /다\.$/.test(cl) && !/[a-z]{3,}/.test(cl.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const body = cl.replace(/\.$/, '').replace(/^(?:나|내)는 /, '내가 ').replace(/^(?:너|네)는 /, '네가 ').replace(/^(그|그녀|그들|우리)는 /, (m0, x) => x + '가 ').replace(/^(\S+[가-힣])(은|는) /, (m0, x, j) => x + (j === '은' ? '이 ' : '가 ')); return `${who.replace(/\.$/, '')}에게 ${body}고 전해${opts.style === 'casual' ? ' 줘' : opts.style === 'polite' ? ' 주세요' : '라'}${tl[3] || '.'}`; } } }
  if (typeof text === 'string' && !markDepth) { const ag = /^(\d+ )?(seconds?|minutes?|hours?|days?|weeks?|months?|years?) ago$/i.exec(text.trim()); if (ag) { const u = { second: '초', minute: '분', hour: '시간', day: '일', week: '주', month: '개월', year: '년' }[ag[2].toLowerCase().replace(/s$/, '')]; return `${ag[1] ? ag[1].trim() : ''}${u} 전`; } }
  if (typeof text === 'string' && !markDepth) { const ry = /^(retry|redo|undo|cancel) ([a-z]+(?: [a-z]+)?)$/i.exec(text.trim()); if (ry && /^retry$/i.test(ry[1])) { const sf = FORCE_TECH; FORCE_TECH = true; let n; try { n = translate(ry[2].toLowerCase(), { style: 'plain' }); } finally { FORCE_TECH = sf; } if (typeof n === 'string' && /^[가-힣 ]+$/.test(n) && !/(하세요|한다|해라|하다)$/.test(n)) return `${n} 재시도`; }
    const ty = /^(type|kind|types|kinds) of ([a-z]+(?: [a-z]+)?)$/i.exec(text.trim()); if (ty) { const sf = FORCE_TECH; FORCE_TECH = true; let n; try { n = translate(ty[2].toLowerCase(), { style: 'plain' }); } finally { FORCE_TECH = sf; } if (typeof n === 'string' && /^[가-힣 ]+$/.test(n) && !/(하세요|한다|해라|하다|을|를|이|가)$/.test(n)) return `${n} ${/^kind/i.test(ty[1]) ? '종류' : '유형'}`; } }
  if (typeof text === 'string' && /^top priority$/i.test(text.trim())) return '최우선 순위';
  if (typeof text === 'string' && !markDepth) { const lg = /^(?:(?:you are|you're|you have been|you've been) )?(?:now )?(?:successfully )?logged (in|out)(?: successfully)?([.!]?)$/i.exec(text.trim()); if (lg) { const k = lg[1].toLowerCase() === 'in' ? '로그인' : '로그아웃'; if (!lg[2]) return `${k}됨`; const st = STYLE[opts.style || 'plain'] ?? 0; return k + ['되었다.', '됐어.', '되었습니다.'][st]; } const wc = /^when (complete|completed|done|finished|ready)$/i.exec(text.trim()); if (wc) return { complete: '완료되면', completed: '완료되면', done: '완료되면', finished: '완료되면', ready: '준비되면' }[wc[1].toLowerCase()]; const ub = /^(uploaded|created|edited|written|posted|added|modified|updated|maintained|developed|published|translated|reviewed|approved|reported|submitted|requested|started|sent|owned) by$/i.exec(text.trim()); if (ub) return { uploaded: '업로드한 사람', created: '만든 사람', edited: '편집한 사람', written: '작성자', posted: '게시한 사람', added: '추가한 사람', modified: '수정한 사람', updated: '업데이트한 사람', maintained: '관리자', developed: '개발자', published: '게시한 사람', translated: '번역자', reviewed: '검토자', approved: '승인자', reported: '신고자', submitted: '제출자', requested: '요청자', started: '시작한 사람', sent: '보낸 사람', owned: '소유자' }[ub[1].toLowerCase()]; }
  if (typeof text === 'string' && !markDepth) { const la = /^(?:([a-z]+) )?last (active|seen|edited|modified|updated|login|logged in|logged on|visit|visited|online|used|changed|accessed|run|synced|saved|activity|write|sign in|signed in)(?: (?:at|on))?$/.exec(text.trim()); if (la) { const L = { active: '활동', seen: '접속', edited: '편집', modified: '수정', updated: '업데이트', login: '로그인', 'logged in': '로그인', 'logged on': '로그인', visit: '방문', visited: '방문', online: '접속', used: '사용', changed: '변경', accessed: '접근', run: '실행', synced: '동기화', saved: '저장', activity: '활동', write: '쓰기', 'sign in': '로그인', 'signed in': '로그인' }[la[2]]; const N = la[1] ? (TECH_NOUN[la[1]] || nounKo(la[1])) : ''; if (L && N !== null && N !== undefined && /^[가-힣 ]*$/.test(N)) return `${N ? N + ' ' : ''}마지막 ${L}`; } const ce = /^(collapsed|expanded)$/i.exec(text.trim()); if (ce) return ce[1].toLowerCase() === 'collapsed' ? '접힘' : '펼쳐짐'; const vt = /^([a-z]+) (this|these) ([a-z]+(?: [a-z]+)?)$/.exec(text.trim()); if (vt && TECH_VERB[vt[1]] && /^[가-힣 ]+하다$/.test(TECH_VERB[vt[1]]) && !/^(be|have|do|get|make|take|give|see|look|like|love|try|use|need|want|keep|let|put|set)$/.test(vt[1])) { const sfS = FORCE_TECH; FORCE_TECH = true; let n; try { n = translate(vt[3], { style: 'plain' }); } finally { FORCE_TECH = sfS; } if (n && /^[가-힣A-Z0-9 ]+$/.test(n) && !/(다|요|해|라|기)$/.test(n)) return `이 ${n} ${TECH_VERB[vt[1]].slice(0, -2)}`; } }
  if (typeof text === 'string' && !markDepth) { const ov = /^([a-z]+(?: [a-z]+)?) over (ssl|tls|https|http|ssh|vpn|tor|wifi|wi-fi|ethernet|usb|bluetooth|ipv4|ipv6|ftp|sftp|lan|wan|the network|the internet|internet)$/i.exec(text.trim()); if (ov) { const r1 = translate(`${ov[1]} via ${ov[2]}`, { style: opts.style || 'plain' }); if (r1 && /통해/.test(r1)) return r1; } const au = /^(add|edit|view|show|delete|remove|create|open|enable|disable|install|configure|update|import|export|use) ([a-z][a-z0-9]*(?: [a-z][a-z0-9]*){1,2})$/.exec(text.trim()); if (au && au[2].split(' ').every(x => unkWord(x) || ACRS_RE.test(x))) { const v = { add: '추가', edit: '편집', view: '보기', show: '표시', delete: '삭제', remove: '제거', create: '만들기', open: '열기', enable: '활성화', disable: '비활성화', install: '설치', configure: '설정', update: '업데이트', import: '가져오기', export: '내보내기', use: '사용' }[au[1]]; return `${au[2]} ${v}`; } }
  if (typeof text === 'string' && !markDepth) { const rn = /^rename ([a-z]+(?: [a-z]+)?)$/.exec(text.trim()); if (rn) { const sfS = FORCE_TECH; FORCE_TECH = true; let n; try { n = translate(rn[1], { style: 'plain' }); } finally { FORCE_TECH = sfS; } if (n && /^[가-힣A-Z0-9 ]+$/.test(n) && !/(다|요|해|라|기)$/.test(n)) return `${n} 이름 바꾸기`; } const rm = /^([a-z]+(?: [a-z]+)?) remaining$/.exec(text.trim()); if (rm) { const sfS = FORCE_TECH; FORCE_TECH = true; let n; try { n = translate(rm[1], { style: 'plain' }); } finally { FORCE_TECH = sfS; } if (n && /^[가-힣A-Z0-9 ]+$/.test(n) && !/(다|요|해|라|기)$/.test(n)) return `남은 ${n}`; } const ng = /^([a-z]+) ([a-z]{3,})ing$/.exec(text.trim()); if (ng && !/^(is|are|was|were|be|been|keep|stop|start|finish|now|still|not|start|begin)$/.test(ng[1]) && (TECH_NOUN[ng[1]] || nounKo(ng[1])) && !VERB[ng[1]] && !TECH_VERB[ng[1]] && !ADJ[ng[1]] && !TECH_NOUN[ng[2] + 'ing'] && !nounKo(ng[2] + 'ing') && !WIKI.d[ng[2] + 'ing'] && !/^(people|person|persons|users?|men|man|women|woman|children|child|kids?|boys?|girls?|students?|members?|players?|friends?|animals?|dogs?|cats?|birds?|editors?|admins?|visitors?|customers?|guests?|readers?|viewers?|employees?|workers?|teachers?|babies|baby|someone|anyone|everyone|nobody)$/.test(ng[1])) { const g = ng[2]; const vk = x => TECH_VERB[x] || VERB[x]?.b || (WIKI.d[x]?.v || []).find(y => /^[가-힣]+다$/.test(y)); const b = [g, g + 'e', g.replace(/(.)\1$/, '$1')].find(x => vk(x) && /^[가-힣 ]+다$/.test(vk(x))); if (b) { const tv = vk(b); const N = TECH_NOUN[ng[1]] || nounKo(ng[1]); if (/^[가-힣 ]+$/.test(N)) return `${N} ${/하다$/.test(tv) ? tv.slice(0, -2) : tv.slice(0, -1) + '기'}`; } } }
  if (typeof text === 'string' && !markDepth) { const mda = /^marked (as .+)$/i.exec(text.trim()); if (mda && text === text.toLowerCase()) { const r1 = translate('mark ' + mda[1], { style: 'plain' }); if (r1 && /^[가-힣A-Z0-9 ]+ 표시$/.test(r1)) return r1 + '됨'; } const av = /^([a-z]+ly) ([a-z]+)$/.exec(text.trim()); if (av && !/^(only|early|daily|weekly|monthly|yearly|hourly|family|reply|apply|supply|fly|rely|ally|holy|silly|ugly|lonely|lovely|friendly|likely|unlikely)$/.test(av[1])) { const ak = (typeof ADV[av[1]] === 'string' ? ADV[av[1]] : null) || { randomly: '무작위로', automatically: '자동으로', manually: '수동으로', quickly: '빠르게', permanently: '영구적으로', temporarily: '임시로', globally: '전역으로', locally: '로컬에서', recursively: '재귀적으로', silently: '조용히', safely: '안전하게', securely: '안전하게', anonymously: '익명으로', publicly: '공개적으로', privately: '비공개로', directly: '바로', immediately: '즉시', partially: '부분적으로', completely: '완전히', fully: '완전히', randomly: '무작위로' }[av[1]]; const tv = TECH_VERB[av[2]] || (VERB[av[2]]?.b && /[가-힣]{2}하다$/.test(VERB[av[2]].b) ? VERB[av[2]].b : null); if (ak && /^[가-힣 ]+$/.test(ak) && tv && /^[가-힣 ]+하다$/.test(tv)) return `${ak} ${tv.slice(0, -2)}`; } const ln = /^(?:a )?(large|small|huge|great|big) number of ([a-z]+(?: [a-z]+)?)$/.exec(text.trim()); if (ln) { const sfS = FORCE_TECH; FORCE_TECH = true; let n; try { n = translate(ln[2], { style: 'plain' }); } finally { FORCE_TECH = sfS; } if (n && /^[가-힣A-Z0-9 ]+$/.test(n) && !/(다|요|해|라)$/.test(n)) return `${ln[1] === 'small' ? '적은 수의' : '많은'} ${n}`; } if (/^ask (?:a )?questions?$/i.test(text.trim())) return '질문하기'; if (/^open recent$/i.test(text.trim())) return '최근 항목 열기'; const hv = /^help (translate|improve|test|review|fix|write|edit|build|maintain|moderate|patrol|document|promote|support)$/.exec(text.trim()); if (hv) { const tv = TECH_VERB[hv[1]] || VERB[hv[1]]?.b; if (tv && /[가-힣]하다$/.test(tv)) return `${tv.slice(0, -2)} 돕기`; } }
  if (typeof text === 'string' && !markDepth) { const ud = /^undo (hide|delete|remove|move|merge|block|protect|rename|archive|close|publish|lock|ban|mute|pin|split|revert|approve|reject|hiding|deletion)$/i.exec(text.trim()); if (ud) { const x = ud[1].toLowerCase(); const n = { hiding: '숨기기', deletion: '삭제', hide: '숨기기' }[x] || (x => { const tv = TECH_VERB[x] || VERB[x]?.b; if (!tv || !/^[가-힣 ]+다$/.test(tv)) return null; return /하다$/.test(tv) ? tv.slice(0, -2) : tv.slice(0, -1) + '기'; })(x); if (n) return `${n} 취소`; } const md = /^make an? (donation|decision|choice|purchase|payment|reservation|request|suggestion|backup|copy|comment|report|booking|contribution|transfer|deposit|withdrawal)$/i.exec(text.trim()); if (md) { const n = { donation: '기부', decision: '결정', choice: '선택', purchase: '구매', payment: '결제', reservation: '예약', request: '요청', suggestion: '제안', backup: '백업', copy: '복사', comment: '댓글 작성', report: '신고', booking: '예약', contribution: '기여', transfer: '이체', deposit: '입금', withdrawal: '출금' }[md[1].toLowerCase()]; return /작성$/.test(n) ? n + '하기' : n + '하기'; } const tm = /^([a-z]+(?: [a-z]+)?) (this|last|next) (week|month|year)$/.exec(text.trim()); if (tm && !/^(due|until|till|since|from|by|for|in|during|before|after|starting|ending|expires?|expiring|valid|available|open|closed|every|each|later|earlier|again|once)\b/.test(tm[1]) && !VERB[tm[1].split(' ')[0]] && !TECH_VERB[tm[1].split(' ')[0]]) { const sfS = FORCE_TECH; FORCE_TECH = true; let n; try { n = translate(tm[1], { style: 'plain' }); } finally { FORCE_TECH = sfS; } if (n && /^[가-힣 ]+$/.test(n)) return `${{ this: '이번', last: '지난', next: '다음' }[tm[2]]} ${{ week: '주', month: '달', year: tm[2] === 'this' ? '해' : '해' }[tm[3]]} ${n}`.replace('이번 해', '올해').replace('지난 해', '작년').replace('다음 해', '내년'); } const ba = /^([a-z]{3,}ed) (?:a|an|the) ([a-z]+)$/.exec(text.trim()); if (ba && text === text.toLowerCase()) { const b = [ba[1].replace(/ed$/, ''), ba[1].replace(/d$/, ''), ba[1].replace(/(.)\1ed$/, '$1'), ba[1].replace(/ied$/, 'y')].find(x => (TECH_VERB[x] || VERB[x]?.b) && /[가-힣]하다$/.test(TECH_VERB[x] || VERB[x].b)); const N = TECH_NOUN[ba[2]] || nounKo(ba[2]); if (b && N && /^[가-힣 ]+$/.test(N)) return `${josa(N, J.obj)} ${(TECH_VERB[b] || VERB[b].b).slice(0, -2)}함`; } }
  if (typeof text === 'string' && !markDepth) { const gf = /^([a-z]{3,})ing (failed|complete|completed|successful|succeeded|finished)$/i.exec(text.trim()); if (gf) { const g = gf[1].toLowerCase(); const b = [g, g + 'e', g.replace(/(.)\1$/, '$1')].find(x => TECH_VERB[x] && /^[가-힣 ]+다$/.test(TECH_VERB[x])); if (b) return `${/하다$/.test(TECH_VERB[b]) ? TECH_VERB[b].slice(0, -2) : TECH_VERB[b].slice(0, -1) + '기'} ${/fail/i.test(gf[2]) ? '실패' : '완료'}`; } }
  if (typeof text === 'string' && !markDepth) { const sx = /^(delete|remove|move|copy|export|download|hide|show|restore|archive|merge|approve|reject|tag|untag) selected$/i.exec(text.trim()); if (sx) { const v = translate(sx[1].toLowerCase(), { style: 'plain' }); if (typeof v === 'string' && /^[가-힣 ]+$/.test(v)) return `선택한 항목 ${v}`; }
    if (/^comment (?:this |that |it |the code |the line |lines |line )?out$/i.test(text.trim())) return '주석 처리';
    const en = /^end ([a-z]+(?: [a-z]+)?)$/i.exec(text.trim()); if (en && !/^(of|up|user|users|date|time|point|result|results|game|to|in|on|with|x|y|z|offset|position|index|line|column|row|tag|marker|value|address|range|char|character|node|block|cap|key|page|screen|credits|bracket|state|label|year|month|day|hour|value|values|location|coordinate|coordinates|anchor|frame|timestamp|address)\b/i.test(en[1])) { const n = translate(en[1].toLowerCase(), { style: 'plain' }); if (typeof n === 'string' && /^[가-힣 ]+$/.test(n) && !/(하세요|한다|해라|하다|을|를)$/.test(n)) return `${n} 종료`; } }
  if (typeof text === 'string' && !markDepth) { const ma = /^mark (this |the |all |selected )?([a-z]+(?: [a-z]+)?) as (private|public|spam|favorite|favourite|sticky)$/i.exec(text.trim()); if (ma) { const n = translate(ma[2].toLowerCase(), { style: 'plain' }); if (typeof n === 'string' && /^[가-힣 ]+$/.test(n)) { const det = { 'this ': '이 ', 'the ': '', 'all ': '모든 ', 'selected ': '선택한 ' }[(ma[1] || '').toLowerCase()] || ''; return `${det}${josa(n, J.obj)} ${{ private: '비공개로', public: '공개로', spam: '스팸으로', favorite: '즐겨찾기로', favourite: '즐겨찾기로', sticky: '고정으로' }[ma[3].toLowerCase()]} 표시`; } } }
  if (typeof text === 'string' && !markDepth) { const mk = /^(?:make|set as|mark as) (default|primary|public|private|read-only|visible|hidden|sticky|current|active|inactive|editable)$/i.exec(text.trim()); if (mk) return { default: '기본값으로 설정', primary: '기본으로 설정', public: '공개로 설정', private: '비공개로 설정', 'read-only': '읽기 전용으로 설정', visible: '표시로 설정', hidden: '숨김으로 설정', sticky: '고정으로 설정', current: '현재로 설정', active: '활성으로 설정', inactive: '비활성으로 설정', editable: '편집 가능으로 설정' }[mk[1].toLowerCase()];
    const op = /^opt (out|in)(?: (?:of|to|for|from) (?:the |all |any )?([a-z][a-z -]{1,30}))?$/i.exec(text.trim()); if (op && !(op[1].toLowerCase() === 'in' && op[2])) { const n = op[2] ? translate(op[2], { style: 'plain' }) : ''; if (!op[2] || typeof n === 'string' && /^[가-힣 ]+$/.test(n)) { const nb = n ? n + '에 ' : ''; return op[1].toLowerCase() === 'out' ? `${nb}참여하지 않기` : `${nb}참여하기`; } } }
  if (typeof text === 'string' && !markDepth) { const lg = /^(loading|saving|processing|parsing|rendering|indexing|upload|download|uploading|downloading|sync|syncing|login|logging) (screen|spinner|indicator|bar|time|times|error|errors|message|messages|animation|icon|state|status|progress|speed|failure|issue|issues|problem|problems|options|settings)$/i.exec(text.trim()); if (lg) { const V = { loading: '로딩', saving: '저장', processing: '처리', parsing: '구문 분석', rendering: '렌더링', indexing: '색인', upload: '업로드', uploading: '업로드', download: '다운로드', downloading: '다운로드', sync: '동기화', syncing: '동기화', login: '로그인', logging: '로깅' }[lg[1].toLowerCase()]; const sf = FORCE_TECH; FORCE_TECH = true; let n; try { n = translate(lg[2].toLowerCase(), { style: 'plain' }); } finally { FORCE_TECH = sf; } if (typeof n === 'string' && /^[가-힣 ]+$/.test(n)) return `${V} ${n}`; } }
  if (typeof text === 'string' && !markDepth) { const pb = /^[Pp]owered by ([A-Z][\w.-]*(?: [A-Z][\w.-]*){0,3})$/.exec(text.trim()); if (pb) return `${pb[1]} 제공`; }
  if (typeof text === 'string' && !markDepth) { const se = /^([A-Za-z]{2,}est) ([A-Za-z][A-Za-z-]*(?: [A-Za-z][A-Za-z-]*){0,4})$/.exec(text.trim()); if (se && !/^(?:interest|request|test|forest|harvest|contest|manifest|suggest|digest|guest|honest|modest|protest|latest|best|worst|nest|rest|west|chest|quest|arrest|invest|ingest)$/i.test(se[1])) { const o = translate('the ' + se[1].toLowerCase() + ' ' + se[2], { ...opts, noMs: true }); if (typeof o === 'string' && /^가장 /.test(o) && !/[a-z]{3,}/.test(o.replace(/[A-Z][A-Za-z0-9]*/g, ''))) return o.replace(/^가장 새로운 /, '최신 '); } }
  if (typeof text === 'string' && !markDepth) { const od = /^([a-z][a-z ]{1,25}) of the (day|week|month|year)$/i.exec(text.trim()); if (od) { const n = translate(od[1], { style: 'plain' }); if (typeof n === 'string' && /^[가-힣A-Za-z0-9 ]+$/.test(n) && !/[a-z]{3,}/.test(n.replace(/[A-Z][A-Za-z0-9]*/g, '')) && !/다$/.test(n)) return `${{ day: '오늘', week: '이번 주', month: '이번 달', year: '올해' }[od[2].toLowerCase()]}의 ${n}`; } }
  if (typeof text === 'string' && !markDepth) { const mv = /^move (.{2,30}?) (up|down)$/i.exec(text.trim()); if (mv && !markDepth && !/^(?:it|this|that|them)$/i.test(mv[1])) { const sf = FORCE_TECH; FORCE_TECH = true; let n; try { n = translate(mv[1].replace(/^the /i, ''), { style: 'plain' }); } finally { FORCE_TECH = sf; } if (typeof n === 'string' && /^[가-힣A-Za-z0-9 ]+$/.test(n) && !/[a-z]{3,}/.test(n.replace(/[A-Z][A-Za-z0-9]*/g, '')) && !/(하세요|한다|하다)$/.test(n)) { const c = n.charCodeAt(n.length - 1) - 0xac00; const j = c >= 0 && c < 11172 ? (c % 28 ? '을' : '를') : '을'; return `${n}${j} ${mv[2].toLowerCase() === 'up' ? '위로' : '아래로'} 이동`; } } }
  if (typeof text === 'string' && !markDepth && !opts.noMs && / - /.test(text) && !/[.!?]\s/.test(text)) { const pp = text.trim().split(/ - /); if (pp.length === 2 && pp.every(x => x.split(/\s+/).length <= 5 && /^[A-Za-z][A-Za-z0-9 ]*$/.test(x))) { const sf = FORCE_TECH; FORCE_TECH = true; let o; try { o = pp.map(x => /^[a-z0-9]{2,6}$/.test(x) && !nounKo(x) && !VERB[x] ? x.toUpperCase() : translate(/^[A-Z][a-z]+$/.test(x) && (VERB[x.toLowerCase()] || TECH_VERB[x.toLowerCase()]) ? x.toLowerCase() : x, { ...opts, noMs: true })); } finally { FORCE_TECH = sf; } if (o.every(x => typeof x === 'string' && x && !/[a-z]{3,}/.test(x.replace(/[A-Z][A-Za-z0-9]*/g, '')))) return o.join(' - '); } }
  if (typeof text === 'string' && !markDepth && !opts.noMs) { const ms = text.trim().split(/(?<=[.!?])\s+(?=[A-Z])/); if (ms.length >= 2 && ms.length <= 3 && !ms.some(x => /\b(?:Mr|Mrs|Ms|Dr|St|Jr|Sr|vs|etc|e\.g|i\.e)\.$/.test(x)) && ms.every(x => x.split(/\s+/).length <= 6 && /^[A-Z][A-Za-z -]*[.!?]$/.test(x)) && !/\b(?:I|he|she|they|we|it|He|She|They|We|It|you|You)\b/.test(text)) { const out = ms.map(x => translate(x, { ...opts, noMs: true })); if (out.every((o, k) => typeof o === 'string' && o && !/[a-z]{3,}/.test(o.replace(/[A-Z][A-Za-z0-9]*/g, '')) && !(ms[k].match(/[A-Za-z]{3,}/g) || []).some(w => o.includes(w)))) return out.map((o, k) => /[.!?]$/.test(o) ? o : o + ms[k].slice(-1)).join(' '); } }
  if (typeof text === 'string' && !markDepth) { const cm = /^(\s*(?:\$ |> )?(?:npm|npx|yarn|pnpm|pip3?|python3?|node|git|curl|wget|docker(?:-compose)?|kubectl|cd|ls|sudo|brew|apt(?:-get)?|java|gradle|\.\/gradlew|mvn|cargo|go|make|chmod|mkdir|rm|cp|mv|cat|echo|export|source|ssh|scp|psql|mysql|redis-cli|uvicorn|pytest|deno|bun)\s+[^#]*?)(\s+#\s*(.+))?$/.exec(text); if (cm && !/[가-힣]/.test(cm[1]) && /^\S+\s+(?:-|[\w.\/:@-]+(?:\s|$))/.test(cm[1].trim().replace(/^\$ |^> /, '')) && !/\b(the|a|an|is|are|to|and|of|your|you)\b/.test(cm[1]) && (/[-\/=$"'~.:@]/.test(cm[1].trim().replace(/^(?:\$ |> )?\S+\s+/, '')) || !/^\s*(?:\$ |> )?(?:export|source|make|go|cat|echo|cp|mv|rm|ls|cd|java|node|python3?|deno|bun|mkdir|chmod|cargo|mysql|psql|ssh|scp)\s/.test(cm[1]) && /^(install|i|ci|run|start|build|test|init|add|remove|uninstall|clone|commit|push|pull|fetch|status|checkout|switch|merge|rebase|log|diff|up|down|exec|ps|logs|update|upgrade|publish|login|create|apply|get|describe|delete|serve|dev|lint|format|deploy|link|tap|list|ls|info|outdated|audit|cache|config|version)$/.test((cm[1].trim().replace(/^(?:\$ |> )/, '').split(/\s+/)[1] || '')))) { if (!cm[2]) return text; const c = /[가-힣]/.test(cm[3]) ? cm[3] : translate(cm[3], opts); return cm[1] + cm[2].replace(cm[3], c); } }
  if (typeof text === 'string' && !markDepth) { const h = (text.match(/[가-힣]/g) || []).length, l = (text.replace(/`[^`]*`|https?:\/\/\S+|[\w.-]+\.(?:ts|js|json|md|py|java|kt|yml|yaml|xml|html|css|db|txt|sh)\b/g, '').match(/[A-Za-z]/g) || []).length; if (h >= 2 && h * 2.5 >= l) return text; }
  if (typeof text === 'string' && !markDepth) { const m = /^((?:the|a|an) [a-z]+) (i|you|we|they|he|she) ([a-z]+(?: [a-z]+){0,4}) (is|was|are|were|will be|has been|looks|seems|became)( .+)$/i.exec(text.trim()); if (m && (VERB[m[3].split(' ')[0].toLowerCase()] || /ed$/.test(m[3].split(' ')[0]) || WIKI.d[m[3].split(' ')[0].toLowerCase()]?.v || /^(am|are|is|was|were|have|had|met|saw|bought|made|told|gave|took|found|got|knew|wrote|sent|left|lost)$/i.test(m[3].split(' ')[0]))) { const r0 = translate(`${m[1]} that ${m[2]} ${m[3]} ${m[4]}${m[5]}`, opts); if (typeof r0 === 'string' && !/[a-z]{3,}/.test(r0.replace(/[A-Z][A-Za-z0-9]*/g, '')) && r0.trim().split(/\s+/).length > 1) return r0; } }
  if (typeof text === 'string' && !markDepth) { const pk = norm(text); const pv = PHRASE[pk] || PHRASE[pk.replace(/\bi'm\b/g, 'i am')] || PHRASE[pk.replace(/\bi am\b/g, "i'm")]; if (Array.isArray(pv) && /^[^,;:]+$/.test(text.trim()) && (text.trim().split(/\s+/).length >= 4 || text === text.toLowerCase() && !/[.!?]/.test(text) && text.trim().split(/\s+/).length === 3)) { const st = STYLE[opts.style || 'plain'] ?? 0; return pv[st] + (/!\s*$/.test(text) && !/[!?]$/.test(pv[st]) ? '!' : ''); } }
  if (typeof text === 'string' && !markDepth) { const tr = /\b(?:from )?(\d{1,2}) ?([ap])\.?m\.? ?(?:to|until|till|-|–) ?(\d{1,2}) ?([ap])\.?m\.?(?![a-z])/i.exec(text); if (tr) { const r2 = translate(text.replace(tr[0], `from ${tr[1]} to ${tr[3]}`), opts); const AP = x => x.toLowerCase() === 'a' ? '오전' : '오후'; if (typeof r2 === 'string' && r2.includes(`${tr[1]}시부터`) && r2.includes(`${tr[3]}시까지`)) { let o = r2.replace(`${tr[1]}시부터`, `${AP(tr[2])} ${tr[1]}시부터`).replace(`${tr[3]}시까지`, `${AP(tr[4])} ${tr[3]}시까지`); if (/\.\s*$/.test(text) && !/[.!?]\s*$/.test(o)) o += '.'; return o; } } }
  if (typeof text === 'string' && !markDepth) { const ab = /\b(takes?|took|taking|lasts?|lasted|last|costs?|cost|weighs?|weighed) (?:about|around|approximately|roughly|nearly|almost) (?=\d)/i.exec(text); if (ab) { const r2 = translate(text.replace(ab[0], ab[1] + ' '), opts); const nm = typeof r2 === 'string' ? /\d[\d.,]*/.exec(r2) : null; if (nm) { const w = /nearly|almost/i.test(ab[0]) ? '거의 ' : '약 '; return r2.slice(0, nm.index) + w + r2.slice(nm.index); } } }
  if (typeof text === 'string' && !markDepth) { const tv = /^(tap|click|double-click|right-click|long-press|press) to ([a-z][^.!?]*)([.!]?)$/i.exec(text.trim()); if (tv) { const r2 = translate(`${tv[1]} here to ${tv[2]}${tv[3] || '.'}`, opts); if (typeof r2 === 'string' && /여기를? /.test(r2) && !/[a-z]{3,}/.test(r2.replace(/[A-Z][A-Za-z0-9]*/g, ''))) return r2.replace(/여기를? /, '').replace(/\.$/, tv[3] === '.' || !tv[3] ? '.' : ''); } }
  const OPV = typeof text === 'string' && !markDepth && /^(click|tap|swipe|press|scroll|double-click|right-click|long-press|drag|hover|pinch|select)\b.*\bto [a-z]+/i.test(text.trim()); const sfT = FORCE_TECH; if (OPV) FORCE_TECH = true;
  let r; try { r = translateCore(text, opts); } finally { FORCE_TECH = sfT; }
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /^[A-Z][a-z]+(?: [a-z][a-z-]*){1,4}$/.test(text.trim()) && !/^(?:I|I'm|Tom|Mary|John)\b/.test(text.trim())) { const words = text.trim().match(/[A-Za-z]{3,}/g) || []; if (words.some(w => r.includes(w)) || r.trim().split(/\s+/).length === 1 && words.length >= 3 || r.trim().split(/\s+/).length * 2 <= text.trim().split(/\s+/).length) { const sfL = FORCE_TECH; FORCE_TECH = true; let r2; try { r2 = translateCore(text.trim()[0].toLowerCase() + text.trim().slice(1), opts); } finally { FORCE_TECH = sfL; } if (typeof r2 === 'string' && r2 && !/[a-z]{3,}/.test(r2.replace(/[A-Z][A-Za-z0-9]*/g, '')) && r2.trim().split(/\s+/).length > r.trim().split(/\s+/).length) r = r2; } }
  if (OPV && typeof r === 'string') r = r.replace(/([가-힣]+)기 위해(서)?/, (m0, st) => { const c = st.charCodeAt(st.length - 1) - 0xac00; const jong = c >= 0 ? c % 28 : 0; return st + (jong && jong !== 8 ? '으려면' : '려면'); });
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && r.trim().split(/\s+/).length <= 1 && text.trim().split(/\s+/).length >= 4) { const m = /^((?:the|a|an|this|that|these|those|every|any|each|all the|my|your|our|his|her|their) (?:[a-z]+ ){0,2}?[a-z]+?) (i|you|we|they|he|she) (?!that\b)/i.exec(text.trim()); if (m) { const r2 = translate(m[1] + ' that ' + text.trim().slice(m[1].length + 1), opts); if (typeof r2 === 'string' && r2.trim().split(/\s+/).length > 1) r = r2; } }
  if (typeof r === 'string' && typeof text === 'string' && !markDepth) { const DUR = { hours: [/시간(?:을|이)? ?(?:위해|위한|동안)?/, '몇 시간 동안'], days: [/(?:날들?|일)(?:을|를|에|이)? ?(?:위해|위한|동안)?/, '며칠 동안'], weeks: [/주(?:를|에)? ?(?:위해|위한|동안)?/, '몇 주 동안'], months: [/(?:달|개월)(?:을|를|에)? ?(?:위해|위한|동안)?/, '몇 달 동안'], years: [/(?:해|년|연)(?:를|을|에)? ?(?:위해|위한|동안)?/, '몇 년 동안'], minutes: [/분(?:을|에)? ?(?:위해|위한|동안)?/, '몇 분 동안'], ages: [/(?:나이|시대|세월)(?:를|을|에)? ?(?:위해|위한|동안)?/, '오랫동안'], decades: [/(?:수십 년|십 년|10년)(?:을|를|에)? ?(?:위해|위한|동안)?/, '수십 년 동안'] }; for (const m of text.matchAll(/\bfor (hours|days|weeks|months|years|minutes|ages|decades)\b(?! (?:of|ago|and|or|to)\b)/gi)) { const [re, ko] = DUR[m[1].toLowerCase()]; const re2 = new RegExp('(^|\\s)' + re.source + '(?=\\s|[.,!?]|$)'); const mm = re2.exec(r); if (mm && /위해|위한|에|동안/.test(mm[0])) r = r.slice(0, mm.index) + mm[1] + ko + r.slice(mm.index + mm[0].length); } }
  if (typeof r === 'string' && typeof text === 'string' && !markDepth) { if (/\bout (?:of )?(?:the|her|his|my|their|our|a) window\b/i.test(text)) r = r.replace(/창(?:문)?(?:을|를)? 통해 (봤|보았|본|보|바라봤|바라보|쳐다봤|응시했)/, '창밖을 $1'); if (/\bwhere\b.*\b(go|goes|went|gone|going|come|came|coming|moved|ran|run|fled|disappeared|headed)\b/i.test(text)) r = r.replace(/어디서 (?=(가|갔|오|왔|이사|달려|도망|사라|향)|[^ ]+ (가|갔|오|왔|이사|달려|도망|사라|향))/, '어디로 '); if (/\bold (man|men|woman|women|people|person|lady|ladies|friend|friends|couple)\b/i.test(text)) r = r.replace(/오래된 남자들/g, '노인들').replace(/오래된 남자/g, '노인').replace(/오래된 여자들/g, '할머니들').replace(/오래된 (여자|여성|숙녀)/g, '할머니').replace(/오래된 사람들/g, '노인들').replace(/오래된 사람/g, '노인').replace(/오래된 친구/g, '오랜 친구').replace(/오래된 (부부|커플)/g, '노부부').replace(/노인(는|를|가|와|로)(?![가-힣])/g, (m0, j) => '노인' + { 는: '은', 를: '을', 가: '이', 와: '과', 로: '으로' }[j]); }
  if (typeof r === 'string' && typeof text === 'string' && /\b(?:app|apps|application|program|browser|game|server|system|software|computer|process|tool|editor|client|service|it)\b[^.]*\bcrash(?:es|ed|ing)?\b/i.test(text) && !/\b(?:plane|car|jet|helicopter|vehicle|truck|bus|bike)s?\b/i.test(text)) r = r.replace(/추락/g, '충돌');
  if (typeof r === 'string' && typeof text === 'string' && /\b(?:crash|crashes|crashed|crashing|bump|bumped|ran|run|drove|slammed) into\b/i.test(text)) r = r.replace(/ 안으로 (추락|충돌|부딪|달려|운전|쾅)/g, '에 $1').replace(/에 추락/g, '에 충돌');
  if (typeof r === 'string' && typeof text === 'string' && /\bhelp (?:me|us) with (?:this|that|it)\b/i.test(text)) r = r.replace(/(이것|그것|저것|이거|그거)(?:으로|로) (나|우리)를 도와/, '$1 좀 도와');
  if (typeof r === 'string' && typeof text === 'string' && /\b(?:field|fields|value|option|parameter|argument|input|email|password|name|address)s? (?:is|are) required\b/i.test(text)) r = r.replace(/필요하다\./, '필수이다.').replace(/필요합니다\./, '필수입니다.').replace(/필요해\./, '필수야.').replace(/필요해요\./, '필수예요.');
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /[a-z]-[a-z]/i.test(r)) { const T = x => { const sf = FORCE_TECH; FORCE_TECH = true; try { const k = { read: '읽기', write: '쓰기', screen: '화면', page: '문서', pages: '문서', hidden: '숨김', reveal: '표시', refresh: '새로 고침', refresher: '새로 고침', save: '저장', complete: '완성', completion: '완성', fix: '수정', correction: '보정' }[x]; if (k) return k; if (/[a-z]{3}ing$/.test(x)) { const lm = [x.replace(/ing$/, ''), x.replace(/ing$/, 'e'), x.replace(/(.)\1ing$/, '$1')].find(y => VERB[y] || TECH_VERB[y]); if (lm) { const o2 = translateCore(lm, { style: 'plain' }); if (typeof o2 === 'string' && /^[가-힣 ]+기$/.test(o2)) return o2; } } const o = translateCore(x, { style: 'plain' }); return typeof o === 'string' && /^[가-힣 ]+$/.test(o) && !/(하세요|한다|하다|해라|된다|드러낸다)$/.test(o) ? o : null; } finally { FORCE_TECH = sf; } };
    const NONK = w2 => { const t = T(w2); if (!t) return null; if (/한$/.test(t)) return t.replace(/한$/, '하지 않은'); if (/된$/.test(t)) return t.replace(/된$/, '되지 않은'); if (/[는인은]$/.test(t)) return null; if (/[가-힣]$/.test(t) && !/[다음됨함]$/.test(t)) { const c = t.charCodeAt(t.length - 1) - 0xac00; return `${t}${c % 28 ? '이' : '가'} 아닌`; } return null; };
    const PRE = { auto: '자동', multi: '다중', pre: '사전', self: '자체', cross: '교차', semi: '반', sub: '하위' }, FULL = { width: '전각', screen: '전체 화면', text: '전문', size: '전체 크기', name: '전체 이름', page: '전체 문서' }, UV = { submitted: '제출한', written: '작성한', defined: '정의한', generated: '생성한', created: '만든', uploaded: '올린', provided: '제공한', specified: '지정한', contributed: '기여한', selected: '선택한' }, SUF = { only: ' 전용', based: ' 기반', wide: ' 전체', side: ' 측', related: ' 관련', level: ' 수준', free: ' 없는', specific: '별' };
    const H = w => { const m = /^([a-z]+)-([a-z]+)$/i.exec(w); if (!m) return null; const [a1, b1] = [m[1].toLowerCase(), m[2].toLowerCase()];
      { const fx = { 'logged-in': '로그인한', 'logged-out': '로그아웃한', 'signed-in': '로그인한', 'signed-out': '로그아웃한' }[w.toLowerCase()]; if (fx) return fx; }
      if (b1 === 'powered') { const t = a1 === 'ai' ? 'AI' : T(a1); return t ? `${t} 기반` : null; }
      if (PRE[a1]) { const t = T(b1); return t ? `${PRE[a1]} ${t}` : null; }
      if (a1 === 'non') return /s$/.test(b1) ? null : NONK(b1);
      if (a1 === 'full') { if (FULL[b1]) return FULL[b1]; const t = T(b1); return t ? `전체 ${t}` : null; }
      if (/^(user|admin|system|server)$/.test(a1) && UV[b1]) return `${{ user: '사용자', admin: '관리자', system: '시스템', server: '서버' }[a1]}가 ${UV[b1]}`;
      if (a1 === 'per') { const t = T(b1); return t ? `${t}별` : null; }
      if (SUF[b1]) { const t = T(a1) || (/^[a-z]{3,}$/.test(a1) && !WIKI.d[a1] ? a1 : null); return t ? `${t}${SUF[b1]}` : null; }
      return null; };
    r = r.replace(/(?<![-\w])[A-Za-z]+-[A-Za-z]+(?![-\w])/g, w => (text.toLowerCase().includes(w.toLowerCase()) && H(w)) || w).replace(/(자동|다중|사전|자체) ([가-힣]+)됨(?= [가-힣A-Z])/g, '$1 $2된').replace(/(않|아니)(?:은|ㄴ)?(로|으로|을|를|이|가)(?=\s|$)/g, (m0, a2, j) => `${a2 === '않' ? '않음' : '아님'}${/^[로으]/.test(j) ? '으로' : /^[을를]/.test(j) ? '을' : '이'}`).replace(/아닌(로|으로|을|를|이|가)(?=\s|$)/g, (m0, j) => `아님${/^[로으]/.test(j) ? '으로' : /^[을를]/.test(j) ? '을' : '이'}`); }
  { const ep = /^error ([a-z]{3,}ing)(?: ([^.]{1,40}))?([.]?)$/i.exec(text.trim()); if (ep && !markDepth) { if (typeof r === 'string' && /^오류(?:는|가) /.test(r) && ep[3]) { const o = translate('error while ' + text.trim().slice(6), { style: 'plain' }); if (typeof o === 'string' && / 중 오류[.]?$/.test(o) && !/[a-z]{3,}/.test(o.replace(/[A-Z][A-Za-z0-9]*/g, ''))) r = o; } else if (typeof r === 'string' && /^오류(?:는|가) /.test(r)) { const o = translate(`${ep[2] ? ep[2] + ' ' : ''}${ep[1].replace(/ing$/, '').replace(/^(pars|sav|load|clos|writ|receiv|retriev|creat|configur|updat|delet|compil|execut|stor|generat|us|remov|mov|initializ|serializ|activat|validat)$/, '$1e')} error`, { style: 'plain' }); if (typeof o === 'string' && / 오류$/.test(o) && !/[a-z]{3,}/.test(o.replace(/[A-Z][A-Za-z0-9]*/g, ''))) r = o; } } }
  if (typeof r === 'string' && typeof text === 'string' && /\bcompos(?:e|es|ed|ing)\b/i.test(text) && /\b(?:song|songs|music|symphony|symphonies|piece|pieces|melody|opera|tune|score)\b/i.test(text)) r = r.replace(/작성(?=[하한했할해])/g, '작곡');
  if (typeof r === 'string' && typeof text === 'string' && /\bunchecked\b/i.test(text)) r = r.replace(/선택 해제된/g, '체크되지 않은').replace(/선택 해제됨/g, '체크되지 않음');
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /^resize\b/i.test(text.trim())) r = r.replace(/^(.+?)(?:을|를) 크기 조정/, '$1 크기 조정');
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /^[a-z]{3,}ed$/.test(text.trim())) r = r.replace(/^([가-힣]+)했다$/, '$1됨');
  if (typeof r === 'string' && typeof text === 'string' && !markDepth) { const nv = /^([a-z]{3,}) ([a-z]{3,}ed)(?: (here|there|automatically|successfully|manually|by [a-z]+|to [a-z]+))?$/.exec(text.trim()); if (nv && nounKo(nv[1]) && !VERB[nv[1]] && !TECH_VERB[nv[1]] && !PRON[nv[1]]) r = r.replace(/^(\S+?)(?:은|는|이|가) (.*?)([가-힣]{2,})했다$/, (m0, n, mid, v) => `${n} ${mid}${v}됨`).replace(/^(\S+?)(?:은|는|이|가) (.*?)만들었다$/, (m0, n, mid) => `${n} ${mid}만들어짐`); }
  if (typeof r === 'string' && typeof text === 'string' && /\bin (preparation|use|development|review|stock|transit|production|maintenance)\b/i.test(text)) { const NK = '(준비|사용|쓸모|개발|검토|재고|운송|생산|유지 보수|유지보수)'; const fx = n => n === '쓸모' ? '사용' : n; r = r.replace(new RegExp(NK + '에 (있다|있어요|있어|있습니다|있었다|있니|있나요)', 'g'), (m0, n, e) => `${fx(n)} 중${{ 있다: '이다', 있어요: '이에요', 있어: '이야', 있습니다: '입니다', 있었다: '이었다', 있니: '이니', 있나요: '인가요' }[e]}`).replace(new RegExp(NK + '에(?= |$|\.)', 'g'), (m0, n) => `${fx(n)} 중`); }
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /^[A-Za-z][a-z]{2,}ly [a-z]{3,}ed$/.test(text.trim())) r = r.replace(/^(\S+) ([가-힣]+)했다$/, '$1 $2됨').replace(/^앞서 (?=\S+됨$)/, '이전에 ');
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /^[a-z][a-z ]*\bonly\b[a-z ]*$/.test(text.trim())) r = r.replace(/^(.+?) 오직 (\S+)$/, (m0, a2, b2) => `${a2.replace(/(?<=[가-힣])(?:을|를|이|가)$/, '')}만 ${b2}`).replace(/^(.+?)(?:을|를) 오직 (\S+)$/, '$1만 $2').replace(/(\S+)(?:을|를)만 /, '$1만 ');
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /\bby (?:the |this |that |an? |anonymous |other |another )?(?:users?|admins?|administrators?|authors?|someone|anyone|bots?|system|me|him|her|them|us|moderators?|editors?)\b/i.test(text)) r = r.replace(/(\S+) 옆에 (\S+)/, (m0, a2, b2) => /다[.]?$/.test(b2) ? `${a2}${(() => { const c = a2.charCodeAt(a2.length - 1) - 0xac00; return c >= 0 && c < 11172 && c % 28 ? '이' : '가'; })()} ${b2}` : `${a2}의 ${b2}`);
  if (typeof r === 'string' && typeof text === 'string' && /^move (?:it |them |this |these )?to\b/i.test(text.trim())) r = r.replace(/^(\S+)에 이동/, (m0, n) => { const c = n.charCodeAt(n.length - 1) - 0xac00; const jong = c >= 0 && c < 11172 ? c % 28 : 0; return `${n}${jong && jong !== 8 ? '으로' : '로'} 이동`; });
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /\bfor [a-z -]{2,30} only\b/i.test(text)) r = r.replace(/(\S+?)(?:을|를) 위해 오직 /, (m0, n) => /(사용자|관리자|회원|편집자|구성원|봇|사람|그룹)$/.test(n) ? `${n}에게만 ` : `${n}에만 `).replace(/(\S+?)(?:을|를) 위한 오직$/, '$1 전용');
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /\b(right|left) (section|sections|column|columns|side|panel|sidebar|pane|margin|edge|corner|arrow|click|bracket|brace|half|part|border)\b/i.test(text)) r = r.replace(/(?:맞는|맞은|옳은|올바른|바른|오른) (?=\S)/g, '오른쪽 ').replace(/(?:^| )남은 (?=\S)/g, m0 => m0.replace('남은', '왼쪽'));
  if (typeof r === 'string' && typeof text === 'string' && !markDepth) { const po = /^(our|my|your|their) ([a-z]+ [a-z]+)$/i.exec(text.trim()); if (po && /(한다|했다|한다\.)$/.test(r)) { const o = translate(po[2], { style: 'plain' }); if (typeof o === 'string' && /^[가-힣 ]+$/.test(o) && !/(한다|했다|하다|하세요|해라)$/.test(o)) r = ({ our: '우리 ', my: '내 ', your: '', their: '그들의 ' }[po[1].toLowerCase()]) + o; } }
  if (typeof r === 'string' && typeof text === 'string' && /\bbowls? of (?:white |fried |steamed )?rice\b/i.test(text)) r = r.replace(/쌀 ((?:한|두|세|네|다섯|\d+) )?그릇/g, (m0, n) => `밥 ${n || ''}공기`).replace(/공기을/g, '공기를').replace(/공기이(?= )/g, '공기가').replace(/공기은/g, '공기는');
  if (typeof r === 'string' && typeof text === 'string' && /\b(?:site|server|service|website|network|system|internet|app|database|api|wiki|page|host)s? (?:is|are|was|were|went|goes) down\b/i.test(text)) r = r.replace(/(?:아래에 있|아래로 가|멈췄|멈춘 상태)(다|어|어요|습니다|었다|었어|었어요|었습니다)/, (m0, e) => /었/.test(e) ? '다운됐' + e.replace('었', '') : { 다: '다운됐다', 어: '다운됐어', 어요: '다운됐어요', 습니다: '다운됐습니다' }[e] || m0).replace(/솜털이(다|야|에요|입니다)/, '다운됐다').replace(/down이었(다|어|어요|습니다)/i, '다운됐$1').replace(/down이(다|야|에요|입니다)/i, (m0, e) => ({ 다: '다운됐다', 야: '다운됐어', 에요: '다운됐어요', 입니다: '다운됐습니다' })[e]);
  if (typeof r === 'string' && typeof text === 'string' && /\b(?:line|page|phone|version|serial|order|account|card|row|item|ticket|issue|case|reference|room|seat|tracking|registration|model|part|license|licence|build|port|revision|contact)\s+numbers?\b/i.test(text)) r = r.replace(/(줄|문서|페이지|전화|버전|일련|주문|계정|카드|행|항목|티켓|이슈|사례|참조|각주|방|좌석|추적|등록|모델|부품|라이선스|빌드|포트|판|연락처) (?:숫자|수)(?=[^가-힣]|$|[을를이가은는의도와과로])/g, '$1 번호');
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /^[a-z]+(?: [a-z]+)? not [a-z]{3,}ed$/.test(text.trim())) r = r.replace(/^(\S+?)(?:은|는|이|가) (.*?)([가-힣]{2,})하지 않았다$/, (m0, n, mid, v) => `${n} ${mid}${v}되지 않음`).replace(/^(\S+?)(?:은|는|이|가) (.*?)만들지 않았다$/, '$1 $2만들어지지 않음');
  if (typeof r === 'string' && typeof text === 'string' && /\bnewest\b/i.test(text)) r = r.replace(/가장 새로운? (?=\S)/g, '최신 ');
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /^[a-z][a-z ]{2,40} first$/.test(text.trim()) && !/^(?:the|a|an|at|come|go|put|me|you|ladies|safety|you)\b/.test(text.trim())) r = r.replace(/^먼저 (.+)$/, '$1 먼저');
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /^[a-z]{3,} [a-z]{3,}ing$/.test(text.trim())) { const ai = /^(\S+?)(?:인|적인)?(?:은|는) (?:(\S+)를 )?(\S+?)한다$/.exec(r); if (ai) r = `${ai[1].replace(/적$/, '적')} ${ai[2] ? ai[2] + ' ' : ''}${ai[3]}`; else r = r.replace(/^(\S+) ([가-힣]{2,})하다$/, '$1 $2'); }
  if (/^nothing (?:was )?found$/i.test((text || '').trim())) r = '찾은 항목 없음';
  if (typeof r === 'string' && typeof text === 'string' && /\blast (?:\d+|two|three|four|five|six|seven|eight|nine|ten|twelve|thirty|few) (?:days|weeks|months|years|hours|minutes)\b/i.test(text)) r = r.replace(/마지막 ?(?=[\d한두세네다여일열몇])/, '지난 ');
  if (typeof r === 'string' && typeof text === 'string' && /^(?:view|open|show|edit|find|follow us|watch) (?:it )?on [A-Za-z][\w.-]*$/i.test(text.trim())) r = r.replace(/^(.+?)(?: 위)?에 (보기|열기|표시|편집|찾기|시청)$/, '$1에서 $2');
  if (typeof r === 'string' && typeof text === 'string' && /\binvalid\b/i.test(text)) r = r.replace(/유효하지 않은 (?=[가-힣A-Za-z])/g, '잘못된 ');
  if (typeof r === 'string' && typeof text === 'string' && /\bfailed\b/i.test(text)) r = r.replace(/실패된 /g, '실패한 ');
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /\b[Cc]all(?:s|ed|ing)? (?:me|you|him|her|us|them)\b(?! (?:[Aa]|[Aa]n|[Tt]he|by|[A-Z]\w*|["'“]))/.test(text)) r = r.replace(/(나|너|그|그녀|우리|그들|저|당신)(를|을) (부를|불렀|부른|부르|불러|부르고|부를게)/, (m0, p, j, v) => `${p}에게 ${{ 부를: '전화할', 불렀: '전화했', 부른: '전화한', 부르: '전화하', 불러: '전화해', 부르고: '전화하고', 부를게: '전화할게' }[v]}`);
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /\b(?:have|has|'ve|'s) been [a-z]+ing\b/i.test(text) && !/\b(?:had|would have|will have|could have|should have|might have|must have) been\b/i.test(text) && (r.match(/고 있었/g) || []).length === 1) r = r.replace(/고 있었(다|어요|어|니|습니다|나요)/, (m0, e) => '고 있' + { 다: '다', 어요: '어요', 어: '어', 니: '니', 습니다: '습니다', 나요: '나요' }[e]);
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /\bsold out\b/i.test(text)) { if (/^\s*sold out[.!]?\s*$/i.test(text)) r = '품절'; else r = r.replace(/팔아진다/, '품절이다').replace(/팔아졌다/, '품절됐다').replace(/팔아져요/, '품절이에요').replace(/팔아집니다/, '품절입니다').replace(/팔아졌습니다/, '품절되었습니다').replace(/팔아져/, '품절이야').replace(/팔아졌어/, '품절됐어').replace(/팔았다/, '매진됐다').replace(/팔았어/, '매진됐어'); }
  if (typeof r === 'string' && typeof text === 'string' && !/^\s/.test(text) && /^\s+\S/.test(r)) r = r.replace(/^\s+/, '');
  if (typeof r === 'string' && typeof text === 'string' && /\b(good|bad|better|best|poor|failing|passing|perfect|excellent|terrible) grades?\b/i.test(text)) r = r.replace(/(좋은|나쁜|더 좋은|최고의|가장 좋은|형편없는|낙제|합격|완벽한|훌륭한|끔찍한) 학년/g, '$1 성적');
  if (typeof r === 'string' && typeof text === 'string' && /\b(low|medium|high|top|premium|commercial|industrial|food|military) grade\b/i.test(text)) r = r.replace(/(낮은|중간|높은|최고|최상|고급|상업|산업|식품|군사)( 용)? 학년/g, '$1$2 등급');
  if (typeof r === 'string' && typeof text === 'string' && /\?\s*$/.test(text) && /^(is there|are there|do you|did you|can you|have you|is|are|do|does|did|can|could|will|would)\b.*\banything\b/i.test(text.trim())) r = r.replace(/아무것도가/, '뭔가가').replace(/아무것도를/, '뭔가를').replace(/아무것도(?= )/, '뭔가');
  if (typeof r === 'string' && typeof text === 'string' && !markDepth) { const tv = /\b(warn|explain|claim|report|announce|admit|promise|predict|argue|confirm)(?:s|ed|d|ted)? that\b/i.exec(text); if (tv) { const K = { warn: '경고', explain: '설명', claim: '주장', report: '보도', announce: '발표', admit: '인정', promise: '약속', predict: '예측', argue: '주장', confirm: '확인' }[tv[1].toLowerCase()]; r = r.replace(/고 말(한다|했다|해요|했어요|해|했어|합니다|했습니다|하는|한)/, (m0, e) => `고 ${K}${e.replace(/^(한다|했다|해요|했어요|해|했어|합니다|했습니다|하는|한)$/, x => x)}`); } r = r.replace(/([가-힣])이다고 (말|경고|설명|주장|보도|발표|인정|생각|믿|들)/g, '$1이라고 $2').replace(/ 중이다고 /g, ' 중이라고 '); }
  if (typeof r === 'string' && typeof text === 'string' && /\b(?:is|are) (?:already |properly |correctly )?(installed|configured|enabled|connected)\b/i.test(text) && !/\b(automatically|always|usually|often|when|whenever|if|once|after|before|by default)\b/i.test(text)) r = r.replace(/(설치|구성|설정|활성화|연결)되는지/g, '$1되어 있는지').replace(/(설치|구성|설정|활성화|연결)된다([.]?)$/, '$1되어 있다$2');
  if (typeof r === 'string' && typeof text === 'string' && /\b(?:everything|it|this|that|nothing|something|app|application|system|feature|code|button|link|machine|program|script|method|function|server|device|plugin|extension|setting|command|tool|camera|phone|computer|printer|engine)\s+(?:still |now |no longer |really |actually )?(?:works|worked|work|doesn't work|does not work|didn't work|did not work|won't work|will work|is working|isn't working|stopped working)\b/i.test(text)) r = r.replace(/일하(?=[는고면지게기])/g, '작동하').replace(/일한(?=다|\b| )/g, '작동한').replace(/일했/g, '작동했').replace(/일할/g, '작동할').replace(/일해/g, '작동해').replace(/일하지/g, '작동하지').replace(/작동하는 걸 그만(뒀|둔|둬|두었)/g, (m0, e) => '작동을 멈' + { 뒀: '췄', 둔: '춘', 둬: '춰', 두었: '추었' }[e]);
  if (typeof r === 'string' && typeof text === 'string' && /\bcould\b/i.test(text)) r = r.replace(/수 있었다고 ([가-힣]+(?:한다|는다|해|해요|합니다))(?=[.!?]?$)/, '수 있다고 $1');
  if (typeof r === 'string' && typeof text === 'string' && !markDepth && /^\s*feel free to /i.test(text) && !/^언제든지 /.test(r)) r = '언제든지 ' + r.replace(/^\s+/, '');
  if (typeof r === 'string' && typeof text === 'string' && /\b(changes|data|work|progress|files?|settings|information|content|edits|everything)\b[^.]*\b(will be|are|were|was|is|has been|have been|may be|might be) lost\b/i.test(text)) r = r.replace(/길을 잃어버릴 것(이다|이야|이에요|입니다)/, (m0, e) => '손실될 것' + e).replace(/길을 잃어버렸(다|어|어요|습니다)/, '손실됐$1').replace(/길을 잃어버린다/, '손실된다').replace(/잃어버릴 것(이다|이야|이에요|입니다)/, (m0, e) => '손실될 것' + e);
  if (typeof r === 'string' && typeof text === 'string' && /\bunsaved\b/i.test(text)) r = r.replace(/저장 취소된 /g, '저장되지 않은 ').replace(/변경 사항을 저장 취소했(다|어|어요|습니다)/, (m0, e) => '저장되지 않은 변경 사항이 있' + { 다: '다', 어: '어', 어요: '어요', 습니다: '습니다' }[e]);
  if (typeof r === 'string' && typeof text === 'string' && /\bat least (?:one|two|three|four|five|\d+) [a-z]/i.test(text)) r = r.replace(/([가-힣]+) ((?:한|두|세|네|다섯|\d+) ?(?:개|명|번|자|글자)) 적어도 /, (m0, n, q) => `${josa(n, J.obj)} ${q} 이상 `);
  if (typeof r === 'string' && typeof text === 'string' && /\b(?:is|are) already [a-z]+ed\b/i.test(text)) r = r.replace(/이미 ([가-힣]+)된다([.]?)$/, '이미 $1되어 있다$2').replace(/이미 ([가-힣]+)되다([.]?)$/, '이미 $1되어 있다$2');
  if (typeof r === 'string' && typeof text === 'string' && /\b(?:be|was|were|is|are|been|being) held\b/i.test(text) && !/\bheld (?:by|in (?:custody|prison|jail)|hostage|captive|back|up)\b/i.test(text)) r = r.replace(/(?:잡아|기다려)(질|졌|진다|지|져)/g, (m0, e) => ({ 질: '열릴', 졌: '열렸', 진다: '열린다', 지: '열리', 져: '열려' }[e]));
  if (typeof r === 'string') r = r.replace(/찾아질 수 없/g, '찾을 수 없').replace(/잠가졌/g, '잠겼').replace(/잠금되었/g, '잠겼').replace(/잠금됐/g, '잠겼').replace(/잠가져/g, '잠겨').replace(/(잘|못)생기다(?=[.!?,]|$)/g, '$1생겼다').replace(/(잘|못)생겨요(?=[.!?,]|$)/g, '$1생겼어요').replace(/기존인 /g, '기존 ').replace(/(\d(?:[\d.,]*\d)?(?:%| ?[A-Za-z]{1,3})?)(을|를) (올랐|올라|오른|오를|떨어졌|떨어|떨어질|늘었|늘어|늘|줄었|줄어|줄|증가|감소|상승|하락|성장|뛰었|급등|급락)/g, '$1 $3');
  if (GUARD || markDepth || typeof r !== 'string' || !/, /.test(text) || text.split(/\s+/).length > 12 || /["“”]/.test(text)) return r;
  const segs = text.trim().replace(/[.!?]$/, '').split(/,\s+/);
  if (segs.length < 2 || segs.some(x => !/[A-Za-z]{2}/.test(x))) return r;
  GUARD++;
  try {
    const tk = segs.map(x => translateCore(x, opts));
    const hang = x => (x || '').match(/[가-힣]+/g) || [];
    const hl = x => hang(x).join('').length;
    const lost = tk.some((t, i) => { const h = hang(t); return h.length && segs[i].trim().split(/\s+/).length >= 2 && !/^(is|are|was|were|do|does|did|can|will|would|have|has|could|should|isn't|aren't|wasn't|don't|doesn't|didn't|can't|won't|wouldn't|haven't|hasn't|right|okay|ok)\b/i.test(segs[i].trim()) && !h.some(w => r.includes(w.slice(0, 2))); }) && hl(r) < 0.7 * tk.reduce((a, t) => a + hl(t), 0);
    if (!lost || tk.some(t => !t || /[a-z]{3,}/.test(t.replace(/[A-Z][A-Za-z0-9]*/g, '')))) return r;
    const end = /[.!?]$/.test(text.trim()) ? text.trim().slice(-1) : '';
    return tk.map(t => t.replace(/[.!?]$/, '')).join(', ') + end;
  } finally { GUARD--; }
}
function translateCore(text, { style = 'plain' } = {}) {
  { const lm = /^(\s*)(\d{1,3}[.)]|\(\d{1,3}\)|[•*])\s+(\S.*)$/s.exec(text); if (lm && !markDepth && !/^\d+\.\d/.test(text.trim())) { const r = translate(lm[3], { style }); if (r) return lm[1] + lm[2] + ' ' + r; } }
  { const om = /^(?:(page|item|step|slide|image|photo|track|file|part|question|result|record|entry|row|line|chapter) )?(\d+) of (\d+)(?: ([a-z]+))?([.]?)$/i.exec(text.trim()); if (om && !markDepth && !(om[1] && om[4])) { if (om[1]) { const L = LABEL_KO[om[1].toLowerCase()] || translate(om[1], { style: 'plain' }); if (L && !/[a-z]/i.test(L)) return `${L} ${om[2]}/${om[3]}`; } else if (om[4]) { const n = translate(om[4], { style: 'plain' }); if (n && !/[a-z]/i.test(n)) return `${n} ${om[3]}개 중 ${om[2]}개`; } else return `${om[3]}개 중 ${om[2]}개`; } }
  { const sf = /^(?:see|refer to|cf\.?) (figure|fig\.|table|section|chapter|page|appendix|step|note) (\S+?)([.]?)$/i.exec(text.trim()); if (sf && !markDepth) { const L = LABEL_KO[sf[1].toLowerCase().replace(/\.$/, '')] || { appendix: '부록' }[sf[1].toLowerCase()]; if (L) return (L === '장' ? sf[2] + '장' : L === '단계' ? sf[2] + '단계' : L + ' ' + sf[2]) + ' 참조' + sf[3]; } }
  { const tp = /^top (\d+) ([a-z]+(?: [a-z]+)?)$/i.exec(text.trim()); if (tp && !markDepth) { const n = translate(tp[2], { style: 'plain' }); if (n && !/[a-z]/i.test(n)) return `상위 ${tp[1]}개 ${n}`; } }
  { const sm = /^showing (\d+) (?:to|-) (\d+) of (\d+)(?: ([a-z]+))?$/i.exec(text.trim()); if (sm && !markDepth) { const n = sm[4] ? translate(sm[4], { style: 'plain' }) : '항목'; if (n && !/[a-z]/i.test(n)) return `${n} ${sm[3]}개 중 ${sm[1]}-${sm[2]} 표시`; } }
  { const NPW = { passed: '통과', failed: '실패', skipped: '건너뜀', succeeded: '성공', error: '오류', errors: '오류', warning: '경고', warnings: '경고', pending: '대기', remaining: '남음', left: '남음', selected: '선택됨', found: '찾음', changed: '변경됨', deleted: '삭제됨', added: '추가됨', updated: '업데이트됨', removed: '제거됨', copied: '복사됨', moved: '이동됨', downloaded: '다운로드됨', uploaded: '업로드됨', saved: '저장됨', created: '생성됨', modified: '수정됨', processed: '처리됨', ignored: '무시됨' };
    const one = p => { const m = /^(\d+(?:,\d{3})*) (?:([a-z]+) )?([a-z]+)$/i.exec(p.trim()); if (!m || !NPW[m[3].toLowerCase()]) return null; if (!m[2]) return m[1] + '개 ' + NPW[m[3].toLowerCase()]; const n = translate(m[2], { style: 'plain' }); if (!n || /[a-z]/i.test(n)) return null; return n + ' ' + m[1] + '개 ' + NPW[m[3].toLowerCase()]; };
    const tt = text.trim().replace(/[.;]$/, ''); if (!markDepth && /^\d/.test(tt)) { const parts = tt.split(/,\s*/).map(one); if (parts.every(Boolean)) return parts.join(', ') + (/[.]$/.test(text.trim()) ? '.' : ''); } }
  { const sd = /^\s*[(\[]([A-Za-z][A-Za-z ']{1,40})[)\]]\s*(.*)$/s.exec(text); if (sd && !markDepth) { const w = sd[1].toLowerCase().trim(); let ko = SND_KO[w]; if (!ko && sd[2]) { const r = translate(w, { style: 'plain' }); if (r && !/[a-z]{3,}/.test(r)) ko = r.replace(/[.]$/, ''); } if (ko) { const open = sd[0].trim()[0] === '[' ? '[' : '(', close = open === '[' ? ']' : ')'; if (!sd[2].trim()) return open + ko + close; const rest = translate(sd[2], { style }); if (rest != null && rest !== '') return open + ko + close + ' ' + rest; } } }
  { if (!markDepth && /["“]/.test(text)) { const r = quoteSay(text, style); if (r) return r; } }
  { const sv = /^(Supports|Requires|Includes|Contains|Provides|Adds|Removes|Fixes|Improves|Updates|Allows|Enables|Disables|Displays|Shows|Returns)\s+(.+?)([.]?)$/.exec(text.trim()); const SVK = { supports: '지원', requires: '필요', includes: '포함', contains: '포함', provides: '제공', adds: '추가', removes: '제거', fixes: '수정', improves: '개선', updates: '업데이트', allows: '허용', enables: '활성화', disables: '비활성화', displays: '표시', shows: '표시', returns: '반환' };
    if (sv && !markDepth && !/^(the|a|an|that|this|it|you|to)\b/i.test(sv[2]) && !/\b(if|when|because|that|which|who)\b/i.test(sv[2]) && sv[2].split(/\s+/).length <= 10) { const o = translate(sv[2], { style: 'plain' }); if (o && !/[a-z]{3,}/.test(o.replace(/[A-Z][A-Za-z0-9]*/g, '')) && !/[다요어]\.?$/.test(o)) return o.replace(/[.]$/, '') + ' ' + SVK[sv[1].toLowerCase()] + sv[3]; } }
  if (!markDepth && /\w\((?:s|es)\)/.test(text)) text = text.replace(/\b([A-Za-z]+)\((?:s|es)\)/g, (m0, w) => /^(second|minute|hour|day|week|month|year)$/i.test(w) ? w + 's' : w);
  { const fu = /^(.+?) in (?:a |the )?(?:future|later|upcoming|subsequent) (releases?|versions?|updates?|builds?)([.!]?)$/i.exec(text.trim()); if (fu && !markDepth && fu[1].split(/\s+/).length >= 2 && !/\b(and|but|or|deprecated)\b|[,;]/i.test(fu[1])) { const r = translate(fu[1] + (fu[3] || '.'), { style }); const nk = { release: '릴리스', version: '버전', update: '업데이트', build: '빌드' }[fu[2].toLowerCase().replace(/s$/, '')]; if (r && !/[a-z]{3,}/.test(r.replace(/[A-Z][A-Za-z0-9]*/g, ''))) return `향후 ${nk}에서 ${r}`; } }
  { const by = /^By ([a-z]+)ing\b([^,]*), (you|we) (.+)$/i.exec(text.trim()); if (by && !markDepth) { const st0 = by[1].toLowerCase(); const cands = [st0, st0 + 'e', /(.)\1$/.test(st0) ? st0.slice(0, -1) : null].filter(Boolean); const base = cands.find(x => VERB[x] || TECH_VERB[x] || WIKI.d[x]?.v); if (base) { const r = translate(`If you ${base}${by[2]}, ${by[3]} ${by[4]}`, { style }); if (r && !/[a-z]{3,}/.test(r.replace(/[A-Z][A-Za-z0-9]*/g, ''))) return r.replace(/^네가 /, ''); } } }
  if (!markDepth) text = text.replace(/\b(I|you|we|they|You|We|They) (?:am|are) not fond of\b/g, "$1 don't like").replace(/\b(he|she|He|She|[A-Z][a-z]+) is not fond of\b/g, "$1 doesn't like");
  if (!markDepth) text = text.replace(/\b(most|least) linked-to\b/gi, '$1 linked');
  if (!markDepth && !/^\s*anything else\s*[?.]?\s*$/i.test(text)) text = text.replace(/\b(someone|somebody|anyone|anybody) else\b/gi, (m0, w) => (/^[A-Z]/.test(w) ? 'Another' : 'another') + ' person').replace(/\b(something|anything) else\b/gi, (m0, w) => (/^[A-Z]/.test(w) ? 'Another' : 'another') + ' thing');
  if (!markDepth) text = text.replace(/\b(tell|tells|told|telling) (him|her|them|me|us|you|[A-Z][a-z]+) (?=(?:I|you|he|she|we|they|it|[A-Z][a-z]+)(?:'re|'m|'s|'ve|'ll|'d| am| are| is| was| were| have| has| had| will| would| can| could| did| didn't| don't| doesn't| said| loved| love| need| want| wanted)\b)/g, '$1 $2 that ').replace(/\b(get|bring)(s)? (some|a|an|the) ([a-z]+(?: of [a-z]+)?) for (you|me|him|her|us|them)\b/gi, (m0, v, s2, d, n, p) => `bring${s2 || ''} ${p} ${d} ${n}`).replace(/\b(get) (you|me|him|her|us|them) (some|a|an|the) /gi, 'bring $2 $3 ');
  if (!markDepth) text = text.replace(/\b(am|is|are|'m|'re|'s) unable to\b/gi, (m0, b) => /^'/.test(b) ? "can't" : 'cannot').replace(/\b(was|were) unable to\b/gi, 'could not').replace(/ can't/g, " can't");
  if (!markDepth && !/\bnot fond\b|n't fond\b/i.test(text)) { text = text.replace(/\b(I|you|we|they) (?:am|are) fond of\b/gi, '$1 like').replace(/\b(I|you|we|they)'(?:m|re) fond of\b/gi, '$1 like').replace(/\b(he|she|it|[A-Z][a-z]+) is fond of\b/g, '$1 likes').replace(/\b(He|She|It) is fond of\b/g, '$1 likes').replace(/\b(he|she|it|He|She|It)'s fond of\b/g, '$1 likes').replace(/\b(\w+) (?:was|were) fond of\b/g, '$1 liked'); }
  if (!markDepth) { text = text.replace(/\b(check|checks|checking|checked) for (updates?|new versions?|errors?|problems?|issues?)\b/gi, '$1 $2').replace(/\b(launch|start|run|open)(es|s)? (at|on) (startup|login|boot)\b/gi, (m0, v, e, p, w) => `${v}${e || ''} at-${w.toLowerCase()}`); }
  { const sb = /^([A-Za-z][^,;:]{3,80}?) (?:at|on) (startup|login|boot)([.!]?)$/i.exec(text.trim()); if (sb && !markDepth && !/\bat-/.test(sb[1])) { const b = translate(sb[1] + sb[3], { style }); const k = { startup: '시작 시', login: '로그인 시', boot: '부팅 시' }[sb[2].toLowerCase()]; if (b && !/[a-z]{3,}/.test(b.replace(/[A-Z][A-Za-z0-9]*/g, ''))) return `${k} ${b}`; } }
  if (!markDepth) { text = text.replace(/\bif you find (it|this|that|them) ([a-z]+)\b/gi, (m0, p, a1) => (WIKI.d[a1.toLowerCase()]?.a || ADJ[a1.toLowerCase()]) ? `if ${p} ${p.toLowerCase() === 'them' ? 'are' : 'is'} ${a1}` : m0).replace(/\b(find|finds|found) (it|this|that|them) ([a-z]+)\b/gi, (m0, v, p, a1) => (WIKI.d[a1.toLowerCase()]?.a || ADJ[a1.toLowerCase()]) && !/^(out|in|on|at|up|here|there|again|now)$/i.test(a1) ? `${{ find: 'think', finds: 'thinks', found: 'thought' }[v.toLowerCase()]} ${p} ${v.toLowerCase() === 'found' ? (p.toLowerCase() === 'them' ? 'were' : 'was') : (p.toLowerCase() === 'them' ? 'are' : 'is')} ${a1}` : m0).replace(/^Feel free to ([a-z]+)/i, (m0, v) => v.charAt(0).toUpperCase() + v.slice(1)); }
  if (!markDepth) { text = text.replace(/\b(to )?(?:verify|check) that\b/gi, (m0, t) => (t || '') + 'check whether').replace(/\bto (?:make sure|ensure) that\b/gi, 'to check whether').replace(/^(Verify|Check) whether\b/, 'Check whether'); }
  if (!markDepth) { text = text.replace(/\b(warn|warns|warned|explain|explains|explained|claim|claims|claimed|report|reports|reported|announce|announces|announced|admit|admits|admitted|promise|promises|promised|predict|predicts|predicted|argue|argues|argued|confirm|confirms|confirmed) that\b/gi, (m0, v) => (/ed$/i.test(v) ? 'said' : /s$/i.test(v) ? 'says' : 'say') + ' that'); }
  if (!markDepth) { text = text.replace(/\bto get started\b/gi, 'to start'); }
  if (!markDepth) { text = text.replace(/\b(walk|walks|walked|walking|run|runs|ran|running|drive|drives|drove|driving|went|go|goes|going|came|come|comes|coming|wander|wandered|stroll|strolled|hurried|rushed|headed|ride|rode|cycled)( slowly| quickly| briskly)? down the (street|road|path|hall|hallway|corridor|lane|avenue|sidewalk|alley|beach|block|trail)\b/gi, '$1$2 along the $3').replace(/\b(step|steps|stepped|stepping) (inside|in)\b(?! the\b| a\b| to\b)/gi, (m0, v) => ({ step: 'come in', steps: 'comes in', stepped: 'came in', stepping: 'coming in' }[v.toLowerCase()])).replace(/\b(look|looks|looked|looking|stare|stares|stared|staring|gaze|gazed|peer|peered) out (?:of )?(the|her|his|my|their|our|a) window\b/gi, '$1 through $2 window'); }
  if (!markDepth) { text = text.replace(/\b(rose|risen|rise|rises|rising|fell|fallen|fall|falls|falling|increased|increase|increases|decreased|decrease|decreases|grew|grown|grow|grows|dropped|drop|drops|declined|decline|declines|jumped|climbed|surged|gained|shrank|shrunk) by (?=\S*\d)/gi, '$1 ').replace(/\b(will|would|may|can|should) take effect\b/gi, '$1 be applied').replace(/\btakes effect\b/gi, 'is applied').replace(/\btook effect\b/gi, 'was applied'); }
  { const ac = /^according to (.+?), (.+)$/i.exec(text.trim()); if (ac && !markDepth && ac[1].split(/\s+/).length <= 6) { const a1 = translate(ac[1], { style: 'plain' }); const a2 = translate(ac[2], { style }); if (a1 && a2 && !/[a-z]{3,}/.test((a1 + a2).replace(/[A-Z][A-Za-z0-9]*/g, ''))) return `${a1.replace(/[.]$/, '').replace(/^(그|이) /, '')}에 따르면 ${a2}`; } }
  if (!markDepth) { text = text.replace(/\btakes? (one|two|three|four|five|no|\d+|an?|several|multiple|optional|the following|these) (arguments?|parameters?|params?|inputs?)\b/gi, (m0, n, w) => (/^takes/i.test(m0) ? 'receives ' : 'receive ') + n + ' ' + w); }
  { const dp = /^(.+?) (?:is|are) (?:now )?deprecated(?:,? and (?:will|may) be removed in (?:a |the )?(?:future|next|upcoming) (?:version|release|major version)s?)?([.!]?)$/i.exec(text.trim()); if (dp && !markDepth) { const sv = FORCE_TECH; FORCE_TECH = true; let sk; try { sk = translate(dp[1], { style: 'plain' }); } finally { FORCE_TECH = sv; } if (sk && !/[a-z]{3,}/.test(sk.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const sb = sk.replace(/[.]$/, ''); const c = sb.charCodeAt(sb.length - 1) - 0xAC00; const st = STYLE[style] ?? 0; const rm = /removed/i.test(text); return `${sb}${c >= 0 && c % 28 ? '은' : '는'} ${rm ? ['더 이상 사용되지 않으며 향후 버전에서 제거될 예정이다', '더 이상 안 쓰이고 나중 버전에서 빠질 거야', '더 이상 사용되지 않으며 향후 버전에서 제거될 예정이에요'][st] : ['더 이상 사용되지 않는다', '더 이상 안 쓰여', '더 이상 사용되지 않아요'][st]}${dp[2] || (st === 0 ? '.' : '')}`; } } }
  { const sd = /^(?:please )?see (.+?) for (?:more |further |additional |full )?(?:details|information|more information|more details|instructions)([.!]?)$/i.exec(text.trim()); if (sd && !markDepth) { const sv = FORCE_TECH; FORCE_TECH = true; let o; try { { const ba = /^the (.+?) (below|above)$/i.exec(sd[1]); if (ba) { const n0 = translate(ba[1], { style: 'plain' }); o = n0 && !/[a-z]{3,}/i.test(n0) ? (ba[2].toLowerCase() === 'below' ? '아래 ' : '위의 ') + n0.replace(/[.]$/, '') : null; } else o = translate(sd[1], { style: 'plain' }); } } finally { FORCE_TECH = sv; } if (o && !/[a-z]{3,}/.test(o.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const ob = o.replace(/[.]$/, '').replace(/^위 /, '위의 ').replace(/^below /, '아래 '); const c = ob.charCodeAt(ob.length - 1) - 0xAC00; const st = STYLE[style] ?? 0; return `자세한 내용은 ${ob}${c >= 0 && c % 28 ? '을' : '를'} ${['참고하세요', '참고해', '참고하세요'][st]}${sd[2] || '.'}`; } } }
  { const te = /^(.+?),? (?:in order )?for (?:the |your |these |any )?(changes?|settings?|updates?|new settings|configuration|changes you made|modifications?) to take effect([.!]?)$/i.exec(text.trim()); if (te && !markDepth) { const main = te[1].replace(/^you (?:will )?(?:need|have) to /i, '').replace(/^you must /i, ''); const sv = FORCE_TECH; FORCE_TECH = true; let o; try { o = translate(main.replace(/^./, c => c.toUpperCase()) + '.', { style }); } finally { FORCE_TECH = sv; } const nk = { change: '변경 사항', changes: '변경 사항', setting: '설정', settings: '설정', 'new settings': '새 설정', update: '업데이트', updates: '업데이트', configuration: '구성', 'changes you made': '변경 사항', modification: '수정 사항', modifications: '수정 사항' }[te[2].toLowerCase()]; if (o && nk && !/[a-z]{3,}/.test(o.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const c = nk.charCodeAt(nk.length - 1) - 0xAC00; const st = STYLE[style] ?? 0; const body = o.replace(/^(너는|당신은) /, '').replace(/(하|해|어|아|여)?(세요|라|해라|십시오)\.?$/, m0 => m0); const need = /need|have to|must/i.test(te[1]); return `${nk}${c >= 0 && c % 28 ? '을' : '를'} 적용하려면 ${need ? body.replace(/[.]$/, '').replace(/(하세요|해라|하십시오)$/, ['해야 한다', '해야 해', '해야 해요'][st]).replace(/(으세요|세요)$/, ['야 한다', '야 해', '야 해요'][st]) : body.replace(/[.]$/, '')}${te[3] || (st === 0 ? '.' : '')}`; } } }
  { const ht = /^(?:(.+?) (shows|explains|describes|demonstrates|teaches you|walks you through|covers)|(learn|find out|see|discover)) how to (.+?)([.!]?)$/i.exec(text.trim()); if (ht && !markDepth) { const h = translate('How to ' + ht[4], { style: 'plain' }); const st = STYLE[style] ?? 0; if (h && /방법$/.test(h) && !/[a-z]{3,}/.test(h.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { if (ht[3]) return `${h}을 ${['알아보세요', '알아봐', '알아보세요'][st]}${ht[5] || '.'}`; const sk = translate(ht[1], { style: 'plain' }); if (sk && !/[a-z]{3,}/.test(sk.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const sb = sk.replace(/[.]$/, ''); const c = sb.charCodeAt(sb.length - 1) - 0xAC00; return `${sb}${c >= 0 && c % 28 ? '은' : '는'} ${h}을 ${['설명한다', '설명해', '설명해요'][st]}${ht[5] || (st === 0 ? '.' : '')}`; } } } }
  { const oa = /^(?:(.+?) (?:is|are) )?(only |not |currently not |not yet )?available (?:only )?(on|in|for) (.+?)( only)?([.!]?)$/i.exec(text.trim()); if (oa && !markDepth && oa[4].split(/\s+/).length <= 5) { const pk = translate(oa[4].replace(/^the /i, ''), { style: 'plain' }); const st = STYLE[style] ?? 0; if (pk && !/[a-z]{3,}/.test(pk.replace(/[A-Z][A-Za-z0-9]*/g, '').replace(/(iOS|macOS)/g, ''))) { const pb = pk.replace(/[.]$/, '').replace(/^(너의|네|당신의) /, ''); const neg = /not/i.test(oa[2] || ''), only = /only/i.test((oa[2] || '') + (oa[5] || '')); const loc = oa[3].toLowerCase() === 'for' ? pb + (only ? '에서만' : '에서') : pb + (only ? '에서만' : '에서'); if (oa[1]) { const sk = translate(oa[1], { style: 'plain' }); if (sk && !/[a-z]{3,}/.test(sk.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const sb = sk.replace(/[.]$/, ''); const c = sb.charCodeAt(sb.length - 1) - 0xAC00; return `${sb}${c >= 0 && c % 28 ? '은' : '는'} ${loc} ${neg ? ['사용할 수 없다', '쓸 수 없어', '사용할 수 없어요'][st] : ['사용할 수 있다', '쓸 수 있어', '사용할 수 있어요'][st]}${oa[6] || (st === 0 ? '.' : '')}`; } } else return `${loc} ${neg ? '사용할 수 없음' : '사용 가능'}${oa[6] || ''}`; } } }
  { const st0 = STYLE[style] ?? 0; const tt = text.trim().replace(/^-\s*/, ''); let m;
    if ((m = /^are you free( tonight| today| tomorrow| now| this weekend| later| on \w+day)?\?$/i.exec(tt)) && !markDepth) { const T = { ' tonight': '오늘 밤 ', ' today': '오늘 ', ' tomorrow': '내일 ', ' now': '지금 ', ' this weekend': '이번 주말에 ', ' later': '이따가 ' }[(m[1] || '').toLowerCase()] || ''; return T + ['한가하니?', '한가해?', '한가하세요?'][st0]; }
    if ((m = /^(?:it's|it is|this is|that's|that is|everything is|the app is|it's completely|it's totally) (?:completely |totally |100% )?free(?: of charge)?([.!]?)$/i.exec(tt)) && !markDepth) return ['무료다', '무료야', '무료예요'][st0] + (m[1] === '!' ? '!' : st0 === 0 ? '.' : '');
    if ((m = /^you(?:'re| are) free to go([.!]?)$/i.exec(tt)) && !markDepth) return ['가도 된다', '가도 돼', '가셔도 돼요'][st0] + (m[1] === '!' ? '!' : st0 === 0 ? '.' : ''); }
  { const aa = /(^|\b(?:a|an|the|is|was|are|were|be|been|has|have|had|its|his|her|their|my|your|our|looks?|looked|seems?|seemed|feels?|felt|sounds?|sounded|so|very|really|too) )([a-z]+) and ([a-z]+)(?=( [a-z]+)?[ .,!?]*$|( [a-z]+)[ ,])/i.exec(text); if (aa && !markDepth) { const w1 = aa[2].toLowerCase(), w2 = aa[3].toLowerCase(); const A1 = WIKI.d[w1]?.a && adjBase(w1), A2 = WIKI.d[w2]?.a && adjBase(w2); if (A1 && A2 && !VERB[w1] && !VERB[w2] && !/^(black|white|salt|pepper|bread|butter|rock|roll|safe|sound|ups|downs|more|less|on|off)$/.test(w1 + '') && !/^(white|pepper|butter|roll|sound|downs)$/.test(w2) && !/^(old new|new old|big small|small big|good bad|bad good|young old|old young|rich poor|poor rich|hot cold|cold hot|high low|low high|left right|right left|first last|last first|light dark|dark light|short long|long short|early late|late early|open closed|public private|private public|male female|wet dry|dry wet|fast slow|slow fast|black white|present future|past present|current future|front back|top bottom|upper lower|inner outer|internal external|positive negative|true false|living dead|alive dead)$/.test(w1 + ' ' + w2)) { const t2 = text.slice(0, aa.index + aa[1].length) + text.slice(aa.index + aa[1].length + aa[2].length + 5); const r = translate(t2, { style }); const c1 = (connect(A1, { conn: 'go', tense: 'pres', mood: 'decl' }) || '').replace(/\([^)]*\)/g, ''); if (r && c1 && !/[a-z]{3,}/.test(r.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const dp = x => x && x.replace(/\([^)]*\)/g, ''); const ats = [attrib(A2), ...(WIKI.d[w2]?.a || []).map(x => /다$/.test(x) ? attrib(x) : x)].filter(Boolean).map(dp); const at = ats.find(x => r.split(x).length === 2); if (at) return r.replace(at, `${c1} ${at}`); const ws = r.split(' '); const a2s = [A2, ...(WIKI.d[w2]?.a || [])].map(x => dp(x).split(' ').at(-1)[0]); if (!/^(a|an|the|its|his|her|their|my|your|our)\s*$/i.test(aa[1].trim()) && ws.length >= 2 && a2s.includes(ws.at(-1)[0]) && /[다요어아야해지][.!?]?$/.test(ws.at(-1))) { ws.splice(ws.length - 1, 0, c1); return ws.join(' '); } } } } }
  { const dh = /^(?:don't|do not|dont) have (?:an? |any )?(.+?)\?(.*)$/i.exec(text.trim()); if (dh && !markDepth && dh[1].split(/\s+/).length <= 3) { const n = translate(dh[1], { style: 'plain' }); const st = STYLE[style] ?? 0; if (n && !/[a-z]{3,}/.test(n.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const nb = n.replace(/[.]$/, ''); const rest = dh[2].trim() ? ' ' + translate(dh[2].trim(), { style }) : ''; return `${josa(nb, J.subj)} ${['없나요?', '없어?', '없으신가요?'][st]}${rest}`; } } }
  { const np = /^(\d[\d,.]*(?:\s?[a-zA-Z]{1,3})?) \(([^()]{1,40})\)$/.exec(text.trim()); if (np && !markDepth) { const k = translate(np[2], { style: 'plain' }); if (k && !/[a-z]{3,}/.test(k.replace(/[A-Z][A-Za-z0-9]*/g, ''))) return `${np[1]} (${k.replace(/[.]$/, '')})`; } }
  { const gr = /^(I|you|he|she|we|they|[A-Z][a-z]+|my (?:son|daughter|brother|sister)) (am|is|are|was|were|'m|'s|'re) in (?:the )?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|\d{1,2}(?:st|nd|rd|th)) grade([.!?]?)$/i.exec(text.trim().replace(/^(I|you|he|she|we|they)'(m|s|re)\b/i, (m0, p, v) => p + ' ' + { m: 'am', s: 'is', re: 'are' }[v.toLowerCase()])); if (gr && !markDepth) { const ON = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12 }; const n = ON[gr[3].toLowerCase()] || parseInt(gr[3]); const SJ = { i: '나는', you: '너는', he: '그는', she: '그녀는', we: '우리는', they: '그들은' }; let sj = SJ[gr[1].toLowerCase()]; if (!sj) { const k = translate(gr[1], { style: 'plain' }); sj = k ? josa(k.replace(/[.]$/, ''), J.topic) : null; } const st = STYLE[style] ?? 0, past = /^(was|were)$/i.test(gr[2]); if (sj && n) return `${sj} ${n}학년${past ? ['이었다', '이었어', '이었어요'][st] : ['이다', '이야', '이에요'][st]}${gr[4] === '?' ? '?' : st === 1 ? '' : '.'}`; } }
  { const OP = { year: '지난 1년 동안', month: '지난 한 달 동안', week: '지난 한 주 동안', decade: '지난 10년 동안', 'few years': '지난 몇 년 동안', 'few months': '지난 몇 달 동안', 'few weeks': '지난 몇 주 동안', 'few days': '지난 며칠 동안', years: '지난 몇 년 동안', months: '지난 몇 달 동안' }; const RX = '(?:over|in|during) the (?:past|last) (year|month|week|decade|few years|few months|few weeks|few days)'; const a1 = new RegExp('^' + RX + ',? (.+)$', 'i').exec(text.trim()), a2 = new RegExp('^(.+?),? ' + RX + '([.!?]?)$', 'i').exec(text.trim()); if ((a1 || a2) && !markDepth) { const w = (a1 ? a1[1] : a2[2]).toLowerCase(), body = a1 ? a1[2] : a2[1] + (a2[3] || ''); if (body.split(/\s+/).length >= 2) { const r = translate(body.charAt(0).toUpperCase() + body.slice(1), { style }); if (r && !/[a-z]{3,}/.test(r.replace(/[A-Z][A-Za-z0-9]*/g, ''))) return `${OP[w]} ${r}`; } } }
  { const fd = /^(.+?),? for (?:more )?(?:details|information|more info)([.!]?)$/i.exec(text.trim()); if (fd && !markDepth && fd[1].split(/\s+/).length >= 2 && /^(check|see|read|refer to|visit|consult|look at|review|open|run|contact)\b/i.test(fd[1])) { const r = translate(fd[1] + (fd[2] || '.'), { style }); if (r && !/[a-z]{3,}/.test(r.replace(/[A-Z][A-Za-z0-9]*/g, ''))) return `자세한 내용은 ${r}`; } }
  { const st = /^([A-Za-z][A-Za-z-]*(?: [a-z][a-z-]*)?) (complete|completed|failed|unsuccessful|successful|found|unreachable|offline|online|available|unavailable|required|lost|saved|deleted|updated|copied|enabled|disabled|expired|denied|pending|in progress|abandoned|locked|unlocked|archived|merged|cancelled|canceled|rejected|approved|closed|opened)([.!]?)$/.exec(text.trim()); if (st && !markDepth && !/(?:^| )not(?: |$)/i.test(st[1]) && !(/^[a-z]/.test(st[1]) && (st[2] === 'in progress' || st[3]) ) && !(/^[a-z]/.test(st[1]) && (w => VERB[w] || TECH_VERB[w] || /ing$|ly$/.test(w) || WIKI.d[w]?.v && !WIKI.d[w]?.n)(st[1].split(' ')[0]) || st[1].split(' ').some(w => /ly$/.test(w))) && !/^(?:I|You|He|She|It|We|They|This|That|The|A|An|My|Your|His|Her|Our|Their|Everything|Nothing|Something|Everyone|Someone|Help|is|are|was|were|be|not|all|any|no)\b/i.test(st[1])) { const sfS = FORCE_TECH; FORCE_TECH = true; let n; try { n = translate(st[1].toLowerCase(), { style: 'plain' }); } finally { FORCE_TECH = sfS; } const K = { complete: '완료', completed: '완료', failed: '실패', unsuccessful: '실패', found: '발견됨', unreachable: '연결할 수 없음', offline: '오프라인', online: '온라인', successful: '성공', available: '사용 가능', required: '필요', lost: /^connection$/i.test(st[1]) ? '끊김' : '손실', saved: '저장됨', deleted: '삭제됨', updated: '업데이트됨', copied: '복사됨', enabled: '활성화됨', disabled: '비활성화됨', expired: '만료됨', denied: '거부됨', pending: '대기 중', 'in progress': '진행 중', unavailable: '사용할 수 없음', closed: '닫힘', opened: '열림', abandoned: '포기됨', locked: '잠김', unlocked: '잠금 해제됨', archived: '보관됨', merged: '병합됨', cancelled: '취소됨', canceled: '취소됨', rejected: '거부됨', approved: '승인됨' }[st[2]]; if (n && /^[가-힣A-Za-z0-9 ]+$/.test(n) && !/[a-z]{3,}/.test(n.replace(/[A-Z][A-Za-z0-9]*/g, '')) && !/(하세요|하다|해라|한다)$/.test(n)) return st[2] === 'unavailable' ? `${josa(n, J.obj)} ${K}` : `${n} ${K}`; } }
  { const g1 = /^([A-Z][a-z]+ing)(?:\.|\.\.\.|…)$/.exec(text.trim()); if (g1 && !markDepth) { const g = translate(g1[1].toLowerCase() + '...', { style: 'plain' }); if (g && /^[가-힣 ]+ 중\.\.\.$/.test(g)) return g.replace(/\.\.\.$/, '') + (/\.\.\.|…/.test(text) ? '...' : '.'); } }
  { const lw = /^([A-Z][a-z]+ing)(?:\.\.\.|…)?, please wait([.!]?)$/.exec(text.trim()); if (lw && !markDepth) { const g = translate(lw[1].toLowerCase() + '...', { style: 'plain' }); if (g && /^[가-힣 ]+ 중\.\.\.$/.test(g)) return `${g.replace(/\.\.\.$/, '')}입니다. 잠시 기다려 주세요.`; } }
  { const rt = /^(restart|reload|refresh|relaunch|reboot|log in|sign in|upgrade|update|reconnect) to ([a-z][^.!?,]{1,40})([.!]?)$/i.exec(text.trim()); if (rt && !markDepth) { const sfR = FORCE_TECH; FORCE_TECH = true; let r2; try { r2 = translate(`To ${rt[2]}, ${rt[1].toLowerCase()}.`, { style }); } finally { FORCE_TECH = sfR; } if (r2 && !/[a-z]{3,}/.test(r2.replace(/[A-Z][A-Za-z0-9]*/g, '')) && /려면/.test(r2)) return rt[3] ? r2 : r2.replace(/[.]$/, ''); } }
  { const NT = x => { const sf = FORCE_TECH; FORCE_TECH = true; try { const r = translate(x, { style: 'plain' }); return r && /^[가-힣A-Za-z0-9 ]+$/.test(r) && !/[a-z]{3,}/.test(r.replace(/[A-Z][A-Za-z0-9]*/g, '')) && !/(하세요|하다|해라|한다)$/.test(r) ? r : null; } finally { FORCE_TECH = sf; } };
    const sb2 = /^(sort|filter|group|order) by ([a-z][a-z ]{1,30}?)$/i.exec(text.trim()); if (sb2 && !markDepth) { const n = NT(sb2[2].toLowerCase()); if (n) { const v = sb2[1].toLowerCase(); return /^(sort|order)$/.test(v) ? `${n}순 정렬` : `${n}별 ${v === 'filter' ? '필터' : '그룹화'}`; } }
    const sr = /^search results for (["“'][^"”']{1,40}["”'])$/i.exec(text.trim()); if (sr && !markDepth) return `${sr[1]}에 대한 검색 결과`;
    const lu = /^last (updated|modified|saved|edited|synced|seen) (\d+|an?|one) (second|minute|hour|day|week|month|year)s? ago$/i.exec(text.trim()); if (lu && !markDepth) { const N = /^(an?|one)$/i.test(lu[2]) ? '1' : lu[2]; const U = { second: '초', minute: '분', hour: '시간', day: '일', week: '주', month: '개월', year: '년' }[lu[3].toLowerCase()]; return `${N}${U} 전 ${{ updated: '업데이트됨', modified: '수정됨', saved: '저장됨', edited: '편집됨', synced: '동기화됨', seen: '접속' }[lu[1].toLowerCase()]}`; }
    const rm = /^remaining ([a-z]+)(:.*)?$/i.exec(text.trim()); if (rm && !markDepth) { const n = NT(rm[1].toLowerCase()); if (n) { const tail = rm[2] ? ': ' + (translate(rm[2].slice(1).trim(), { style }) || rm[2].slice(1).trim()) : ''; return `남은 ${n}${tail}`; } }
    const ns = /^no ([a-z][a-z ]{1,30}?) (selected|available|yet)([.!]?)$/i.exec(text.trim()); if (ns && !markDepth) { const n = NT(ns[1].toLowerCase()); if (n) return ns[2].toLowerCase() === 'yet' ? `아직 ${n} 없음` : `${{ selected: '선택된', available: '사용 가능한' }[ns[2].toLowerCase()]} ${n} 없음`; } }
  if (/^not found$/i.test(text.trim()) && !markDepth) return '찾을 수 없음';
  { const du = /^due (next \w+|this \w+|tomorrow|today|on \w+(?: \d+)?|by \w+(?: \d+)?|in \d+ \w+)$/i.exec(text.trim()); if (du && !markDepth) { const t = translate(du[1].replace(/^(?:on|by) /i, ''), { style: 'plain' }); if (t && !/[a-z]{3,}/.test(t.replace(/[A-Z][A-Za-z0-9]*/g, ''))) return t.replace(/[.]$/, '').replace(/에$/, '') + '까지'; } }
  { const ft = /^failed to ([a-z]+(?: [^.]{1,60}?)?)([.!]?)$/i.exec(text.trim()); if (ft && !markDepth) { const sfF = FORCE_TECH; FORCE_TECH = true; let h; try { h = translate('How to ' + ft[1], { style: 'plain' }); } finally { FORCE_TECH = sfF; } if (h && / ?방법$/.test(h) && !/[a-z]{3,}/.test(h.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const b = h.replace(/ ?방법$/, ''); const dot = ft[2] === '.'; return /는$/.test(b) ? `${b} 데 ${dot ? '실패했습니다.' : '실패함'}` : dot ? `${b}에 실패했습니다.` : `${b} 실패`; } } }
  { const to = /^(?:(?:the )?(.+?) )?timed out([.!]?)$/i.exec(text.trim()); if (to && !markDepth && (!to[1] || to[1].split(/\s+/).length <= 4)) { if (!to[1]) return '시간 초과' + (to[2] === '.' ? '.' : ''); const n = translate(to[1], { style: 'plain' }); if (n && !/[a-z]{3,}/.test(n.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const nb = n.replace(/[.]$/, ''); return to[2] === '.' ? `${josa(nb, J.subj)} 시간을 초과했습니다.` : `${nb} 시간 초과`; } } }
  { const nf = /^(?:error: )?(?:the )?(.+?) (?:was |were |is |are )?not found([.!]?)$/i.exec(text.trim()); if (nf && !markDepth && nf[1].split(/\s+/).length <= 4 && !/\b(i|you|we|they|he|she)\b/i.test(nf[1])) { const n = translate(nf[1], { style: 'plain' }); if (n && !/[a-z]{3,}/.test(n.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const nb = n.replace(/[.]$/, ''); return nf[2] === '.' ? `${josa(nb, J.obj)} 찾을 수 없습니다.` : `${josa(nb, J.obj)} 찾을 수 없음`; } } }
  { const om = /^(?:error: )?out of (memory|disk space|space|storage)([.!]?)$/i.exec(text.trim()); if (om && !markDepth) { const k = { memory: '메모리', 'disk space': '디스크 공간', space: '공간', storage: '저장 공간' }[om[1].toLowerCase()]; return om[2] === '.' ? `${josa(k, J.subj)} 부족합니다.` : `${k} 부족`; } }
  { const vq = /^(?:do you want to |would you like to )?(delete|remove|save|discard|overwrite|replace|close|open|restart|reset|restore|install|uninstall|update|download|upload|cancel|continue|quit|exit|apply|keep|move|copy|rename|clear|empty|reload|retry|send|submit|publish|sign out|log out|leave|proceed|import|export|merge|revert|undo|enable|disable) ([^?]{0,50})\?$/i.exec(text.trim()); const vq0 = /^(?:do you want to |would you like to )?(delete|remove|save|discard|overwrite|replace|close|restart|reset|restore|install|update|cancel|continue|quit|exit|apply|reload|retry|send|submit|proceed|sign out|log out|leave|undo)\?$/i.exec(text.trim()); const q = vq || vq0; if (q && !markDepth) { const r = translate(`Are you sure you want to ${q[1].toLowerCase()}${vq ? ' ' + vq[2] : ''}?`, { style }); if (r && /하시겠습니까\?$|할래\?$|하시겠어요\?$|겠습니까\?$/.test(r) && !/[a-z]{3,}/.test(r.replace(/[A-Z][A-Za-z0-9]*/g, ''))) return r.replace(/^정말 /, ''); } }
  { const ml = /^(.+?) (?:must|should) be at least (\d+) (characters?|digits?|letters?|chars?)(?: long| in length)?([.!]?)$/i.exec(text.trim()); if (ml && !markDepth && ml[1].split(/\s+/).length <= 4) { const n = translate(ml[1].replace(/^(your|the) /i, ''), { style: 'plain' }); if (n && !/[a-z]{3,}/.test(n.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const nb = n.replace(/[.]$/, '').replace(/^(네|너의|당신의) /, ''); const u = /^dig/i.test(ml[3]) ? '자리' : '자'; return `${josa(nb, J.topic)} ${ml[2]}${u} 이상이어야 합니다.`; } } }
  { const at = /^(?:the |this |that |your )?(.+?) (?:is|are) already (taken|in use|registered|used|exists?)([.!]?)$/i.exec(text.trim()); if (at && !markDepth && at[1].split(/\s+/).length <= 3) { const n = translate(at[1], { style: 'plain' }); if (n && !/[a-z]{3,}/.test(n.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const nb = n.replace(/[.]$/, ''); const pre = /^(this|that) /i.test(text.trim()) ? (/^this/i.test(text.trim()) ? '이 ' : '그 ') : ''; const k = /^(taken|in use|used)$/i.test(at[2]) ? '이미 사용 중입니다.' : /^reg/i.test(at[2]) ? '이미 등록되어 있습니다.' : '이미 있습니다.'; return `${pre}${josa(nb, /있습니다/.test(k) && !/등록/.test(k) ? J.subj : J.topic)} ${k}`; } } }
  { const cu = /^(.+?) (?:cannot|can't|can not) be undone([.!]?)$/i.exec(text.trim()); if (cu && !markDepth) { const sk = translate(cu[1], { style: 'plain' }); if (sk && !/[a-z]{3,}/.test(sk.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const sb = sk.replace(/[.]$/, ''); const c = sb.charCodeAt(sb.length - 1) - 0xAC00; const st = STYLE[style] ?? 0; return `${sb}${c >= 0 && c % 28 ? '은' : '는'} ${cu[2] ? ['되돌릴 수 없습니다.', '되돌릴 수 없어.', '되돌릴 수 없어요.'][st] : '되돌릴 수 없음'}`; } } }
  { const ld = /^([A-Z]?[a-z]+)ing(\.\.\.|…)$/.exec(text.trim()); if (ld && !markDepth) { const b = ld[1].toLowerCase(); const cands = [b, b + 'e', b.replace(/(.)\1$/, '$1')]; const v = cands.find(x => TECH_VERB[x]) || cands.find(x => VERB[x]); const kb = v && (TECH_VERB[v] || VERB[v]?.b); if (kb && /다$/.test(kb)) return kb.replace(/다$/, '는 중') + ld[2]; } }
  { const nf = /^no (.+?) (?:was |were )?found([.!]?)$/i.exec(text.trim()); if (nf && !markDepth) { const sv = FORCE_TECH; FORCE_TECH = true; let n; try { n = translate(nf[1], { style: 'plain' }); } finally { FORCE_TECH = sv; } if (n && !/[a-z]{3,}/.test(n.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const nb = n.replace(/[.]$/, ''); const c = nb.charCodeAt(nb.length - 1) - 0xAC00; return `${nb}${c >= 0 && c % 28 ? '을' : '를'} 찾을 수 ${nf[2] ? '없습니다.' : '없음'}`; } } }
  { const up = /^(Updated|Modified|Created|Edited|Posted|Saved|Deleted|Added|Published|Uploaded|Changed|Last seen|Joined) ((?:about |over |almost )?(?:\d+|an?|one) (?:second|minute|hour|day|week|month|year)s? ago|just now|yesterday|today)$/i.exec(text.trim()); if (up && !markDepth) { const t = up[2].toLowerCase().replace(/^(about|over|almost) /, '').replace(/^(an?|one) /, '1 '); const U = { second: '초', minute: '분', hour: '시간', day: '일', week: '주', month: '개월', year: '년' }; const tm = /^(\d+) (\w+?)s? ago$/.exec(t); const tk = tm ? `${tm[1]}${U[tm[2]]} 전` : { 'just now': '방금', yesterday: '어제', today: '오늘' }[t]; const VK = { updated: '업데이트됨', modified: '수정됨', created: '생성됨', edited: '편집됨', posted: '게시됨', saved: '저장됨', deleted: '삭제됨', added: '추가됨', published: '게시됨', uploaded: '업로드됨', changed: '변경됨', 'last seen': '마지막 접속', joined: '가입' }; if (tk) return `${tk} ${VK[up[1].toLowerCase()]}`; } }
  { const ay = /^are you sure (?:you want )?to (.+?)\?$/i.exec(text.trim()); if (ay && !markDepth) { const r = translate(ay[1].replace(/^./, c => c.toUpperCase()) + '.', { style: 'plain' }); const m = /^(.*?)(으)?세요\.$/.exec(r || ''); if (m && !/[a-z]{3,}/.test(r.replace(/[A-Z][A-Za-z0-9]*/g, ''))) return `정말 ${m[1]}${m[2] || ''}시겠습니까?`; } }
  { const hb = /^(.+?) (?:has|have) been ([a-z]+ed|[a-z]+en|sent|set|reset|put|built|made|done|lost|found|kept)([.!]?)$/i.exec(text.trim()); if (hb && !markDepth && hb[1].split(/\s+/).length <= 5) { const w = hb[2].toLowerCase(); const PV = { saved: '저장', deleted: '삭제', updated: '업데이트', sent: '전송', created: '생성', changed: '변경', removed: '제거', added: '추가', uploaded: '업로드', downloaded: '다운로드', installed: '설치', uninstalled: '제거', submitted: '제출', cancelled: '취소', canceled: '취소', reset: '초기화', copied: '복사', moved: '이동', published: '게시', disabled: '비활성화', enabled: '활성화', verified: '인증', confirmed: '확인', approved: '승인', rejected: '거부', restored: '복원', archived: '보관', completed: '완료', applied: '적용', blocked: '차단', unlocked: '잠금 해제', locked: '잠금', renamed: '이름 변경', modified: '수정', imported: '가져오기', exported: '내보내기', scheduled: '예약', processed: '처리', received: '수신', registered: '등록', activated: '활성화', deactivated: '비활성화', expired: '만료', suspended: '정지', paid: '결제', refunded: '환불', shipped: '배송', delivered: '배달' }; if (PV[w]) { const sv = FORCE_TECH; FORCE_TECH = true; let sk; try { sk = translate(hb[1], { style: 'plain' }); } finally { FORCE_TECH = sv; } if (sk && !/[a-z]{3,}/.test(sk.replace(/[A-Z][A-Za-z0-9]*/g, ''))) { const sb = sk.replace(/[.]$/, '').replace(/^(네|너의|당신의) /, ''); const c = sb.charCodeAt(sb.length - 1) - 0xAC00; const st = STYLE[style] ?? 0; return `${sb}${c >= 0 && c % 28 ? '이' : '가'} ${PV[w]}${['되었습니다', '됐어', '되었어요'][st]}${hb[3] || (st === 0 ? '.' : '')}`; } } } }
  { const ln = /^(?:released |distributed )?(?:licensed|license) (?:under|:) (?:the )?([A-Za-z0-9 .-]+?)(?: licen[cs]e)?\.?$/i.exec(text.trim()); if (ln && !markDepth && ln[1].split(/\s+/).length <= 4) return `${ln[1].replace(/\b[a-z]{2,4}\b/g, w => CASE_FIX[w] || w.toUpperCase())} 라이선스`; }
  { const lu = /^(.+?) (?:is|are) (?:released |distributed |licensed )?(?:licensed )?under (?:the )?(.+?(?:License|Licence|license|GPL|LGPL|AGPL|MIT|BSD|Apache[^.]*?))(?: \(.*?\))?\.?$/.exec(text.trim()); if (lu && !markDepth) { const sk = translate(lu[1], { style: 'plain' }); const lk = lu[2].replace(/\b[Ll]icen[cs]e\b/, '라이선스').replace(/\s+/g, ' '); if (sk && !/[a-z]{3,}/.test(sk)) { const sb = sk.replace(/[.]$/, ''); const c = sb.charCodeAt(sb.length - 1) - 0xAC00; const lc = lk.charCodeAt(lk.length - 1) - 0xAC00; const st = STYLE[style] ?? 0; return `${sb}${c >= 0 && c % 28 ? '은' : '는'} ${lk}${lc >= 0 && lc % 28 ? '을' : '를'} ${['따른다.', '따라.', '따라요.'][st]}`; } } }
  if (!markDepth && /^\s*[A-Za-z][A-Za-z0-9'&/ -]{0,30}?:\s+\S/.test(text) && !/[Zz]q[xy][aeiou]/.test(text)) { const r = colonSplit(text, style); if (r != null) return r; }
  if (!markDepth && !/[Zz]q[xy][aeiou]/.test(text) && !/^\d+(?:\s?[x×]\s?\d+)?\s?dpi\b/i.test(text.trim())) { UNIT_RE.lastIndex = 0; if (UNIT_RE.test(text) || /`[^`]+`|\b(?:Mr|Mrs|Ms|Miss|Dr|Prof|Mx)\.? [A-Z][a-z]|\w\.\w+\(|\w\(\)|\.(?:ts|tsx|js|jsx|mjs|json|md|py|java|kt|yml|yaml|xml|html|css|db|txt|sh|go|rs|sql|csv|env|log|toml|gradle)\b|\b(?:localhost|127\.0\.0\.1):\d|\b[A-Z][a-z0-9]+[A-Z][a-z0-9]+|\b[a-z]+[A-Z][a-z0-9]+|\b(?:Spring|Excel|PowerPoint|Photoshop|Chrome|Firefox|Safari|Xcode|IntelliJ|Gradle|Maven|Docker|Kubernetes|React|Vue|Angular|Django|Flask|Rails|Express|NestJS|Nest|Kotlin|Swift|Rust|Redis|Kafka|Nginx|Jenkins|Terraform|Webpack|Vite|Svelte|Laravel|Electron|Flutter|Jest|Babel|ESLint|Prettier|Homebrew|Postman|Slack|Jira|Notion|Figma|Datadog|Sentry|Vercel|Netlify|Heroku|AWS|Azure|GCP)\b|\b[A-Z][A-Za-z]*\.(?:js|ts|net|io|py)\b|\b[1-5]\d\d (?:error|status|response|code|page|redirect)|\b(?:error|status|HTTP) [1-5]\d\d\b|\.NET|\d\+|\d or (?:later|higher|above|newer|greater)\b|\b(?:Windows|macOS|MacOS|iOS|iPadOS|Linux|Android|Ubuntu|Debian|Fedora|CentOS|FreeBSD|ChromeOS)\b|:\/\/|@[\w-]+\.|(?:^|\s)(?:~|\.{1,2})?\/[\w.]|\b[A-Z]:\\|\b(?:Ctrl|Alt|Shift|Cmd|Command|Option|Win|Super|Meta|Fn)\s?\+|[A-Z]\w* (?:>|→|›) [A-Z]|["“][A-Z][\w' -]{0,30}["”]|\S \([^()]{1,60}\)|\d\s?%|\d\.\d|[A-Za-z]\d|\d,\d{3}\b|\d[-\/]\d|\d(?:st|nd|rd|th)\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d|\d (?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(text)) { UNIT_RE.lastIndex = 0; const r = unitWrap(text, style); UNIT_RE.lastIndex = 0; if (r != null) return r; } }
  text = text.replace(/\bfrom (\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) (?:until|till) (\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi, 'from $1 to $2');
  { const NW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }; const nm = /^((?:\d+|One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten|one|two|three|four|five|six|seven|eight|nine|ten)(?:,? (?:and )?(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten))*)(,? etc\.?)? (is|are) ([\s\S]+?)([.!]?)$/.exec(text.trim()); if (nm && !markDepth && !NUM_DEPTH) { NUM_DEPTH++; try { const nums = nm[1].split(/,? (?:and )?|, /).map(x => NW[x.toLowerCase()] ?? x).filter(Boolean); const subj = nums.join(', ') + (nm[2] ? ' 등' : ''); const r = translate(`${nm[3] === 'are' ? 'They are' : 'It is'} ${nm[4]}${nm[5] || '.'}`, { style }); if (r && /[가-힣]/.test(r) && !/[a-z]{3,}/.test(r)) { const last = String(nums.at(-1)); const JB = { 0: 1, 1: 1, 3: 1, 6: 1, 7: 1, 8: 1, 10: 1 }; const jong = nm[2] ? true : JB[+last.slice(-1) === 0 && last.length > 1 ? 10 : +last.slice(-1)] === 1; return `${subj}${jong ? '은' : '는'} ${r.replace(/^(그들은|그것은|그건)\s*/, '')}`; } } finally { NUM_DEPTH--; } } }
  if (/\[\[\s*\/?\s*x?\d+\s*\]\]/.test(text) && !markDepth) { const r = markWrap(text, style); if (r != null) return r; }
  { if (!markDepth) { const tm = /^(There (?:is|are|was|were)|(?:I|You|We|They|He|She|Tom|Mary) (?:have|has|had)) (too|so) (much|many) ([a-z]+(?: [a-z]+)?)([.!]?)$/.exec(text.trim()); if (tm) { const N = tm[4].split(' ').map(x => (typeof NOUN[x] === 'string' ? NOUN[x] : null) || nounKo(x) || nounKo(sgEn(x)) || (WIKI.d[x]?.n?.[0] || WIKI.d[sgEn(x)]?.n?.[0] || null)); if (N.every(Boolean)) { const sw = tm[1].split(' ')[0].toLowerCase(), past = /\b(was|were|had)$/.test(tm[1]); const SJ = { i: '나는', you: '너는', we: '우리는', they: '그들은', he: '그는', she: '그녀는', tom: '톰은', mary: '메리는' }; const n = N.join(' '); const sI = STYLE[style] ?? 0; const end = past ? ['많았다', '많았어', '많았어요'][sI] : ['많다', '많아', '많아요'][sI]; return `${sw === 'there' ? '' : SJ[sw] + ' '}${josa(n, J.subj)} ${tm[2].toLowerCase() === 'so' ? '정말' : '너무'} ${end}${tm[5] === '!' ? '!' : '.'}`.replace(/요\.$/, '요.'); } } } }
  { const aq = /^(Will|Would|Do|Did|Can|Could|Should|Shall) (you|we|they|he|she|I) (.+?),? or (.+?)\?$/.exec(text.trim()); if (aq && !markDepth) { const t1 = tokens(aq[3]), t2 = tokens(aq[4]); if (t2[0] && t1[0] && VERB[lemma(t2[0])] && VERB[lemma(t1[0])] && !PRON[t2[0]] && !DET[t2[0]] && t2[0] !== 'not') { const q1 = translate(`${aq[1]} ${aq[2]} ${aq[3]}?`, { style }), q2 = translate(`${aq[1]} ${aq[2]} ${aq[4]}?`, { style }); if (q1 && q2 && !/[a-z]{3,}/.test(q1 + q2)) return `${q1.replace(/\?$/, '')}, ${q2.replace(/^(너는|당신은|네가|당신이) /, '')}`; } } }
  { const cp = /^(Couldn't|Could|Wouldn't|Would|Shouldn't|Should) you(?: have|'ve) (at least |just |even )?([a-z]+)\b(.*)\?$/.exec(text.trim()); if (cp && !markDepth) { const pp = cp[3]; const b0 = PARTICIPLE[pp] || IRREG_PAST[pp] || (/ed$/.test(pp) ? [pp.replace(/ed$/, ''), pp.replace(/d$/, ''), pp.replace(/(.)\1ed$/, '$1'), pp.replace(/ied$/, 'y')].find(x => VERB[x] || TECH_VERB[x]) : null); if (b0) { const r = translate(`${cp[1]} you ${cp[2] || ''}${b0}${cp[4]}?`, { style }); if (r && /[가-힣]/.test(r)) return r.replace(/(수|거) (없|있)니\?$/, '$1 $2었니?').replace(/(수|거) (없|있)어\?$/, '$1 $2었어?').replace(/(수|거) (없|있)어요\?$/, '$1 $2었어요?'); } } }
  if (!markDepth && /^\d+(?:\s?[x×]\s?\d+)?\s?dpi\b/i.test(text.trim())) { const ps = text.trim().split(/,\s*/); const out = ps.map(p => /\d\s?dpi$|^\d+(?:\s?[x×]\s?\d+)?\s?dpi$/i.test(p) ? p : PRINT_PIECE[p.toLowerCase()] || null); if (out.every(Boolean)) return out.join(', '); }
  TOP_LOWER = text === text.toLowerCase() && !/[.!?:;,]/.test(text) && text.trim().split(/\s+/).length <= 5;
  SENT_TECH = FORCE_TECH || DOC_TECH || TOP_LOWER || techCount(text) >= 1;
  if (!markDepth) { CUR_SRC = text.toLowerCase(); CUR_RAW = text; }
  const st = STYLE[style] ?? 0;
  const whole = MEMORY.get(norm(text)) || MEMORY.get(memKey(text));
  if (whole?.[st]) return whole[st];
  if (!/[.!?]\s*$/.test(text) && UI_MEM.has(memKey(text))) return UI_MEM.get(memKey(text));
  const out0 = shouldQFix(text, stateFix(text, wrongFix(text, takeFix(text, clearFix(text, fullFix(text, negFix(offerFix(text, askFix(emptyGuard(text, translate0(text, st))), st))))))));
  if (TOP_LOWER && /^[a-z]+$/.test(text.trim()) && TECH_NOUN[text.trim()] && /^(type|types|help|link|links|history|form|forms|post|posts|section|sections|talk|right|left|view|details|content|bug|bugs|mail|request|requests|count|job|usage|track|creation|web|rule|rules|points|units|sound|attribute|center|detail|timeout|rights|reports|formatting|dialog|tray|playlist|priority|extension|subject|grid|toggle)$/.test(text.trim())) return TECH_NOUN[text.trim()];
  if (TOP_LOWER && /^(main|normal|total)$/.test(text.trim())) return { main: '메인', normal: '일반', total: '총' }[text.trim()];
  if (TOP_LOWER && /^[a-z]+$/.test(text.trim()) && /(어라|아라|여라|해라|거라|라|하세요|해|세요|[^가-힣 ]?[가-힣][아어])$/.test(out0) && (!/ /.test(out0) || TECH_VERB[text.trim()] && out0.startsWith(TECH_VERB[text.trim()].replace(/하다$/, '').split(' ')[0])) && (VERB[text.trim()] || TECH_VERB[text.trim()])) { const ko = TECH_VERB[text.trim()] || VERB[text.trim()].b; if (ko) return /하다$/.test(ko) ? ko.slice(0, -2) : ko.replace(/다$/, '기'); }
  { const sd = /^-?\s*([A-Za-z][a-z]+)((?:\.\.\.|[.?!…])*)$/.exec(text.trim()); if (sd && typeof out0 === 'string') { const e = WIKI.d[sd[1].toLowerCase()]; const k = e?.p?.[0] || e?.n?.[0]; if (typeof k === 'string' && /^[가-힣]+다$/.test(k) && out0.replace(/[.?!…]+$/, '') === k.slice(0, -1)) return k + (sd[2] === '.' ? '' : sd[2]); } }
  { const sw = /^-?\s*([a-z][a-z]+)((?:\.\.\.|[.?!…])+)$/i.exec(text.trim()); if (sw && typeof out0 === 'string' && /[a-z]{2,}/i.test(out0)) { const w = sw[1].toLowerCase(), e = WIKI.d[w]; const ko = e?.p?.[0] || (e?.g && !e.v && !e.a && e.n?.[0]) || (!e && !WIKI.d[w.replace(/e?s$/, '')] && !/(ed|ing)$/.test(w) && !VERB[w] && !NOUN[w] && !ADJ[w] && !ADV[w] && !PRON[w] && !IRREG_PAST[w] && !PARTICIPLE[w] && w.length <= 9 && !/^(misc|min|max|sec|secs|hr|hrs|approx|etc|vol|pg|ref|fig|ver|rev|dept|est|avg|abs|init|info|config|temp|tmp|dir|src|dst|msg|img|doc|docs|pkg|lib|bin|env|var|str|int|num|qty|amt|ack|nack|stat|stats|usr|sys|ctrl|alt|cmd|esc|del|ins|tab|pos|desc|asc|prev|req|res|ok|gb|mb|kb)$/.test(w) ? translit(w) : null); if (ko && /^[가-힣]+$/.test(ko)) return ko + (sw[2] === '.' ? '' : sw[2]); } }
  if (TOP_LOWER && typeof out0 === 'string' && /^[a-z]+$/.test(out0.trim()) && TECH_ADJ[out0.trim()] && /^[가-힣 ]+$/.test(TECH_ADJ[out0.trim()])) return TECH_ADJ[out0.trim()].replace(/(된|한)$/, '').trim();
  if (typeof out0 === 'string' && /[a-z]/.test(out0) && /[가-힣]/.test(out0)) return out0.replace(/(?<![A-Za-z0-9-])[a-z][a-z0-9]*(?![A-Za-z0-9-])/g, (w, at, str) => { if (CASE_FIX[w]) return CASE_FIX[w]; const ta = TECH_ADJ[w]; if (ta && SENT_TECH && /^[가-힣 ]+$/.test(ta)) { const end = /^[\s.?!]*$/.test(str.slice(at + w.length)); return end ? ta.replace(/(된|한)$/, '').replace(/ 가능$/, ' 가능').trim() || ta : ta; } if (ADV[w] && /ly$/.test(w) && /^[가-힣 ]+$/.test(ADV[w])) return ADV[w]; return w; });
  return out0;
}
// 영어 이름 → 한글 음역(관용 표기 근사). 짧은 이름 위주
const TL_CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ', TL_JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ', TL_JONG = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';
const tlSyl = (c, v, j = ' ') => String.fromCharCode(0xac00 + TL_CHO.indexOf(c) * 588 + TL_JUNG.indexOf(v) * 28 + TL_JONG.indexOf(j));
const TL_VOW = /^(eau|ee|ea|oo|ou|ow|ew|ai|ay|ei|ey|oy|oi|au|aw|ie|ue|ui|oa|a|e|i|o|u|y)/;
const TL_CONS = /^(sch|tch|ch|sh|th|ph|ck|ng|qu|wh|gh|kn|wr|ll|ss|tt|nn|mm|pp|rr|ff|dd|bb|gg|zz|cc|[bcdfghjklmnpqrstvwxz])/;
export function translit(w0) {
  let w = w0.toLowerCase(); if (!/^[a-z]{2,12}$/.test(w)) return null;
  // 1) 토큰화
  let magic = false, tailS = false;
  if (/[^aeiouys]es$/.test(w) && /[aeiou][^aeiouy]es$/.test(w) && w.length > 4) { w = w.slice(0, -1); tailS = true; }
  if (/(ll|nn|tt|ss|rr)e$/.test(w)) w = w.slice(0, -1);
  w = w.replace(/^geo/, 'jo');
  if (/[^aeiouy][aeiouy][^aeiouyrw]e$/.test(w) && !/(ee|ie)$/.test(w) || /^[^aeiouy]*[aeiou][^aeiouyrw]e$/.test(w)) { magic = true; w = w.slice(0, -1); }
  const tk = []; let s = w;
  while (s) {
    if (s[0] === 'y' && tk.length && tk[tk.length - 1].t === 'C' || s[0] === 'y' && !TL_VOW.test(s.slice(1)) ) { const m = TL_VOW.exec(s); tk.push({ t: 'V', x: m[1] === 'y' ? 'y' : m[1] }); s = s.slice(m[1].length); continue; }
    if (s[0] === 'y' && !tk.length) { tk.push({ t: 'C', x: 'y' }); s = s.slice(1); continue; }
    const v = TL_VOW.exec(s); if (v && s[0] !== 'y') { let x = v[1]; if (x === 'ow' && s.length > 2 && /[aeiou]/.test(s[2])) x = 'o'; if (x === 'ey' && s.length > 2 && /[aeiou]/.test(s[2])) x = 'e'; if (x === 'ay' && s.length > 2 && /[aeiou]/.test(s[2])) x = 'a'; tk.push({ t: 'V', x }); s = s.slice(x.length); continue; }
    const c = TL_CONS.exec(s); if (c) { tk.push({ t: 'C', x: c[1] }); s = s.slice(c[1].length); continue; }
    return null;
  }
  if (magic) { for (let i = tk.length - 1; i >= 0; i--) if (tk[i].t === 'V') { tk[i].long = true; break; } }
  if (magic && /[cg]$/.test(w)) { const lc = tk[tk.length - 1]; if (lc.t === 'C') lc.soft = true; }
  for (let i = 1; i < tk.length; i++) if (tk[i].long && tk[i].x === 'u' && /^(r|l|j|ch|s)$/.test(tk[i - 1].x)) { tk[i].long = false; tk[i].oo = true; }
  // r 뒤 자음·끝 → 모음에 붙는 r(묵음)
  for (let i = 1; i < tk.length; i++) if (tk[i].t === 'C' && (tk[i].x === 'r' || tk[i].x === 'rr') && tk[i - 1].t === 'V' && (!tk[i + 1] || tk[i + 1].t === 'C')) { tk[i - 1].r = true; tk.splice(i, 1); i--; }
  // 2) 모음별 한글 모음 열
  const nV = tk.filter(x => x.t === 'V').length; let vi = 0;
  const vko = (k, i) => {
    const x = k.x, next = tk[i + 1], nn = tk[i + 2]; const closed = !!next && next.t === 'C' && (!nn || nn.t === 'C' || /^(ll|ss|tt|nn|mm|pp|rr|ff|dd|bb|gg|zz|cc|ck|ng)$/.test(next.x)); const first = vi === 0, last = vi === nV - 1;
    if (k.r && k.x === 'o' && vi === nV - 1 && nV > 1) return 'ㅓ';
    if (k.r) return { a: 'ㅏ', e: 'ㅓ', i: 'ㅓ', u: 'ㅓ', o: 'ㅗ', y: 'ㅓ', ea: 'ㅓ', ee: 'ㅣㅓ', oo: 'ㅜㅓ', ou: 'ㅗ', ai: 'ㅔㅓ', au: 'ㅗ', oa: 'ㅗ', ie: 'ㅣㅓ', ei: 'ㅔㅓ', ey: 'ㅔ', ay: 'ㅔㅓ' }[x] || 'ㅓ';
    if (k.oo) return 'ㅜ';
    if (k.long) return { a: 'ㅔㅣ', i: 'ㅏㅣ', o: 'ㅗ', u: 'ㅠ', e: 'ㅣ', y: 'ㅏㅣ' }[x] || 'ㅣ';
    switch (x) {
      case 'a': return last && nV > 1 ? 'ㅏ' : closed && !(next && /^(l|ll)$/.test(next.x) && (!nn || nn.t === 'C')) && !(next && next.x === 'l' && !nn) ? 'ㅐ' : 'ㅏ';
      case 'e': return last && !next ? 'ㅣ' : last && nV > 1 && next && /^(n|l)$/.test(next.x) && !nn ? (tk[i - 1] && /^(d|t)$/.test(tk[i - 1].x) ? 'ㅡ' : 'ㅓ') : 'ㅔ';
      case 'i': return 'ㅣ';
      case 'o': return last && nV > 1 && next && /^(n|r)$/.test(next.x) && !nn ? (tk[i - 1] && /^(d|t)$/.test(tk[i - 1].x) && next.x === 'n' ? 'ㅡ' : 'ㅓ') : 'ㅗ';
      case 'u': return closed ? 'ㅓ' : 'ㅜ';
      case 'y': return nV === 1 && !next ? 'ㅏㅣ' : 'ㅣ';
      case 'ee': case 'ea': case 'ie': return 'ㅣ';
      case 'oo': case 'ue': case 'ui': return 'ㅜ';
      case 'ou': case 'ew': return 'ㅜ'; case 'ow': return 'ㅗ';
      case 'ai': return last && !next ? 'ㅏㅣ' : 'ㅔㅣ'; case 'ay': return 'ㅔㅣ';
      case 'ei': return 'ㅔㅣ'; case 'ey': return last && !next ? 'ㅣ' : 'ㅔㅣ';
      case 'oy': case 'oi': return 'ㅗㅣ';
      case 'au': case 'aw': return 'ㅗ'; case 'oa': return 'ㅗ'; case 'eau': return 'ㅗ';
    }
    return 'ㅓ';
  };
  const C1 = (x, nx, nx2) => (x === 'ch' && nx2 === 'r' ? 'ㅋ' : null) || ({ b: 'ㅂ', bb: 'ㅂ', c: /^[eiy]/.test(nx || '') ? 'ㅅ' : 'ㅋ', cc: 'ㅋ', ch: 'ㅊ', tch: 'ㅊ', sch: 'ㅅ', ck: 'ㅋ', d: 'ㄷ', dd: 'ㄷ', f: 'ㅍ', ff: 'ㅍ', g: /^[eiy]/.test(nx || '') ? 'ㅈ' : 'ㄱ', gg: 'ㄱ', h: 'ㅎ', j: 'ㅈ', k: 'ㅋ', kn: 'ㄴ', l: 'ㄹ', ll: 'ㄹ', m: 'ㅁ', mm: 'ㅁ', n: 'ㄴ', nn: 'ㄴ', p: 'ㅍ', pp: 'ㅍ', ph: 'ㅍ', r: 'ㄹ', rr: 'ㄹ', wr: 'ㄹ', s: 'ㅅ', ss: 'ㅅ', sh: 'ㅅ', t: 'ㅌ', tt: 'ㅌ', th: 'ㅅ', v: 'ㅂ', w: 'ㅇ', wh: 'ㅇ', x: 'ㅈ', z: 'ㅈ', zz: 'ㅈ', y: 'ㅇ', gh: 'ㄱ', qu: 'ㅋ', ng: 'ㅇ' })[x];
  const EUX = (x, nx) => x === 'ch' && nx === 'r' ? '크' : EU[x];
  const EU = { b: '브', bb: '브', c: '크', cc: '크', ck: '크', ch: '치', tch: '치', sch: '시', d: '드', dd: '드', f: '프', ff: '프', g: '그', gg: '그', gh: '', h: '', j: '지', k: '크', kn: '은', l: '르', ll: '르', m: '므', mm: '므', n: '느', nn: '느', p: '프', pp: '프', ph: '프', r: '르', rr: '르', s: '스', ss: '스', sh: '시', t: '트', tt: '트', th: '스', v: '브', w: '우', wh: '우', x: '크스', z: '즈', zz: '즈', qu: '크', ng: '응', y: '이', wr: '르' };
  const JONGOK = { b: 'ㅂ', k: 'ㄱ', ck: 'ㄱ', c: 'ㄱ', cc: 'ㄱ', p: 'ㅂ', pp: 'ㅂ', t: 'ㅅ', tt: 'ㅅ', m: 'ㅁ', mm: 'ㅁ', n: 'ㄴ', nn: 'ㄴ', ng: 'ㅇ', l: 'ㄹ', ll: 'ㄹ' };
  // 3) 조립
  let out = []; // {c, v, j} 또는 문자열 조각
  const push = (c, vs) => { const vv = [...vs]; out.push({ c, v: vv[0], j: ' ' }); for (const v of vv.slice(1)) out.push({ c: 'ㅇ', v, j: ' ' }); };
  let pend = []; // 초성 앞 자음들
  for (let i = 0; i < tk.length; i++) {
    const k = tk[i];
    if (k.t === 'C') { pend.push(k); continue; }
    const vs = vko(k, i); vi++;
    // 앞 자음 처리: 마지막 하나는 초성, 나머지는 앞 음절 받침 또는 으 음절
    let init = pend.length ? pend[pend.length - 1] : null; const extra = pend.slice(0, -1);
    const prev = out[out.length - 1];
    if (prev && extra.length === 0 && init && /^(ll)$/.test(init.x) && prev.j === ' ') prev.j = 'ㄹ';
    else if (prev && extra.length === 0 && init && init.x === 'l' && prev.j === ' ' && out.length) prev.j = 'ㄹ';
    for (let e = 0; e < extra.length; e++) { const x = extra[e].x; const p2 = out[out.length - 1];
      if (p2 && p2.j === ' ' && e === 0 && JONGOK[x] && !p2.long && !(x === 't' || x === 'tt') && !(x === 'k' && extra.length > 1)) p2.j = JONGOK[x];
      else if (p2 && p2.j === ' ' && e === 0 && x === 'n' ) p2.j = 'ㄴ';
      else if (x === 'n' && e === 0 && p2) p2.j = 'ㄴ';
      else for (const ch of EUX(x, (extra[e + 1] || init || {}).x) || '') out.push(ch); }
    if (extra.length && init && /^(l|ll)$/.test(init.x) && typeof out[out.length - 1] === 'string') { const q = out[out.length - 1], cc = q.charCodeAt(0) - 0xac00; if (cc >= 0 && cc % 28 === 0) out[out.length - 1] = String.fromCharCode(q.charCodeAt(0) + 8); }
    let c = init ? C1(init.x, k.x) : 'ㅇ';
    let v0 = vs;
    if (init && (init.x === 'w' || init.x === 'wh')) { const W = { 'ㅏ': 'ㅘ', 'ㅐ': 'ㅙ', 'ㅔ': 'ㅞ', 'ㅓ': 'ㅝ', 'ㅣ': 'ㅟ', 'ㅗ': 'ㅝ', 'ㅜ': 'ㅜ' }; v0 = (W[vs[0]] || vs[0]) + vs.slice(1); c = 'ㅇ'; }
    if (init && init.x === 'y' || !init && k.x === 'y' && false) { const Y = { 'ㅏ': 'ㅑ', 'ㅐ': 'ㅒ', 'ㅔ': 'ㅖ', 'ㅓ': 'ㅕ', 'ㅗ': 'ㅛ', 'ㅜ': 'ㅠ' }; v0 = (Y[vs[0]] || vs[0]) + vs.slice(1); c = 'ㅇ'; }
    if (init && (init.x === 'sh' || init.x === 'ch' || init.x === 'j' || init.x === 'tch')) { const Y = { 'ㅏ': 'ㅑ', 'ㅓ': 'ㅕ', 'ㅗ': 'ㅛ', 'ㅜ': 'ㅠ', 'ㅐ': 'ㅒ', 'ㅔ': 'ㅖ' }; if (init.x === 'sh') v0 = (Y[vs[0]] || vs[0]) + vs.slice(1); }
    if (init && init.x === 'qu') { push('ㅋ', 'ㅜ'); c = 'ㅇ'; const W = { 'ㅏ': 'ㅘ', 'ㅐ': 'ㅙ', 'ㅔ': 'ㅞ', 'ㅓ': 'ㅝ', 'ㅣ': 'ㅟ' }; out.pop(); v0 = (W[vs[0]] || vs[0]) + vs.slice(1); c = 'ㅋ'; }
    if (init && init.x === 'x') c = 'ㅈ';
    push(c, v0); if (k.long) out[out.length - 1].long = true;
    pend = [];
  }
  // 끝 자음들
  for (let e = 0; e < pend.length; e++) { const x = pend[e].x; const p2 = out[out.length - 1];
    const shortV = p2 && typeof p2 === 'object' && !p2.long && p2.j === ' ' && !/[ㅣ]/.test('') ;
    if (pend[e].soft) { out.push(x === 'c' ? '스' : '지'); continue; }
    if (e === 0 && p2 && typeof p2 === 'object' && p2.j === ' ' && JONGOK[x] && !p2.long && !(pend.length > 1 && /^(k|t|p|c)$/.test(x))) { p2.j = JONGOK[x]; continue; }
    if (e === 0 && p2 && typeof p2 === 'object' && p2.j === ' ' && /^(m|mm|n|nn|l|ll|ng)$/.test(x)) { p2.j = JONGOK[x]; continue; }
    if (x === 'x' && p2 && typeof p2 === 'object' && p2.j === ' ' && !p2.long) { p2.j = 'ㄱ'; out.push('스'); continue; }
    if (x === 'nk' ) continue;
    if (x === 'k' && e > 0 && pend[e - 1].x === 'n') { const q = out[out.length - 1]; if (q && typeof q === 'object' && q.j === 'ㄴ') q.j = 'ㅇ'; }
    for (const ch of EU[x] || '') out.push(ch);
  }
  if (tk.length && tk[tk.length - 1].soft) { const o = out[out.length - 1]; if (o === '크') out[out.length - 1] = '스'; else if (o === '그') out[out.length - 1] = '지'; }
  if (tailS) out.push('스');
  const r = out.map(o => typeof o === 'string' ? o : tlSyl(o.c, o.v, o.j)).join('');
  return /^[가-힣]+$/.test(r) ? r : null;
}
// 자막 단독 낱말: 감탄사·가족 호칭
const SOLO_NAME = { may: '메이', april: '에이프릴', june: '준', will: '윌', rose: '로즈', frank: '프랭크', ray: '레이', kim: '킴', max: '맥스', penny: '페니', ruby: '루비', clay: '클레이', grace: '그레이스', al: '알', ed: '에드', mark: '마크', bill: '빌', jack: '잭', pat: '팻', sue: '수', joy: '조이', rob: '롭', gene: '진', jean: '진' };
const HONOR = { professor: '교수님', senator: '의원님', 'mr. president': '대통령님', 'mr president': '대통령님', 'madam president': '대통령님', 'your honor': '재판장님', 'your majesty': '폐하', 'your highness': '전하', general: '장군님', colonel: '대령님', detective: '형사님', officer: '경관님', coach: '코치님', nurse: '간호사님', chef: '셰프', kids: '얘들아', guys: '얘들아', everyone: '여러분', everybody: '여러분', father: '아버지', mother: '어머니' };
const HONOR_SOLO = new Set(['professor', 'senator', 'mr. president', 'mr president', 'madam president', 'your honor', 'your majesty', 'your highness', 'colonel', 'detective', 'officer']);
const NUMW_KO = { one: '하나', two: '둘', three: '셋', four: '넷', five: '다섯', six: '여섯', seven: '일곱', eight: '여덟', nine: '아홉', ten: '열' };
const INTJ_SOLO = { oh: '오', and: '그리고', but: '하지만', so: '그래서', or: '아니면', shh: '쉿', fire: '발사', hm: '음', erm: '음', aw: '아', ahhh: '아', aagh: '아악', aghh: '으악', arggh: '으악', whew: '휴', hah: '하', sh: '쉿', shush: '쉿', hush: '쉿', yup: '응', dammit: '젠장', damnit: '젠장', ooh: '오', ohhh: '오', mmmm: '음', dada: '아빠', maman: '엄마', momma: '엄마', mamma: '엄마', mammy: '엄마', appa: '아빠', pops: '아빠', nana: '할머니', gran: '할머니', hubby: '여보', babe: '자기야', salud: '건배', salut: '건배', huzzah: '만세', dibs: '찜', yello: '여보세요', giddyap: '이랴', ah: '아', aah: '아', ahh: '아', mm: '음', mmm: '음', hmm: '흠', um: '음', uh: '어', amen: '아멘', hallelujah: '할렐루야', papa: '아빠', dad: '아빠', daddy: '아빠', mom: '엄마', mommy: '엄마', mum: '엄마', mama: '엄마', ma: '엄마', grandma: '할머니', grandpa: '할아버지', granny: '할머니', 'ha-ha': '하하', 'ha-ha-ha': '하하하' };
function translate0(text, st) {
  { const fl = /^([A-Za-z]+ing) ((?:[A-Za-z0-9-]+ ?){1,4}) failed\.$/.exec(text.trim()); if (fl && !markDepth && !/^(of|for|to|in|on|with)\b/.test(fl[2])) { const g = fl[1].toLowerCase(); const v = [g.replace(/ing$/, ''), g.replace(/ing$/, 'e'), g.replace(/(.)\1ing$/, '$1')].find(x => TECH_VERB[x] || VERB[x]); const kb = v && (TECH_VERB[v] || VERB[v]?.b); const sv = [TOP_LOWER, SENT_TECH, CUR_SRC]; let o; try { o = translate(fl[2].trim().toLowerCase(), { style: st }); } finally { [TOP_LOWER, SENT_TECH, CUR_SRC] = sv; } if (kb && o && !/[a-z]{3,}/.test(o) && !/[.!?]$/.test(o)) return `${josa(o, J.obj)} ${adnFuture(kb)} 수 없습니다.`; } }
  { const up = /^(?:Upon|On) ([a-z]+ing)((?: [a-z]+){0,4}),\s+([\s\S]+)$/.exec(text.trim()); if (up && !markDepth) { const g = up[1]; const v = [g.replace(/ing$/, ''), g.replace(/ing$/, 'e'), g.replace(/(.)\1ing$/, '$1')].find(x => VERB[x] || TECH_VERB[x] || WIKI.d[x]?.v); if (v) { const r1 = translate0(`I ${v}${up[2]}.`, st); const r2 = translate0(up[3].charAt(0).toUpperCase() + up[3].slice(1), st); const m1 = r1 && /^(?:나는 )?(.+?)([가-힣])(다|어|어요|아|아요|해|해요)\.?$/.exec(r1.trim()); if (m1 && r2 && /[가-힣]/.test(r2) && !/[a-z]{3,}/.test(r1 + r2)) { let stem = (m1[1] + m1[2]).replace(/(는|은|었|았|했)$/, ''); const lc = stem.charCodeAt(stem.length - 1) - 0xac00; if (lc >= 0 && lc % 28 === 4) stem = stem.slice(0, -1) + String.fromCharCode(0xac00 + lc - 4); return `${stem}자마자 ${r2}`; } } } }
  { const gq = /^(Is|Isn't|Was) ([a-z]+ing)((?: [A-Za-z]+){0,4}?) (difficult|hard|easy|fun|interesting|boring|dangerous|important|necessary|possible|impossible|good|bad|healthy|expensive|fun|safe|exciting|tiring|useful)\?$/.exec(text.trim()); if (gq && !markDepth) { const g = gq[2]; const v = [g.replace(/ing$/, ''), g.replace(/ing$/, 'e'), g.replace(/(.)\1ing$/, '$1')].find(x => VERB[x] || TECH_VERB[x] || WIKI.d[x]?.v); if (v) { const r = translate0(`${gq[1] === 'Was' ? 'Was' : 'Is'} it ${gq[4]} to ${v}${gq[3]}?`, st); if (r && /[가-힣]/.test(r) && !/[a-z]{3,}/.test(r)) { if (gq[1] !== "Isn't") return r; const n = r.replace(/([가-힣]+?)(니|어요|어|아요|아|해요|해|나요|습니까)\?$/, (m0, x, e) => { const NB = { 나빠: '나쁘', 바빠: '바쁘', 아파: '아프', 어려워: '어렵', 쉬워: '쉽', 위험해: '위험하', 중요해: '중요하', 필요해: '필요하', 가능해: '가능하', 재미있: '재미있' }; let stem = x; if (/^(아|아요|어|어요)$/.test(e) && NB[x]) stem = NB[x]; else if (/^(해|해요)$/.test(e)) stem = x + '하'; else if (/^(아|아요|어|어요)$/.test(e) && NB[x + (e[0])]) stem = NB[x + e[0]]; return `${stem}지 않${({ 니: '니', 어: '아', 어요: '아요', 아: '아', 아요: '아요', 해: '아', 해요: '아요', 나요: '나요', 습니까: '습니까' })[e]}?`; }); if (n !== r) return n; const lw = /(\S+?)(요)?\?$/.exec(r); const NB2 = { 어려워: '어렵', 쉬워: '쉽', 나빠: '나쁘', 바빠: '바쁘', 아파: '아프', 위험해: '위험하', 중요해: '중요하', 필요해: '필요하', 가능해: '가능하', 재미있어: '재미있', 지루해: '지루하', 비싸: '비싸', 좋아: '좋', 힘들어: '힘들', 유용해: '유용하', 안전해: '안전하' }; if (lw && NB2[lw[1]]) return r.replace(/(\S+?)(요)?\?$/, `${NB2[lw[1]]}지 않아${lw[2] || ''}?`); } } } }
  { const am = /^([A-Z][a-z]+ly|However|Therefore|Meanwhile|Besides|Moreover|Instead|Otherwise|Anyway|Still|Then|Also|Finally|Actually|Honestly|Personally|Sadly|Luckily|Unfortunately|Fortunately|Surprisingly|Obviously|Clearly|Basically|Generally|Usually)\s*,\s+([\s\S]+)$/.exec(text.trim()); if (am && !markDepth) { const w = am[1].toLowerCase(); morph(w); const ad = ({ however: '하지만', therefore: '그러므로', meanwhile: '한편', besides: '게다가', moreover: '게다가', instead: '대신', otherwise: '그렇지 않으면', anyway: '어쨌든', still: '그래도', then: '그러면', also: '또한', finally: '마침내', actually: '사실', honestly: '솔직히', personally: '개인적으로', sadly: '슬프게도', luckily: '운 좋게도', unfortunately: '불행히도', fortunately: '다행히', surprisingly: '놀랍게도', obviously: '분명히', clearly: '분명히', basically: '기본적으로', generally: '일반적으로', usually: '보통' })[w] || ADV[w]; if (ad) { const r = translate0(am[2].charAt(0).toUpperCase() + am[2].slice(1), st); if (r && /[가-힣]/.test(r) && !/[a-z]{3,}/.test(r.replace(/[A-Z][A-Za-z]*/g, ''))) return `${ad} ${r}`; } } }
  { const wg = /^(.+?),?\s+(when|while|before|after)\s+([a-z]+ing)\b((?:\s+[A-Za-z0-9'-]+){0,6}?)\s*([.!]?)$/i.exec(text.trim()); if (wg && !markDepth && !GER_DEPTH && !/\b(when|while|before|after|if)\b/i.test(wg[1]) && !/^\s*(is|are|was|were|has|have|had|will|can|does|did|do)\b/i.test(wg[4]) && !/\b(to|of|for|with|in|on|at|by|the|a|an)$/i.test(wg[1])) {
    const g = wg[3].toLowerCase(), kind = wg[2].toLowerCase(); const vb = [g.replace(/ing$/, ''), g.replace(/ing$/, 'e'), g.replace(/(.)\1ing$/, '$1'), g.replace(/ying$/, 'ie')].find(x => x.length > 1 && (GER_V[x] || TECH_VERB[x] || VERB[x]?.b || WIKI.d[x]?.v));
    if (vb) { GER_DEPTH++; try { const rest = wg[4].trim(); let sub = null; const vk = GER_V[vb] || TECH_VERB[vb] || VERB[vb]?.b || WIKI.d[vb].v[0]; const gtv = GER_V[vb] && !TECH_VERB[vb]; if (gtv) TECH_VERB[vb] = GER_V[vb]; try {
      const isSent = /^[A-Z]/.test(wg[1]) && clauseStart(tokens(wg[1]).filter(x => !/[.,!?]/.test(x)));
      if (!rest && !isSent && /^[가-힣]{2,}하다$/.test(vk)) { const n = vk.slice(0, -2); sub = { when: `${n}할 때`, while: `${n} 중`, before: `${n} 전`, after: `${n} 후` }[kind]; }
      else if (isSent) { if (gtv) { delete TECH_VERB[vb]; } const wasT = SENT_TECH; SENT_TECH = false; try { const cl = sentence(`${vb} ${rest}`.trim(), st, { conn: { when: 'ttae', while: 'myeonseo', before: 'jeone', after: 'hue' }[kind], inf: true }); if (cl && /[가-힣]/.test(cl) && !/[a-z]{3,}/.test(cl)) sub = cl + '\u0001'; } finally { SENT_TECH = wasT; if (gtv) TECH_VERB[vb] = GER_V[vb]; } }
      else { const cl = sentence(`${vb} ${rest}`.trim(), st, { conn: { when: 'ttae', while: 'adn', before: 'jeone', after: 'hue' }[kind], inf: true }); const leftEn = (cl || '').match(/[a-z]{3,}/g) || []; if (cl && /[가-힣]/.test(cl) && leftEn.every(w => new RegExp(`\\b${w}\\b`, 'i').test(rest) && !VERB[w])) sub = kind === 'while' ? cl + ' 중' : cl; } } finally { if (gtv) delete TECH_VERB[vb]; }
      const head = sub && translate(wg[1] + (wg[5] || ''), { style: ['plain', 'casual', 'polite'][st] });
      if (sub && head && /[가-힣]/.test(head) && !/[a-z]{3,}/.test(head.replace(/[A-Z][A-Za-z]*/g, ''))) { if (sub.endsWith('\u0001')) return `${sub.slice(0, -1)} ${head}`; const h2 = kind === 'while' && !/^(오류|에러|실패|문제|경고|치명)/.test(head) ? sub.replace(/ 중$/, ' 동안') : sub; return `${h2} ${head}`; }
    } finally { GER_DEPTH--; } } } }
  text = text.replace(/^(Everybody|Everyone|Nobody|No one|All of us|All of them|All)( here| there)? (except|but) (me|you|him|her|us|them|[A-Z][a-z]+) (has|have|had|is|are|was|were|did|does|do|will|can|could|knows|likes|went|came|[a-z]+ed)\b([^.!?]*)([.!?]?)$/, (m0, S, h, ex, o, v, rest, e) => `${S} ${v}${rest}${h || ''} except ${o}${e}`);
  text = text.replace(/\b(wait|waits|waited|stay|stays|stayed|last|lasts|lasted|sleep|slept|rest|rested|live|lived|work|worked|study|studied) a (day|week|month|year)\b/gi, '$1 for a $2');
  text = text.replace(/€(\d[\d,]*)/g, '$1 euros').replace(/£(\d[\d,]*)/g, '$1 pounds').replace(/¥(\d[\d,]*)/g, '$1 yen').replace(/\$(\d[\d,]*)/g, '$1 dollars');
  text = text.replace(/\b(make|makes|made|making) ((?:€|\$|£|¥)\d[\d,]*|\d[\d,]* (?:dollars|euros|won|yen|pounds))/g, (m0, v, x) => `${({ make: 'earn', makes: 'earns', made: 'earned', making: 'earning' })[v]} ${x}`);
  text = text.replace(/\b(go|goes|went|going|gone|come|comes|came|coming|move|moved|travel|traveled) (somewhere|anywhere) (?=(nice|good|new|special|different|interesting|quiet|cheap|warm|safe|beautiful|fun|better)\b)/gi, '$1 to $2 ');
  text = text.replace(/\bto (somewhere|anywhere) (nice|good|new|special|different|interesting|quiet|cheap|warm|safe|beautiful|fun|better)\b/g, (m0, w, a2) => `to ${/^any/.test(w) ? 'any' : /^[aeiou]/.test(a2) ? 'an' : 'a'} ${a2} place`);
  text = text.replace(/\b(somewhere|something|someone|somebody|anywhere|anything|anyone|anybody) (nice|good|new|special|different|interesting|quiet|cheap|warm|cold|safe|beautiful|fun|better|else nice)\b(?! (?:to|of|for|at|about|with)\b)/g, (m0, w, a2) => { const art = /^[aeiou]/.test(a2) ? 'an' : 'a'; const n = /where$/.test(w) ? 'place' : /thing$/.test(w) ? 'thing' : 'person'; return /^any/.test(w) ? `any ${a2} ${n}` : `${art} ${a2} ${n}`; });
  text = text.replace(/\b([Tt]ry|[Tt]ries|[Tt]ried|[Tt]rying) ([a-z]+)ing\b/g, (m0, t, b) => { const c = [b, b + 'e', b.length > 2 && b.at(-1) === b.at(-2) ? b.slice(0, -1) : null, b.replace(/y$/, 'ie')].filter(Boolean).find(x => VERB[x]); return c && !['be', 'bor', 'th', 'k'].includes(c) ? `${t} to ${c}` : m0; }).replace(/\b(like|love|want) to try to\b/g, '$1 to');
  text = text.replace(/\b(It|it) (appears|appeared) that\b/g, (m0, i, v) => `${i} ${v === 'appeared' ? 'seemed' : 'seems'} that`);
  text = text.replace(/\bwhat (I|you|he|she|we|they|it) (am|are|is|'m|'re|'s) ([a-z]+?)(ing)\b/gi, (m0, S, b, v) => { const base = VERB[v] ? v : VERB[v + 'e'] ? v + 'e' : /(.)\1$/.test(v) && VERB[v.slice(0, -1)] ? v.slice(0, -1) : v; const third = /^(he|she|it)$/i.test(S); return `what ${S} ${third ? (/(s|sh|ch|x)$/.test(base) ? base + 'es' : /[^aeiou]y$/.test(base) ? base.slice(0, -1) + 'ies' : base + 's') : base}`; })
    .replace(/\b(I|You|We|They|He|She|Tom|Mary) (prefer|prefers|preferred) ([a-z ]+?) to ([a-z ]+?)([.!?]?)$/, (m0, S, v, A, B, e) => `${S} ${/ed$/.test(v) ? 'liked' : /s$/.test(v) ? 'likes' : 'like'} ${A} more than ${B}${e}`);
  text = text.replace(/\b(go|goes|went|gone|going|head|heads|headed|heading|move|moves|moved|fly|flies|flew|flown|sail|sails|sailed|drive|drove|driven|travel|traveled|travelled|walk|walked|run|ran) (?:to the )?(north|south|east|west)\b(?! (?:of|side|korea|america|africa|coast|wind|pole))/gi, (m0, v, d) => `${v} ${d.toLowerCase()}ward`);
  text = text.replace(/\b(was|were|is|are|am|'m|'s|'re) (badly |seriously )?(hurt|injured)\b/gi, (m0, b, adv, h) => `${/^(was|were)$/i.test(b) ? 'got' : b.startsWith("'") ? b + ' got' : 'got'} ${adv || ''}${h}`).replace(/\b(I|you|he|she|we|they|it) 's got\b/gi, '$1 got');
  text = text.replace(/\b(get|gets|got|getting|gotten) up\b(?! (?:to|on|from|off)\b)/gi, (m0, g) => ({ get: 'wake', gets: 'wakes', got: 'woke', getting: 'waking', gotten: 'woken' })[g.toLowerCase()].replace(/^w/, c => g[0] === 'G' ? 'W' : c) + ' up')
    .replace(/\b(at|until|before|after) (one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?=\s*(?:o'clock|oclock|am|pm|a\.m\.|p\.m\.|sharp|tonight|tomorrow|today|[.,!?]|$))/gi, (m0, pr0, n) => pr0 + ' ' + ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 })[n.toLowerCase()]);
  if (!markDepth) { const tx = text.trim();
    const dm = /^-\s*([^-]+?[.?!])\s+-\s*\S[\s\S]*$/.exec(tx); if (dm) { const r = translate0(dm[1], st); if (r && /[가-힣]/.test(r)) return r; }
    if (/^-\s*\S/.test(tx) && !dm) { const r = translate0(tx.replace(/^-\s*/, ''), st); if (r && /[가-힣]/.test(r)) return r; }
    if (TOP_LOWER && !/[.?!]$/.test(tx) && /^(can|cannot|can't|does not|doesn't|do not|did not|could|will not|won't) [a-z]/.test(tx) && !/^(does not|doesn't|do not|did not) [a-z]+$/.test(tx) && tx.split(' ').length <= 6) { const r = translate0(tx + '.', st); if (r && /^[가-힣A-Za-z0-9 ,]+[.]?$/.test(r) && (r.match(/[a-z][a-z0-9]*/gi) || []).every(w => /^[A-Z0-9]+$/.test(w) || new RegExp('\\b' + w + '\\b', 'i').test(tx))) { const r2 = r.replace(/[.]$/, '').replace(/수 있다$/, '수 있음').replace(/수 없었다$/, '수 없음').replace(/수 없다$/, '수 없음').replace(/지 않는다$/, '지 않음').replace(/지 않았다$/, '지 않았음').replace(/지 않을 것이다$/, '지 않음'); if (r2 !== r.replace(/[.]$/, '')) return r2; } }
    { const im = /^is (?!not\b)([a-z][a-z-]*(?: [a-z]+)?)$/.exec(tx); if (im && TOP_LOWER) { let h = (translate0(im[1], st) || '').replace(/(하다|되다|이다|다)$/, '').replace(/(된|한|인|됨)$/, ''); if (TECH_ADJ[im[1]]) h = TECH_ADJ[im[1]].replace(/(된|한|인)$/, ''); if (h && /^[가-힣A-Z0-9 ]+$/.test(h)) return h.trim() + ' 여부'; } }
    { const cn = /^(could not|couldn't|unable to|cannot|can not|can't) ([a-z][^?!]*?)(\.)?$/i.exec(tx); if (cn && !/^(help|believe|wait|stand|imagine|say|tell|be|have|get)\b/i.test(cn[2])) { let r = translate0('can ' + cn[2] + '.', st); if (!(r && /수 있다\.?$/.test(r)) && /^[a-z]+ (?!the |a |an |to |it |this |that |all |your |my )[a-z]/.test(cn[2])) r = translate0('can ' + cn[2].replace(/^([a-z]+) /, '$1 the ') + '.', st); if (r && /수 있다\.?$/.test(r) && (r.match(/[a-z][a-z0-9]*/gi) || []).every(w => /^[A-Z][A-Za-z0-9]*$/.test(w) || new RegExp('\\b' + w + '\\b', 'i').test(cn[2]))) return r.replace(/수 있다\.?$/, cn[3] ? '수 없습니다.' : '수 없음'); } }
    { const dk = /^(window|switch) to (desktop|screen) (\d{1,2})$/.exec(tx); if (dk && TOP_LOWER) { const n = +dk[3] || 10; const ORD = ['', '첫', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열', '열한', '열두', '열세', '열네', '열다섯', '열여섯', '열일곱', '열여덟', '열아홉', '스무']; if (ORD[n]) return `${ORD[n]} 번째 데스크톱으로 ${dk[1] === 'window' ? '창 이동' : '전환'}`; } }
    { const cf = /^(color of function|custom|local|custom type) (\d+)$/.exec(tx); if (cf && TOP_LOWER) return ({ 'color of function': `함수 ${cf[2]} 색상`, custom: `사용자 지정 ${cf[2]}`, local: `로컬 ${cf[2]}`, 'custom type': `사용자 지정 타입 ${cf[2]}` })[cf[1]]; }
    { const sc = /^([a-z][a-z ]{1,40}?) (successful|succeeded|completed|complete|finished)$/.exec(tx); if (sc && TOP_LOWER) { const h = (translate0(sc[1], st) || '').replace(/(하세요|해라|하기|하십시오)$/, ''); if (h && /^[가-힣A-Z0-9 ]+$/.test(h)) return h + ({ successful: ' 성공', succeeded: ' 성공' }[sc[2]] || ' 완료'); } }
    { const ll = /^(?:-\s*)?long live (?:the )?([a-z ]+?)!?$/i.exec(tx); if (ll) { const np = translate0(ll[1][0].toUpperCase() + ll[1].slice(1) + '.', st).replace(/[.]$/, ''); if (/^[가-힣 ]+$/.test(np) && np.split(' ').length <= 3) return np + ' 만세!'; } }
    { const hs = /^(?:-\s*)?([a-z][a-z. ]*?)((?:\.\.\.|[.?!…])*)$/i.exec(tx); if (hs && HONOR_SOLO.has(hs[1].toLowerCase())) return HONOR[hs[1].toLowerCase()] + (hs[2] === '.' ? '' : hs[2]); }
    { const ns = /^(?:-\s*)?((?:one|two|three|four|five|six|seven|eight|nine|ten)(?:[,.]?\s+(?:one|two|three|four|five|six|seven|eight|nine|ten))*)((?:\.\.\.|[.?!…,])*)$/.exec(tx); if (ns && (ns[2] || / /.test(ns[1]))) { const parts = ns[1].split(/([,.]?\s+)/); const ko = parts.map(x => NUMW_KO[x] || (/[,.]/.test(x) ? ', ' : ' ')).join(''); return ko + (/^[.,]$/.test(ns[2]) ? '' : ns[2]); } }
    { const vt = /^(?:-\s*)?(.+?),\s*([a-z][a-z']*(?:\.? [a-z][a-z']*)?)((?:\.\.\.|[.?!…])*)$/.exec(tx); if (vt && !/,\s*$/.test(vt[1])) { const v = vt[2], e = WIKI.d[v];
      if (/^(sir|ma'am|madam)$/.test(v)) { const r0 = translate0(vt[1] + (vt[3] || '.'), 2), r = v === 'madam' && r0 ? r0.replace(/[.]$/, '').replace(/([?!])$/, '') + ', 부인' + (vt[3] === '.' ? '' : vt[3]) : r0; if (r && /[가-힣]/.test(r) && !/[a-z]{3,}/.test(r)) return r; }
      const ko = HONOR[v] || INTJ_SOLO[v] || NAME[v] || SOLO_NAME[v] || (!e && !/ /.test(v) && /^[a-z]+$/.test(v) && !VERB[v] && !NOUN[v] && !ADJ[v] && !ADV[v] && !PRON[v] && !PREP[v] && !FUNC.has(v) && !NUMW_KO[v] && v.length >= 3 && v.length <= 9 && vt[3] ? translit(v) : null);
      if (ko) { const r = translate0(vt[1] + (vt[3] === '?' ? '?' : '.'), st); if (r && /[가-힣]/.test(r) && !/[a-z]{3,}/.test(r)) return r.replace(/[.]$/, '').replace(/[?!]$/, '') + ', ' + ko + (vt[3] === '.' ? '' : vt[3]); } } }
    { const sw = /^([A-Za-z][a-z]*(?:-[a-z]+)*)((?:\.\.\.|[.?!…])*)$/.exec(tx); if (sw) { const w = sw[1].toLowerCase(); const ko = INTJ_SOLO[w] || (sw[2] || /^-/.test(tx)) && (NAME[w] || (sw[2] || /^[a-z]/.test(sw[1])) && SOLO_NAME[w]); if (ko) return ko + (sw[2] === '.' ? '' : sw[2]); } }
    if (/^(?:-\s*)?(?:are (?:you|we) )?ready\?$/i.test(tx)) return ['준비됐니?', '준비됐어?', '준비됐어요?'][st];
    if (/^(?:-\s*)?previously on\b[^.?!]*(?:\.\.\.|\.|…)?$/i.test(tx)) return '지난 이야기';
    if (/^(?:-\s*)?(?:are )?you (?:okay|ok|all right|alright|good)\?(?:\s+(?:are )?you (?:okay|ok|all right|alright|good)\?)?$/i.test(tx)) return ['괜찮니?', '괜찮아?', '괜찮아요?'][st]; }
  { const mm = /^May (?!I\b|we\b|you\b|i\b)((?:your|his|her|their|our|my|the|this|God|god)\b[^?]*[^?.!])[.!]?$/i.exec(text.trim()); if (mm && !markDepth) { const r = translate0('I hope ' + mm[1] + '.', st); if (r && /[가-힣]/.test(r) && !/[a-z]{3,}/.test(r)) return r.replace(/^나는 /, ''); } }
  { const wm = /^Which(?: one)? is (the [a-z]+(?: [a-z]+)?|yours|mine|his|hers|ours|theirs)\?$/i.exec(text.trim()); if (wm && !markDepth) { const np = /^the /i.test(wm[1]) ? translate0(wm[1].replace(/^the /i, 'The ') + '.', st).replace(/[.]$/, '') : { yours: '네 것', mine: '내 것', his: '그의 것', hers: '그녀의 것', ours: '우리 것', theirs: '그들의 것' }[wm[1].toLowerCase()]; if (np && /^[가-힣 ]+$/.test(np) && np.split(' ').length <= 2) { const j = /[가-힣]/.test(np.slice(-1)) && (np.charCodeAt(np.length - 1) - 0xac00) % 28 ? '이' : '가'; return ['어느 것이 ' + np + (j === '이' ? '이니?' : '니?'), '어느 게 ' + np + (j === '이' ? '이야?' : '야?'), '어느 것이 ' + np + (j === '이' ? '인가요?' : '인가요?')][st]; } } }
  { const um = /^Until when (will|are|do|did|can|should|is|does|would) ([\s\S]+\?)$/i.exec(text.trim()); if (um && !markDepth) { const r = translate0('When ' + um[1] + ' ' + um[2], st); if (r && /^언제 /.test(r)) return '언제까지 ' + r.slice(3); } }
  { const jm = /^Just ([a-z]+)\b([^?]*)$/.exec(text.trim()); if (jm && !markDepth && VERB[jm[1]] && !['do', 'like', 'in', 'about', 'because', 'kidding', 'joking', 'looking'].includes(jm[1])) { const r = translate0(jm[1].charAt(0).toUpperCase() + jm[1].slice(1) + jm[2], st); if (r && /[가-힣]/.test(r) && !/[a-z]{3,}/.test(r)) return '그냥 ' + r; } }
  { const tm = /^((?:The|That|This|Every|Each|One|Last|Next|Later|Early) (?:[a-z]+ ){0,2}(?:day|days|morning|night|evening|afternoon|week|month|year|weekend|summer|winter|spring|autumn|time|moment))(?:\s*,\s+|\s+(?=(?:I|he|she|we|they|you|it|Tom|Mary)\s))([\s\S]+)$/.exec(text.trim()); if (tm && !markDepth) { const hw = tm[1].toLowerCase().split(' '); if (!hw.some(x => VERB[x] && !NOUN[x] && !['last', 'next', 'one', 'that', 'this', 'every', 'each'].includes(x))) { const TH = { 'the next day': '다음 날', 'the following day': '다음 날', 'the next morning': '다음 날 아침', 'the following morning': '다음 날 아침', 'that night': '그날 밤', 'that day': '그날', 'that morning': '그날 아침', 'one day': '어느 날', 'one morning': '어느 날 아침', 'every morning': '매일 아침', 'every day': '매일', 'every night': '매일 밤', 'the next week': '다음 주', 'the next year': '이듬해', 'last night': '어젯밤', 'this morning': '오늘 아침', 'the same day': '같은 날', 'later that day': '그날 늦게', 'early that morning': '그날 아침 일찍', 'the other day': '며칠 전', 'this time': '이번에', 'next time': '다음번에', 'last time': '지난번에', 'this week': '이번 주에', 'next week': '다음 주에', 'last week': '지난주에', 'this year': '올해', 'next year': '내년에', 'last year': '작년에' }[tm[1].toLowerCase()]; const h = TH || null; const r2 = h && translate0(tm[2].charAt(0).toUpperCase() + tm[2].slice(1), st); if (h && r2 && /[가-힣]/.test(r2)) return `${h} ${r2}`; } } }
  { const gm = /^([A-Z][a-z]+ing),? (and|or) ([a-z]+ing)\b(\s+[\s\S]*)$/.exec(text.trim()); if (gm && !markDepth) { const gk = w => { const l = w.toLowerCase(); const n = nounKo(l); if (n && !/[a-z]/.test(n)) return n; const b = [l.replace(/ing$/, ''), l.replace(/ing$/, 'e'), l.replace(/(.)\1ing$/, '$1')].find(x => TECH_VERB[x] || VERB[x]?.b || WIKI.d[x]?.v); const v = b && (TECH_VERB[b] || VERB[b]?.b || WIKI.d[b].v[0]); return v ? (/하다$/.test(v) ? v.slice(0, -2) : v.replace(/다$/, '기')) : null; }; const A = gk(gm[1]), B = gk(gm[3]);
    if (A && B) { const r = translate0('Zqphq' + gm[4], st); if (r && r.includes('Zqphq')) { const both = `${A}${gm[2] === 'and' ? josa(A, J.and).slice(A.length) : '나'} ${B}`; return r.replace(new RegExp(`Zqphq((?:${PAIRS.map(p => p.join('|')).join('|')})(?![가-힣]))?`), (m0, j) => both + (j ? josa(B, PAIRS.find(p => p.includes(j))).slice(B.length) : '')); } } } }
  { const m = /^([A-Z][a-z]{2,}(?:es|s))(\s+)(the|a|an|this|that|these|those|all|any|each|every|your|its|their|his|her|our|my|[a-z]+)\b([^.!?]*[.!?]?)\s*$/.exec(text.trim()); if (m && !/[.!?]\s+\S/.test(text.trim())) { const w0 = m[1].toLowerCase(); const b = [w0.replace(/es$/, ''), w0.replace(/s$/, ''), w0.replace(/ies$/, 'y')].find(x => TECH_VERB[x] || VERB[x]?.b); const nx = m[3]; if (b && b !== w0 && !PRON[nx] && !BE.has(nx) && !MODAL[nx] && !VERB[nx] && (DET[nx] !== undefined || POSS[nx] || ['the', 'a', 'an', 'all', 'any', 'each', 'every', 'its', 'your', 'their'].includes(nx) || nounKo(nx) || ADJ[nx] || /ed$/.test(nx))) { const r = translate0('It ' + w0 + m[2] + m[3] + m[4], st); if (r && /[가-힣]/.test(r) && !/[a-z]{3,}/.test(r.replace(/[A-Z][A-Za-z]*/g, ''))) return r.replace(/^그것[은이]\s+/, ''); } } }
  text = text.replace(/\b(asks?|asked) (you|me|him|her|us|them) to(?=[.,;!?]|$)/g, (m0, v) => v === 'asked' ? 'requested it' : v === 'ask' ? 'request it' : 'requests it');
  const SP = text.split(/(?<=[.!?])\s+(?=[A-Z"'(])|(?<=;)\s+/); return SP.map(s => s.replace(/;$/, '.')).map(s => { if (!s.trim()) return s; try { const o0 = alsoWrap(s, st); const o = SP.length > 1 && typeof o0 === 'string' && /[.!?]$/.test(s.trim()) && /[가-힣A-Za-z0-9)]$/.test(o0) ? o0 + s.trim().slice(-1) : o0; return o.replace(/\s*[(（][\u3400-\u9fff]+[)）]/g, '').replace(/(^|\s)(어디에|어디서|언제|왜|어떻게|무엇을|뭘|누구를) (\S+[이가]) (\S+지)(?=\s|$)/g, '$1$3 $2 $4'); } catch (e) { if (globalThis.TR_DEBUG) console.error(e); return s; } }).join(' ');
}

for (const [k, b] of Object.entries({ had_a_dream: 'have_a_dream', had_a_nightmare: 'have_a_nightmare' })) IRREG_PAST[k] = b;
const PAST_HEAD = { pull: 'pulled', play: 'played', say: 'said', come: 'came', think: 'thought', hope: 'hoped', leave: 'left', stop: 'stopped', start: 'started', take: 'took', make: 'made', have: 'had', go: 'went', do: 'did', get: 'got', give: 'gave', catch: 'caught', keep: 'kept', pay: 'paid', fall: 'fell', break: 'broke', lose: 'lost', find: 'found', run: 'ran', see: 'saw', tell: 'told', say: 'said' };
for (const [k, v] of Object.entries(CHUNK)) { if (!v.verb) continue; const ws = k.split(' '); const ph = PAST_HEAD[ws[0]]; if (!ph || ws.length < 2) continue; const pk = [ph, ...ws.slice(1)].join(' '); if (CHUNK[pk]) continue; CHUNK[pk] = v; const t = pk.replace(/ /g, '_'); VERB[t] = { b: v.verb }; TECH_VERB[t] = v.verb; IRREG_PAST[t] = k.replace(/ /g, '_'); CHUNK_KEYS.push(pk); }
const S_HEAD = { pull: 'pulls', play: 'plays', say: 'says', come: 'comes', think: 'thinks', hope: 'hopes', leave: 'leaves', make: 'makes', take: 'takes', have: 'has', go: 'goes', do: 'does', get: 'gets', stop: 'stops', start: 'starts', fall: 'falls', keep: 'keeps', give: 'gives', catch: 'catches', pay: 'pays', break: 'breaks', lose: 'loses', tell: 'tells' };
for (const [k, v] of Object.entries({ ...CHUNK })) { if (!v.verb) continue; const ws = k.split(' '); const sh = S_HEAD[ws[0]]; if (!sh || ws.length < 2) continue; const sk = [sh, ...ws.slice(1)].join(' '); if (CHUNK[sk]) continue; CHUNK[sk] = v; const t = sk.replace(/ /g, '_'); VERB[t] = { b: v.verb }; TECH_VERB[t] = v.verb; CHUNK_KEYS.push(sk); }
CHUNK_KEYS.sort((a, b) => b.split(' ').length - a.split(' ').length);
