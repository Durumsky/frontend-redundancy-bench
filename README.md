# Frontend Redundancy Bench

Give two models the same frontend task. For each answer, remove one CSS declaration at a time and keep the deletion only when every tested screenshot is pixel-identical to that answer's original. The report shows the percentage of declarations and bytes you could remove. It also works on individual class tokens for utility CSS.

## Quick check in the browser

No install needed: open the [Frontend Redundancy Checker](https://durumsky.github.io/frontend-redundancy-bench/), copy the shared prompt, paste a model's HTML answer, and get a fast static estimate of how many of its declarations and CSS bytes are unnecessary (unused selectors, overridden declarations, duplicate inline styles). It is a heuristic estimate; the benchmark below gives the pixel-verified number.

## Try it

Use **Node.js 22+** and **Chrome or Chromium**. There is no package installation.

```sh
git clone https://github.com/Durumsky/frontend-redundancy-bench.git
cd frontend-redundancy-bench
node bench.mjs --demo
```

Open the `report.html` path printed in the terminal. The demo uses built-in fixtures, so it needs no model accounts or API keys. On GitHub you can run **Actions → Benchmark demo → Run workflow** on your fork and download the report artifact.

Set `CHROME_PATH` to the browser executable if Chrome is installed in a custom location.

## Compare models

1. Copy [bench.example.json](bench.example.json) to `bench.local.json`.
2. Set the local server's `baseUrl` and the model ID as returned by its `/v1/models` route. The default addresses are `http://127.0.0.1:1234/v1` for LM Studio and `http://127.0.0.1:11434/v1` for Ollama. [LM Studio docs](https://lmstudio.ai/docs/developer/openai-compat/chat-completions) · [Ollama docs](https://docs.ollama.com/api/openai-compatibility)
3. Use a signed-in Codex CLI for the Codex entry. The example requests `gpt-6-luna`. You can change `model` or omit it to use the CLI default. [Codex CLI docs](https://developers.openai.com/codex/cli/)
4. Run `node bench.mjs --config bench.local.json`.

The example requests `high` for both runs. Remove or change `reasoningEffort` if a model or server needs a different value. Providers can interpret effort levels differently. For an authenticated compatible server, set `apiKeyEnv` to the **name** of the environment variable holding the key.

For local runs, set the optional `quantization` field to the label of the weights you loaded, such as `Q4_K_M` or `UD-Q4_K_XL`. The HTML report and `report.json` record this label alongside the model and reasoning effort. Leave it out when the provider does not disclose its weight format.

You can also compare answers from any chat UI. Print the [shared prompt](tasks/event-card.txt), send it to each model, and save each answer as a standalone HTML file.

```sh
node bench.mjs --prompt
node bench.mjs qwen.html codex.html
```

For Tailwind or other utility CSS, embed the compiled stylesheet in the HTML and use `node bench.mjs --classes a.html b.html`, or set `"mode": "classes"` on individual config entries. Plain CSS defaults to `"mode": "css"`. The report ranks within each mode because a class token and a CSS declaration are different units.

## Read the results

The benchmark captures desktop and mobile layouts, hover and keyboard-focus states, and expanded details. It checks the baseline twice for stability and reloads the exported HTML to verify the final result. Each successful run includes the original and trimmed HTML, before/after PNGs, a list of removals, and aggregate scores in `report.json`.

- **Units removed** is the number of accepted deletions divided by the original number of measured units. CSS mode includes declarations in embedded stylesheets and inline styles, including overridden duplicates. Class mode counts individual tokens on elements.
- **Bytes removed** uses UTF-8 bytes within those same units. HTML markup, selectors, whitespace outside the units, and the rest of the compiled stylesheet in class mode are outside that denominator.
- **Task checks** cover required content and basic behavior. A run that fails a check still displays any measured savings and is excluded from ranking. Review the screenshots for design quality.

A lower percentage means less removable styling in this task and these states. Absolute savings are also useful when the original answers differ in size. The source-order deletion loop is greedy, so other deletion orders can yield different results. Scores apply to the Chrome version, platform, prompt, and states recorded in each run. Scripts, external resources and animations are outside the first version's scope.

The visual pruning approach is inspired by [Ply](https://slim.computer/assets/papers/ply-src.pdf) and the [Pixel-Safe CSS Trim Loop](https://signals.forwardfuture.com/loop-library/loops/pixel-safe-css-trim-loop/).
