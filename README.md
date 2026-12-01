# Copilot Usage for Oh My Pi

Shows the active GitHub Copilot account’s monthly quota in [Oh My Pi](https://omp.sh), for example `Copilot mo 9,698/10,000 credits` (remaining/total). On older Copilot plans it shows premium requests used unless you configure `segments`. This is the account’s usage, not the current session’s spend.

## Install

With OMP 19.4 or newer in the 19.x series, run this from the checkout and restart OMP:

```sh
omp plugin link "$PWD"
```

Select a `github-copilot` model. The extension uses OMP’s usage-reporting API and cached data; it does not read tokens or make model requests. It checks for account or provider changes every two seconds and refreshes the report every five minutes. It hides the readout when you switch away from Copilot, no monthly data is available, or multiple reports cannot be matched to the active account. If routing has not identified an account yet, it uses the report only when there is exactly one Copilot account report.

## Configure

Create `$XDG_CONFIG_HOME/copilot-usage/config.json`, or `~/.config/copilot-usage/config.json` if `XDG_CONFIG_HOME` is unset or empty. Restart OMP after editing. All settings are optional; the defaults are:

```json
{
  "showStatusBar": true,
  "showBelowInput": false,
  "segments": ["Copilot mo ", "credits_left", "/", "credits_total", " credits"]
}
```

`showStatusBar` publishes to OMP’s shared extension status. For inline placement, use OMP’s `statusLine.preset: custom` and include `status` in `statusLine.leftSegments` or `statusLine.rightSegments`. OMP can also show that same status on a separate hook row, depending on the composer layout. To keep it inline only, set OMP’s `statusLine.showHookStatus` to `false`; that setting affects all extension hook rows, not their inline segments.

`showBelowInput` adds a separate widget directly below the editor. Set `showStatusBar` to `false` and `showBelowInput` to `true` for the widget only. Set both to `false` to disable the readout entirely.

`segments` is one JSON array shared by both outputs. Entries matching the tokens below are replaced; everything else is literal text, including spaces and punctuation. Entries are joined with no separator. An empty array hides the readout.

| Token | Output |
| --- | --- |
| `credits_left` | Remaining credits, at most two decimals |
| `credits_total` | Monthly credit allowance, at most two decimals |
| `credits_used` | Credits used, rounded up to a whole credit |
| `percent_left` | Percentage remaining, rounded down to one decimal, with `%` |
| `percent_used` | Percentage used, rounded up to one decimal, with `%` |
| `dollars_left` | Remaining credit value, rounded down to a whole dollar, with `$` |
| `dollars_used` | Used credit value, rounded up to a whole dollar, with `$` |
| `dollars_total` | Monthly credit allowance value in dollars, with `$` |

Dollar amounts use [GitHub’s rate of 100 AI credits per USD](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing#what-are-github-ai-credits); they are credit values, not charges. Unavailable values display as `—`. On legacy plans, custom credit and percentage tokens use premium requests, and dollar values are unavailable.

## Develop

```sh
npm ci
npm run typecheck
npm test
```

The tests do not contact GitHub. To try the extension without installing it, run `omp -e ./extensions/copilot-usage.ts --model github-copilot/<model-id>` (replace `<model-id>` with an available model).
