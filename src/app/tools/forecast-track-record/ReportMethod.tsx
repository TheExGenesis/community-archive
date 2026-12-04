import type { ReactNode } from 'react'
import { CARD, MUTED } from '@/components/portal/styles'
import {
  count,
  type ForecastReportData,
} from '@/lib/forecastTrackRecord/report'

const pct = (value: number | undefined) =>
  value == null ? '–' : `${(value * 100).toFixed(1).replace(/\.0$/, '')}%`
const interval = (ci: [number, number] | undefined) =>
  ci ? `95% CI ${pct(ci[0])}–${pct(ci[1])}` : 'no interval'

/** What each pipeline stage's audit measured, for the stages that have one. */
function auditNotes({ audit = {} }: ForecastReportData) {
  const { forecast, early, vague, rejudge, recall = [] } = audit
  const rate = (stage: typeof forecast, name: string) =>
    stage?.verdicts?.[name]?.rate ?? 0
  const projected = (stage: typeof forecast, ...names: string[]) =>
    count(
      names.reduce(
        (sum, name) => sum + (stage?.verdicts?.[name]?.projected ?? 0),
        0,
      ),
    )
  return {
    recall: recall
      .map(
        (r) =>
          `${r.label}: ${r.with_forecast} of ${r.sampled} sampled tweets were forecasts (${pct(r.rate)}, ${interval(r.ci95)}), so about ${count(r.projected)} (${count(r.projected_ci95[0])}–${count(r.projected_ci95[1])}) forecasts are dropped here.`,
      )
      .join(' '),
    forecast:
      forecast &&
      `${forecast.labeled} extracted forecasts checked by a second reader: ${pct(rate(forecast, 'forecast'))} genuine (${interval(forecast.verdicts?.forecast?.ci95)}); jokes ${pct(rate(forecast, 'joke'))}, too vague ${pct(rate(forecast, 'vague'))}, misread ${pct(rate(forecast, 'misread'))}, other non-forecasts ${pct(1 - ['forecast', 'joke', 'vague', 'misread'].reduce((sum, name) => sum + rate(forecast, name), 0))}.`,
    early:
      early &&
      `${early.labeled} not-yet-due forecasts researched: ${pct(rate(early, 'already_yes'))} already came true and ${pct(rate(early, 'already_no'))} already became impossible (about ${projected(early, 'already_yes', 'already_no')} of ${count(early.population)}); ${pct(rate(early, 'open'))} are still open and ${pct(rate(early, 'ambiguous'))} too vague to tell.`,
    vague:
      vague &&
      `${vague.labeled} of these vague, never-judged claims researched anyway: ${pct(rate(vague, 'yes') + rate(vague, 'no'))} could be settled yes or no (about ${projected(vague, 'yes', 'no')} claims the gate discards), ${pct(rate(vague, 'unresolved'))} found no evidence, ${pct(rate(vague, 'ambiguous'))} truly too vague.`,
    rejudge:
      rejudge &&
      `${rejudge.labeled} judged claims re-judged blind: exact agreement ${pct(rejudge.agreement.rate)} (${interval(rejudge.agreement.ci95)}); yes and no flipped in ${rejudge.agreement.yes_no_flips} of ${rejudge.agreement.yes_no_both} cases where both judges were decisive. Most disagreement is ambiguous vs unresolved.`,
  }
}

export default function ReportMethod({
  report,
}: {
  report: ForecastReportData
}) {
  const method = report.method ?? {}
  const n = (key: string) => (
    <b className="tabular-nums">{count(method[key])}</b>
  )
  const stage = (prefix: string) =>
    Object.entries(report.funnel ?? {}).find(([label]) =>
      label.startsWith(prefix),
    )
  const topLevel = stage('Top-level')
  const labeled = stage('Labeled')
  const withForecast = stage('Tweets with')
  const audit = auditNotes(report)
  const scope = report.audit?.scope ? ` on ${report.audit.scope}` : ''

  const step = (
    title: string,
    body: ReactNode,
    gap?: string,
    measured?: string,
  ) => (
    <li>
      <b>{title}</b> {body}
      {gap ? (
        <span className={`mt-1 block text-[13.5px] ${MUTED}`}>Gap: {gap}</span>
      ) : null}
      {measured ? (
        <span className={`mt-1 block text-[13.5px] ${MUTED}`}>
          <b>Measured{scope}:</b> {measured}
        </span>
      ) : null}
    </li>
  )

  return (
    <details className={`${CARD} px-3.5 py-2.5 text-sm`}>
      <summary className="cursor-pointer text-[15px] font-semibold">
        How this works: every filter from tweet to score
      </summary>
      <ol className="mb-1 mt-2.5 max-w-[76ch] list-decimal space-y-3 pl-5">
        {step(
          'Top-level tweets only.',
          <>
            From the consent-filtered public export: no replies, no retweets, no
            text starting with “@”, at least 40 characters without links.
            {topLevel ? ` ${count(topLevel[1])} tweets.` : ''}
          </>,
        )}
        {step(
          'Keyword prefilter decides what the LLM reads.',
          <>
            Each tweet gets a score: +3 per strong marker (“I predict”, “calling
            it”, “bet”, “N% chance”, “by 2027”, “within 6 months”), +2 per loose
            marker (“my guess”, “I suspect”, “I think … will”, “doomed”,
            “bubble”, “someday”), +1 per future word (“will”, “gonna”, “likely”,
            “soon”, up to 2), +1 for touching any broad topic; −2 for personal
            plans (“I’m going to try”, “I’ll post”) and for ending in “?”.
            Tweets without any future or forecast language score 0 or less.
            {labeled
              ? ` ${count(labeled[1])} tweets cleared the cutoff and were sent to the LLM (${labeled[0]}).`
              : ''}
          </>,
          'forecasts phrased without future words never reach the LLM.',
          audit.recall,
        )}
        {step(
          'An LLM (Jev router) decides what counts as a forecast.',
          <>
            A forecast is a claim about the external world at a later time that
            a third party could check. It excludes personal plans, jokes and
            sarcasm, role-play, normative claims (“we should”), unfalsifiable
            vibes (“AI will change everything”), statements about the present or
            past, quoted predictions the author doesn’t endorse, and questions.
            For each forecast it writes a self-contained claim, a deadline, the
            author’s confidence p and a specificity score from 0 (vague) to 3
            (crisp).
            {withForecast
              ? ` ${count(withForecast[1])} tweets had a forecast.`
              : ''}{' '}
            Forecasts: {n('claims')}.
          </>,
          'the LLM leans toward counting jokes and present-tense statements.',
          audit.forecast,
        )}
        {step(
          'Deadline.',
          <>
            If the tweet names a date or horizon (“by 2025”, “next year”), that
            becomes the deadline. Otherwise the LLM picks a reasonable one and
            marks it inferred. A claim is <i>due</i> when its deadline is on or
            before {report.as_of ?? 'the report date'}. Deadlines inferred:{' '}
            {n('inferred')}; {n('no_deadline')} claims had none and can never be
            scored; {n('due')} are due.
          </>,
          'most deadlines are the model’s guess, so “due” depends on that guess, and forecasts settled before their deadline wait.',
          audit.early,
        )}
        {step(
          'What goes to the judge.',
          <>
            Every due claim with specificity ≥ 2 (“checkable with judgement” or
            “crisp”), and in some runs the vaguer ones too. {n('judged')} were
            judged; {n('due_unjudged')} of the due claims shown here were never
            judged.
          </>,
          'forecasts too vague to settle are never scored, so an author who only makes vague calls cannot lose points.',
          audit.vague,
        )}
        {step(
          'The judge does live web research.',
          <>
            Claude agents with web search, at most two searches per claim. A yes
            or no requires a source found by a search in that session and is
            cited as the evidence link. Claims that turn out to be jokes, plans
            or too vague are marked <i>ambiguous</i> without searching (
            {n('amb_no_search')} of them). <i>Unresolved</i> means the search
            found nothing decisive ({n('unres')}, {n('unres_no_ev')} with no
            source at all); a longer search could settle some of these. Agents
            sometimes filled a detail from memory; they say so in the note and
            lower their confidence.
          </>,
          undefined,
          audit.rejudge,
        )}
        {step(
          'What is scored.',
          <>
            Due claims resolved yes or no
            {method.min_judge_confidence
              ? ` with judge confidence ≥ ${method.min_judge_confidence}`
              : ''}
            , minus claims whose outcome was already public when they were
            posted ({n('known')} found by a dated-source check of scored YES
            claims): {n('scored')} of {n('yes_no_due')}. Brier = (p − outcome)²;
            points = Σ(0.25 − Brier), so confident wrong calls cost up to 0.75
            each and confident right ones earn up to 0.25.
            {report.recalibrated
              ? ' Implied p is first mapped to how often similarly worded claims by other authors came true.'
              : ''}
          </>,
        )}
      </ol>
    </details>
  )
}
