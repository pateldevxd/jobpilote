// Decides what "Next" does for the dork currently open. Pure function.
//
// pagesCaptured   pages of this dork saved so far (pages are sequential)
// currentCaptured whether the page currently open was saved
// page            0-based index of the page currently open
// lastCount       number of results on the last saved page
// maxPages        configured maximum pages per dork
// pagingSupported whether the engine can open page 2+
// captcha         a CAPTCHA was shown and not solved

export function decideNext({ pagesCaptured, currentCaptured, page, lastCount, maxPages, pagingSupported, captcha }) {
  if (pagesCaptured === 0) {
    return {
      action: 'finish',
      status: 'failed',
      reason: captcha ? 'CAPTCHA was not solved; no results captured' : 'Results page was not captured',
    };
  }
  if (currentCaptured && pagingSupported && page + 1 < maxPages && lastCount > 0) {
    return { action: 'page', page: page + 1 };
  }
  return { action: 'finish', status: 'done', reason: currentCaptured ? null : 'Last page not captured' };
}
