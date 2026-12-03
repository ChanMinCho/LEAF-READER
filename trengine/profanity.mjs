// 비속 사전과 욕설 문맥 판정 (2026-11-26)
//   사전은 위키낱말사전 비속 표시 뜻 + 자막 통계로 만든 en-ko-vulgar.json (scripts/build_vulgar.py)
//   비속 뜻은 ① 평범한 뜻이 없는 단어이거나 ② 욕설 문맥일 때만 쓴다. 의학 문맥은 욕설 문맥이 아니다.
let V = { d: {}, f: {}, s: new Set() };
const tok = s => s.toLowerCase().replace(/[‘’]/g, "'").match(/[a-z]+(?:['-][a-z]+)*/g) || [];

export function loadVulgar(v) { if (v) V = { d: v.d || {}, f: v.f || {}, s: new Set(v.s || []) }; }
export const vLemma = w => (V.d[w] ? w : V.f[w] || null);
export const isStrong = w => { const l = vLemma(w); return !!l && V.s.has(l); };

// 비속 뜻 하나: pos 는 n·v·a·r·i·ph
export function vSense(w, pos) {
  const l = vLemma(w);
  return l ? V.d[l]?.[pos]?.[0] || null : null;
}

// 방아쇠: 강한 표시이면서 평범한 뜻이 없는 단어만 욕설 문맥을 켠다
//   위키 사전은 흔한 단어에도 모욕 뜻을 달아 두어(2026-11-26 Tatoeba 173문장 중 163문장이 걸림) 평범한 뜻이 있는 단어는 방아쇠에서 뺀다
const trigger = (w, hasPlain) => isStrong(w) && !hasPlain(w);

// 문서 전체: 방아쇠 단어가 3개 이상이면 욕설 문서
export function docVulgar(text, hasPlain) { return tok(text.slice(0, 50000)).filter(w => trigger(w, hasPlain)).length >= 3; }

// 문장 하나: 방아쇠 단어가 하나라도 있으면 욕설 문맥
export function sentVulgar(raw, hasPlain) { return tok(raw).some(w => trigger(w, hasPlain)); }
