// 한글 음절 조립·분해와 조사·활용 도우미
const BASE = 0xac00, JUNG = 21, JONG = 28;
const CHO_L = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const JUNG_L = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
const JONG_L = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';

export const isHangul = ch => ch >= '가' && ch <= '힣';
export function split(ch) {
  if (!ch || !isHangul(ch)) return { cho: '', jung: '', jong: '' };
  const c = ch.charCodeAt(0) - BASE;
  return { cho: CHO_L[Math.floor(c / (JUNG * JONG))], jung: JUNG_L[Math.floor(c / JONG) % JUNG], jong: JONG_L[c % JONG].trim() };
}
export function join(cho, jung, jong = '') {
  return String.fromCharCode(BASE + (CHO_L.indexOf(cho) * JUNG + JUNG_L.indexOf(jung)) * JONG + JONG_L.indexOf(jong || ' '));
}
export function lastJong(word) {
  const lc = (word || '').slice(-1);
  if (/[A-Z]{2,}s?$/.test(word)) return /[LMNR]s?$/.test(word) ? 'ㄹ' : '';              // 약어는 글자 이름: HTML(엘)로, API(아이)는
  if (/[a-z]/i.test(lc)) return /l$/i.test(word) ? 'ㄹ' : /[bcdfgjkmnpqtvxz]$/i.test(word) || /(ck|ng|ss)$/i.test(word) ? 'ㄱ' : '';   // 영어 낱말: 자음으로 끝나면 받침 있음(rap을, tea를)
  if (/\d/.test(lc)) return '013678'.includes(lc) ? 'ㄹ' : '';
  const ch = [...(word || '')].reverse().find(c => isHangul(c) || /[0-9A-Za-z]/.test(c));
  if (!ch) return '';
  if (isHangul(ch)) return split(ch).jong;
  if (/[0-9]/.test(ch)) return '0136789'.includes(ch) ? 'ㄹ' : '';     // 영·일·삼·육·칠·팔·구 받침
  return /[lmnr]$/i.test(ch) ? 'ㄴ' : '';
}
// 조사: pair = ['은','는'] 처럼 [받침 있을 때, 없을 때]
export function josa(word, pair) {
  const j = lastJong(word);
  if (pair[0] === '으로') return word + (j && j !== 'ㄹ' ? '으로' : '로');
  return word + (j ? pair[0] : pair[1]);
}
export const J = { topic: ['은', '는'], subj: ['이', '가'], obj: ['을', '를'], and: ['과', '와'], to: ['으로', '로'], voc: ['아', '야'] };

// 받침 붙이기: 마지막 음절에 jong 을 더한다 (가 + ㄴ → 간)
export function addJong(stem, jong) {
  const last = stem.slice(-1);
  if (!isHangul(last)) return stem + jong;
  const s = split(last);
  if (s.jong) return null;
  return stem.slice(0, -1) + join(s.cho, s.jung, jong);
}

// 동사·형용사 기본형('먹다')을 어간과 성질로
const IRREG_B = new Set(['돕다', '곱다']);                     // 돕다·곱다는 '오' (도와)
const H_ADJ = new Set(['좋다', '놓다', '낳다', '넣다', '닿다', '쌓다']);  // ㅎ 규칙 활용(불규칙 아님)
const D_IRR = new Set(['듣다', '걷다', '묻다', '깨닫다', '싣다', '긷다']);
const S_IRR = new Set(['낫다', '잇다', '짓다', '붓다', '젓다']);
const REG_REU = new Set(['따르다', '치르다', '들르다']);       // 르 이지만 '으' 탈락만
export function stemOf(base) { return base.replace(/다$/, ''); }

// 어간 + 아/어 (해요체·과거의 바탕)
export function aeo(base) {
  if (/ /.test(base)) { const k = base.lastIndexOf(' '); return base.slice(0, k + 1) + aeo(base.slice(k + 1)); }   // 안 듣다 → 안 들어
  const stem = stemOf(base);
  if (!stem) return base;
  if (stem.endsWith('하')) return stem.slice(0, -1) + '해';
  const last = stem.slice(-1), pre = stem.slice(0, -1);
  if (!isHangul(last)) return stem + '어';
  const s = split(last);
  const bright = ['ㅏ', 'ㅗ', 'ㅑ'].includes(s.jung);
  if (s.jong) {
    if (s.jong === 'ㅂ' && !H_ADJ.has(base) && !['입다', '잡다', '좁다', '씹다', '뽑다', '업다', '접다', '집다'].includes(base.slice(-2)) && !['입다', '잡다', '좁다', '씹다', '뽑다', '업다', '접다'].includes(base)) {
      const head = pre + join(s.cho, s.jung);
      return head + (IRREG_B.has(base) ? '와' : '워');
    }
    if (s.jong === 'ㄷ' && (D_IRR.has(base) || D_IRR.has(base.slice(-2)))) return pre + join(s.cho, s.jung, 'ㄹ') + (bright ? '아' : '어');
    if (s.jong === 'ㅅ' && (S_IRR.has(base) || S_IRR.has(base.slice(-2)))) return pre + join(s.cho, s.jung) + (bright ? '아' : '어');
    return stem + (bright ? '아' : '어');
  }
  // 받침 없음
  if (s.jung === 'ㅡ') {
    if (last === '르' && pre && !REG_REU.has(base)) {
      const p = split(pre.slice(-1));
      const pBright = ['ㅏ', 'ㅗ'].includes(p.jung);
      return pre.slice(0, -1) + join(p.cho, p.jung, 'ㄹ') + (pBright ? '라' : '러');
    }
    const p = pre ? split(pre.slice(-1)) : null;
    const pBright = p && ['ㅏ', 'ㅗ'].includes(p.jung);
    return pre + join(s.cho, pBright ? 'ㅏ' : 'ㅓ');
  }
  const map = { 'ㅏ': 'ㅏ', 'ㅓ': 'ㅓ', 'ㅕ': 'ㅕ', 'ㅐ': 'ㅐ', 'ㅔ': 'ㅔ', 'ㅗ': 'ㅘ', 'ㅜ': 'ㅝ', 'ㅣ': 'ㅕ', 'ㅚ': 'ㅙ', 'ㅟ': 'ㅟ어', 'ㅢ': 'ㅢ어' };
  const m = map[s.jung];
  if (!m) return stem + '어';
  if (m.length > 1) return pre + last + '어';
  if (s.jung === 'ㅣ' && s.cho === 'ㅇ') return pre + '여';
  return pre + join(s.cho, m);
}
export function past(base) {            // 먹다 → 먹었 (뒤에 다·어·어요)
  const a = aeo(base), last = a.slice(-1);
  return addJong(a, 'ㅆ') || a + '었';
}
export function isAdjBase(base, adjSet) { return adjSet.has(base); }

// 어간 + '-(으)세요' (듣다→들으세요, 돕다→도우세요, 짓다→지으세요, 살다→사세요)
export function honorific(base) {
  if (/ /.test(base)) { const k = base.lastIndexOf(' '); return base.slice(0, k + 1) + honorific(base.slice(k + 1)); }
  const st = stemOf(base), last = st.slice(-1), s = split(last), pre = st.slice(0, -1);
  if (!s || !isHangul(last)) return st + '세요';
  if (!s.jong) return st + '세요';
  if (s.jong === 'ㄹ') return pre + join(s.cho, s.jung, '') + '세요';
  if (s.jong === 'ㄷ' && D_IRR.has(base)) return pre + join(s.cho, s.jung, 'ㄹ') + '으세요';
  if (s.jong === 'ㅅ' && S_IRR.has(base)) return pre + join(s.cho, s.jung, '') + '으세요';
  if (s.jong === 'ㅂ' && !H_ADJ.has(base) && !['입다', '잡다', '좁다', '씹다', '뽑다', '업다', '접다'].includes(base) && !['입다', '잡다', '좁다', '씹다', '뽑다', '업다', '접다', '집다'].includes(base.slice(-2))) return pre + join(s.cho, s.jung, '') + '우세요';
  return st + '으세요';
}
