# Copilot Usage for Oh My Pi

Shows the active GitHub Copilot account’s monthly quota in [Oh My Pi](https://omp.sh), for example `Copilot mo 302/10,000 credits`. On older Copilot plans it shows premium requests instead of AI credits. This is the account’s usage, not the current session’s spend.

## Install

With OMP 19.4 or newer in the 19.x series, run this from the checkout and restart OMP:

```sh
omp plugin link "$PWD"
```

If you use a custom status line, add `status` to `statusLine.leftSegments` or `statusLine.rightSegments` to place the readout inline. OMP uses `status` for all extension statuses; extensions cannot register a separate segment ID. Without `status`, placement follows OMP’s **Show Hook Status** setting and composer layout.

If the readout appears both inline and beneath the status line, set `statusLine.showHookStatus: false` to hide the extra row. This also hides other extensions’ separate status rows.

Select a `github-copilot` model. The extension uses OMP’s usage-reporting API and cached data; it does not read tokens or make model requests. It checks for account or provider changes every two seconds and refreshes the report every five minutes. It hides the readout when you switch away from Copilot, no monthly data is available, or multiple reports cannot be matched to the active account. If routing has not identified an account yet, it uses the report only when there is exactly one Copilot account report.

## Develop

```sh
npm ci
npm run typecheck
npm test
```

The tests do not contact GitHub. To try the extension without installing it, run `omp -e ./extensions/copilot-usage.ts --model github-copilot/<model-id>` (replace `<model-id>` with an available model).
