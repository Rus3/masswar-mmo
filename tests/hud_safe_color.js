// MassWar — safeColor unit test (v0.3.1-pre3 GLOW sprint,
// BUG-2026-09-06-02 audit).
//
// The safeColor helper in public/js/hud.js guards every place where
// player-controlled or remote-controlled colour strings are assigned
// to element.style.color. We re-implement it here and assert the
// allowlist behaviour:
//
//   - valid hex / rgb() / rgba() literals pass through
//   - CSS keywords (red, blue, etc.) are rejected → '#fff'
//   - strings that try to break out of a style attribute
//     (e.g. '#ff5252; background:url(javascript:...)') are rejected
//   - null / undefined / non-string inputs fall back to '#fff'
//   - strings containing quotes / angle brackets / backticks are
//     rejected even if the regex matches

const SAFE_COLOR_DEFAULT = '#fff';
const SAFE_COLOR_RE = /^(?:#[0-9a-f]{3,8}|rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/i;
function safeColor(c) {
  if (typeof c !== 'string') return SAFE_COLOR_DEFAULT;
  const t = c.trim();
  if (!SAFE_COLOR_RE.test(t)) return SAFE_COLOR_DEFAULT;
  if (/["'<>`]/.test(t)) return SAFE_COLOR_DEFAULT;
  return t;
}

const tests = [
  // [input, expected output, description]
  ['#fff', '#fff', 'short hex'],
  ['#ff5252', '#ff5252', '6-digit hex'],
  ['#FF5252', '#FF5252', '6-digit hex (uppercase)'],
  ['rgba(255, 82, 82, 0.5)', 'rgba(255, 82, 82, 0.5)', 'rgba literal'],
  ['rgb(0,0,0)', 'rgb(0,0,0)', 'rgb literal'],
  // Rejected:
  ['red', '#fff', 'CSS keyword rejected'],
  ['blue', '#fff', 'CSS keyword rejected'],
  ['#ff5252; background:url(j)', '#fff', 'style break-out attempt rejected'],
  ['<script>alert(1)</script>', '#fff', 'HTML injection rejected'],
  ['', '#fff', 'empty string'],
  [null, '#fff', 'null rejected'],
  [undefined, '#fff', 'undefined rejected'],
  [42, '#fff', 'number rejected'],
  ['#ff5252"', '#fff', 'quote char rejected (post-regex guard)'],
  ['#ff5252`', '#fff', 'backtick rejected'],
  ['  #66bb6a  ', '#66bb6a', 'whitespace trimmed'],
];

let p = 0, f = 0;
for (const [input, expected, desc] of tests) {
  const got = safeColor(input);
  if (got === expected) {
    p++;
    console.log(`  PASS  safeColor(${JSON.stringify(input)}) = ${got}  (${desc})`);
  } else {
    f++;
    console.log(`  FAIL  safeColor(${JSON.stringify(input)}) = ${got} (expected ${expected})  (${desc})`);
  }
}
console.log(`\n[hud-safe-color] ${p}/${p + f} passed`);
if (f > 0) process.exit(1);
