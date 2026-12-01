// Tracks (growth ledger, R): a slider's row as the copy holds it at rest. The page says what its tracks are
// (extract.mjs tracks); here, with every sample in hand, the copies a script made of the slides go and the row's own
// offset with them — the slides and their widths are what is left, and the layout's script turns them.
import { gone } from './compact.mjs';

/** The slides the copy keeps (R11–R13). Copies are looked for only in a row that rests past its first child, whose
 *  slides' content repeats with one period, enough of them to fill the window: of each content the slide that is in the
 *  page at the most sampled widths (`seen`: a script makes its copies anew when it lays out again), then the ones from
 *  the slide at the window's left edge on. */
export function keptSlides({ slides, front, period, fit }, seen) {
  if (front === 0 || period >= slides.length || period < fit) return slides;
  const ahead = k => k >= front && k < front + period;
  const best = Array.from({ length: period }, (_, phase) => slides.map((n, k) => ({ n, k })).filter(x => x.k % period === phase)
    .sort((a, b) => seen(b.n) - seen(a.n) || ahead(b.k) - ahead(a.k) || a.k - b.k)[0]);
  return best.sort((a, b) => a.k - b.k).map(x => x.n);
}

/** The samples with each track at rest: its copies gone at every width, and the row without the offset its script gave
 *  it — with only the slides in it, a row rests on its first one by itself, and whatever the offset was at a sample
 *  (the copies' width; a turn it was caught in) is no part of that.
 *  → per track [the row, { loop: it had copies, so it turns endlessly }, the slides kept, in the copy's order]. */
export function atRest(tracks, perWidth, props) {
  const offset = props.indexOf('transform');
  return tracks.map(t => {
    const kept = keptSlides(t, n => perWidth.filter(sample => sample[n]).length), stays = new Set(kept);
    for (const sample of perWidth) {
      for (const n of t.slides) if (!stays.has(n)) sample[n] = gone(props);
      if (sample[t.row]) delete sample[t.row].s[offset];
    }
    return [t.row, { loop: kept.length < t.slides.length }, kept];
  });
}
