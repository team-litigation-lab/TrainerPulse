type Items = Record<string, { label: string; value: string }[]>;
/** A VARK learning style ("RK", "Multimodal (VARK)") rather than a score. */
export const isStyle = (v: string) => /vark|multi\s*-?modal/i.test(v) || /^[VARK]{1,4}$/.test(v.trim());
/** What the Learning Curve column shows: a Learning Curve cell, else the VARK learning style, else a score. */
export function learningCurveOf(sections: Items): string {
  const lc = sections['Learning Curve Results'] || [];
  return (lc.find((x) => /learning\s*curve|\blc\b/i.test(x.label))
    || lc.find((x) => /vark|learning\s*style/i.test(x.label) && /[a-z]{2}/i.test(x.value))
    || lc.find((x) => /vark|learning\s*style/i.test(x.label) && isStyle(x.value))
    || lc.find((x) => /score|result|%|rating|grade|level/i.test(x.label)) || lc[0])?.value || '';
}
